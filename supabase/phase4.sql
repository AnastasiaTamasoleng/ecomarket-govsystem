-- Run once in the SQL Editor, after phase3.sql.

create table public.invites (
  demand_id uuid not null references public.demands(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (demand_id, seller_id)
);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;
grant select, insert, update, delete on public.invites to service_role;

-- Notifications are written by the database, so no step can forget them.
create function public.notify(p_user uuid, p_title text, p_detail text) returns void
language sql set search_path = '' as $$
  insert into public.notifications (user_id, title, detail) values (p_user, p_title, p_detail);
$$;

create function public.notify_admins(p_title text, p_detail text) returns void
language sql set search_path = '' as $$
  insert into public.notifications (user_id, title, detail)
  select id, p_title, p_detail from public.profiles where role = 'admin';
$$;

create function public.on_profile_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.status = old.status then return new; end if;
  if new.status = 'pending' then
    perform public.notify_admins('Account waiting for review', new.name || ' (' || new.role || ')');
  elsif tg_op = 'UPDATE' then
    perform public.notify(new.id, 'Account ' || new.status, coalesce(new.rejection_reason, 'You can start trading.'));
  end if;
  return new;
end $$;
create trigger profile_notify after insert or update of status on public.profiles
for each row execute function public.on_profile_change();

-- A seller matches when item, unit and area fit (two areas are about 18 km apart).
create function public.on_demand_new() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.notifications (user_id, title, detail)
  select distinct l.seller_id, 'A buyer needs ' || new.item, new.title || ' · ' || new.location
  from public.listings l
  where l.status = 'available' and l.item = new.item and l.unit = new.unit and l.quantity > l.reserved
    and (l.location = new.location or new.radius_km >= 18);
  return new;
end $$;
create trigger demand_notify after insert on public.demands
for each row execute function public.on_demand_new();

create function public.on_listing_new() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.notifications (user_id, title, detail)
  select distinct d.buyer_id, 'New listing matches your demand', new.title || ' · ' || new.location
  from public.demands d
  where d.status = 'open' and d.item = new.item and d.unit = new.unit
    and (d.location = new.location or d.radius_km >= 18);
  return new;
end $$;
create trigger listing_notify after insert on public.listings
for each row execute function public.on_listing_new();

create function public.on_invite_new() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform public.notify(new.seller_id, 'You were invited to send an offer', d.title)
  from public.demands d where d.id = new.demand_id;
  return new;
end $$;
create trigger invite_notify after insert on public.invites
for each row execute function public.on_invite_new();

create function public.on_offer_change() returns trigger
language plpgsql set search_path = '' as $$
declare to_buyer boolean; what text;
begin
  if tg_op = 'INSERT' then
    to_buyer := new.last_by = 'seller'; what := 'New offer';
  elsif new.status = 'rejected' and old.status = 'waiting' then
    to_buyer := new.last_by = 'buyer'; what := 'Offer rejected';
  elsif new.round > old.round then
    to_buyer := new.last_by = 'seller'; what := 'Counteroffer (round ' || new.round || ' of 3)';
  else
    return new;
  end if;
  perform public.notify(case when to_buyer then new.buyer_id else new.seller_id end, what,
    new.quantity || ' at Rp ' || new.price);
  return new;
end $$;
create trigger offer_notify after insert or update on public.offers
for each row execute function public.on_offer_change();

create function public.on_transaction_change() returns trigger
language plpgsql set search_path = '' as $$
declare what text;
begin
  if tg_op = 'INSERT' then
    what := 'Offer accepted, stock reserved';
  elsif new.status <> old.status then
    what := case new.status
      when 'scheduled' then 'Pickup confirmed'
      when 'recorded' then 'Handover recorded, seller to confirm'
      when 'disputed' then 'Handover disputed'
      when 'collected' then 'Handover confirmed, payment due'
      when 'paid' then 'Payment proof uploaded'
      when 'completed' then 'Deal completed'
      when 'cancelled' then 'Deal cancelled' end;
  elsif new.pickup_at is distinct from old.pickup_at then
    what := 'Pickup time suggested';
  else
    return new;
  end if;
  perform public.notify(new.buyer_id, what, 'Open Deals & history');
  perform public.notify(new.seller_id, what, 'Open Deals & history');
  if tg_op = 'UPDATE' and new.status = 'disputed' then
    perform public.notify_admins('New dispute', 'Open Disputes to decide');
  end if;
  return new;
end $$;
create trigger transaction_notify after insert or update on public.transactions
for each row execute function public.on_transaction_change();

-- Closing or cancelling a demand also closes offers still waiting on it.
create function public.on_demand_closed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'open' and new.status <> 'open' then
    update public.offers set status = 'rejected' where demand_id = new.id and status = 'waiting';
  end if;
  return new;
end $$;
create trigger demand_closed after update of status on public.demands
for each row execute function public.on_demand_closed();
