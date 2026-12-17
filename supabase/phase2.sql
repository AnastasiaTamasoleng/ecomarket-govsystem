-- Run once in the SQL Editor, after schema.sql.
alter table public.listings add column condition text not null default 'Used';
alter table public.offers add column note text;

create function public.accept_offer(p_offer uuid, p_user uuid) returns uuid
language plpgsql set search_path = '' as $$
declare o public.offers; l public.listings; d public.demands; busy numeric; t uuid;
begin
  select * into o from public.offers where id = p_offer and status = 'waiting' for update;
  if not found then raise exception 'This offer is no longer open.'; end if;
  if p_user is distinct from (case o.last_by when 'seller' then o.buyer_id else o.seller_id end) then
    raise exception 'Only the other party can accept this offer.';
  end if;
  if o.demand_id is not null then
    select * into d from public.demands where id = o.demand_id and status = 'open' for update;
    if not found then raise exception 'This demand is closed.'; end if;
    select coalesce(sum(x.quantity), 0) into busy from public.transactions x
      join public.offers y on y.id = x.offer_id where y.demand_id = d.id and x.status <> 'cancelled';
    if o.quantity > d.quantity - busy then raise exception 'More than the demand still needs.'; end if;
  end if;
  -- Lock stock: the offered listing, or the seller's matching listing.
  select * into l from public.listings
    where seller_id = o.seller_id and status = 'available' and quantity - reserved >= o.quantity
      and (case when o.listing_id is not null then id = o.listing_id else item = d.item and unit = d.unit end)
    order by created_at limit 1 for update;
  if not found then raise exception 'The seller does not have enough unreserved stock listed.'; end if;
  update public.listings set reserved = reserved + o.quantity where id = l.id;
  update public.offers set status = 'accepted', listing_id = l.id where id = o.id;
  insert into public.transactions (offer_id, buyer_id, seller_id, quantity, price, fee_percent)
    values (o.id, o.buyer_id, o.seller_id, o.quantity, o.price, (select fee_percent from public.settings))
    returning id into t;
  return t;
end $$;
revoke all on function public.accept_offer from public, anon, authenticated;
grant execute on function public.accept_offer to service_role;
