-- EcoMarket database. Run once in Supabase: SQL Editor > New query > paste > Run.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('buyer','seller','admin')),
  location text not null check (location in ('Cikarang','Bekasi')),
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  rejection_reason text,
  created_at timestamptz not null default now()
);

-- A profile is created for every new sign-up. Nobody can sign up as admin.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name, role, location)
  values (
    new.id,
    new.email,
    coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), 'New user'),
    case when new.raw_user_meta_data->>'role' = 'seller' then 'seller' else 'buyer' end,
    case when new.raw_user_meta_data->>'location' = 'Bekasi' then 'Bekasi' else 'Cikarang' end
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id),
  title text not null,
  category text not null,
  item text not null,
  quantity numeric not null check (quantity >= 0),
  reserved numeric not null default 0 check (reserved >= 0 and reserved <= quantity),
  unit text not null default 'kg',
  price integer not null check (price >= 0),
  location text not null,
  photo_path text,
  note text,
  status text not null default 'available' check (status in ('available','sold','removed')),
  created_at timestamptz not null default now()
);

create table public.demands (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles(id),
  title text not null,
  category text not null,
  item text not null,
  quantity numeric not null check (quantity > 0),
  fulfilled numeric not null default 0 check (fulfilled >= 0),
  unit text not null default 'kg',
  price integer not null check (price >= 0),
  location text not null,
  radius_km numeric not null default 15,
  deadline date not null,
  status text not null default 'open' check (status in ('open','fulfilled','closed_partial','cancelled')),
  created_at timestamptz not null default now()
);

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  demand_id uuid references public.demands(id),
  listing_id uuid references public.listings(id),
  buyer_id uuid not null references public.profiles(id),
  seller_id uuid not null references public.profiles(id),
  quantity numeric not null check (quantity > 0),
  price integer not null check (price >= 0),
  round integer not null default 1 check (round between 1 and 3),
  last_by text not null check (last_by in ('buyer','seller')),
  status text not null default 'waiting' check (status in ('waiting','accepted','rejected')),
  created_at timestamptz not null default now()
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null unique references public.offers(id),
  buyer_id uuid not null references public.profiles(id),
  seller_id uuid not null references public.profiles(id),
  quantity numeric not null,
  actual_quantity numeric,
  quality text,
  handover_photo_path text,
  price integer not null,
  fee_percent numeric not null default 0,
  pickup_at timestamptz,
  status text not null default 'accepted'
    check (status in ('accepted','scheduled','recorded','disputed','collected','paid','completed','cancelled')),
  cancel_reason text,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id),
  amount integer not null,
  fee integer not null default 0,
  proof_path text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id),
  filed_by uuid not null references public.profiles(id),
  reason text not null,
  resolution text,
  status text not null default 'open' check (status in ('open','resolved')),
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  detail text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.settings (
  id boolean primary key default true check (id),
  fee_percent numeric not null default 2 check (fee_percent between 0 and 100)
);
insert into public.settings (id) values (true);

-- Security: the browser gets no direct access. Only our server (secret key) can.
do $$
declare t text;
begin
  foreach t in array array['profiles','listings','demands','offers','transactions','payments','disputes','notifications','settings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
