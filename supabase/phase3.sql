-- Run once in the SQL Editor, after phase2.sql.
insert into storage.buckets (id, name, public) values ('uploads', 'uploads', false) on conflict do nothing;

create function public.tx_action(p_tx uuid, p_user uuid, p_action text, p_data jsonb) returns void
language plpgsql set search_path = '' as $$
declare t public.transactions; o public.offers; me public.profiles; buyer boolean; seller boolean; admin boolean; fee numeric; kg numeric;
begin
  select * into t from public.transactions where id = p_tx for update;
  select * into me from public.profiles where id = p_user and status = 'verified';
  if t.id is null or me.id is null then raise exception 'Not allowed.'; end if;
  buyer := me.id = t.buyer_id; seller := me.id = t.seller_id; admin := me.role = 'admin';
  select * into o from public.offers where id = t.offer_id;

  if p_action = 'propose' and buyer and t.status = 'accepted' then
    update public.transactions set pickup_at = (p_data->>'pickup')::timestamptz where id = t.id;
  elsif p_action = 'confirm_pickup' and seller and t.status = 'accepted' and t.pickup_at is not null then
    update public.transactions set status = 'scheduled' where id = t.id;
  elsif (p_action = 'cancel' and (buyer or seller) and t.status in ('accepted','scheduled'))
     or (p_action = 'resolve_cancel' and admin and t.status = 'disputed') then
    update public.listings set reserved = reserved - t.quantity where id = o.listing_id;
    update public.transactions set status = 'cancelled', cancel_reason = p_data->>'reason' where id = t.id;
  elsif p_action = 'record' and buyer and t.status = 'scheduled' then
    kg := (p_data->>'weight')::numeric;
    if kg is null or kg <= 0 or kg > t.quantity then raise exception 'Weight must be above 0 and not more than the reserved amount.'; end if;
    update public.transactions set status = 'recorded', actual_quantity = kg, quality = p_data->>'quality', handover_photo_path = p_data->>'path' where id = t.id;
  elsif p_action = 'agree' and seller and t.status = 'recorded' then
    update public.transactions set status = 'collected' where id = t.id;
  elsif p_action = 'dispute' and seller and t.status = 'recorded' then
    insert into public.disputes (transaction_id, filed_by, reason) values (t.id, me.id, p_data->>'reason');
    update public.transactions set status = 'disputed' where id = t.id;
  elsif p_action = 'resolve_approve' and admin and t.status = 'disputed' then
    update public.transactions set status = 'collected' where id = t.id;
  elsif p_action = 'pay' and buyer and t.status = 'collected' then
    fee := round(t.actual_quantity * t.price * t.fee_percent / 100);
    insert into public.payments (transaction_id, amount, fee, proof_path)
      values (t.id, round(t.actual_quantity * t.price), fee, p_data->>'path');
    update public.transactions set status = 'paid' where id = t.id;
  elsif p_action = 'confirm_payment' and seller and t.status = 'paid' then
    update public.payments set confirmed_at = now() where transaction_id = t.id;
    update public.listings set quantity = quantity - t.actual_quantity, reserved = reserved - t.quantity,
      status = case when quantity - t.actual_quantity <= 0 then 'sold' else status end where id = o.listing_id;
    update public.demands set fulfilled = fulfilled + t.actual_quantity,
      status = case when fulfilled + t.actual_quantity >= quantity then 'fulfilled' else status end where id = o.demand_id;
    update public.transactions set status = 'completed', quantity = actual_quantity where id = t.id;
  else
    raise exception 'This step is not available to you right now.';
  end if;
  if p_action like 'resolve%' then
    update public.disputes set status = 'resolved', resolution = p_data->>'reason' where transaction_id = t.id;
  end if;
end $$;
revoke all on function public.tx_action from public, anon, authenticated;
grant execute on function public.tx_action to service_role;
