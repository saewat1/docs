-- =============================================================================
-- ClipDrop core schema
-- Money is stored as integer cents (minor units). Never floating point.
-- =============================================================================

-- ---------- Enums ------------------------------------------------------------
create type public.app_role as enum ('barber', 'driver', 'admin');
create type public.order_status as enum (
  'pending', 'searching', 'accepted', 'at_store', 'picked_up', 'en_route', 'delivered', 'cancelled'
);
create type public.delivery_speed as enum ('standard', 'rush');
create type public.payment_status as enum (
  'unpaid',          -- order created, no PaymentIntent yet
  'processing',      -- PaymentIntent created, awaiting confirmation
  'authorized',      -- funds held (manual capture); dispatch may start
  'capture_pending', -- delivered; worker will capture
  'captured',        -- money collected
  'release_pending', -- cancelled; worker will cancel the PaymentIntent
  'released',        -- authorization released, customer not charged
  'failed',          -- last attempt failed; customer may retry
  'refunded'         -- refunded after capture (admin/Stripe dashboard)
);
create type public.offer_status as enum ('offered', 'accepted', 'declined', 'expired', 'withdrawn');
create type public.product_category as enum (
  'clippers', 'guards', 'razors', 'disinfectant', 'capes', 'gloves', 'enhancements', 'combs', 'brushes'
);
create type public.vehicle_type as enum ('car', 'motorcycle', 'scooter', 'bicycle', 'ebike', 'on_foot');
create type public.payout_method as enum ('stripe_connect', 'manual');
create type public.earning_kind as enum ('base', 'rush_bonus', 'tip');
create type public.payout_status as enum ('pending', 'paid', 'void');
create type public.tip_status as enum ('pending', 'confirmed', 'failed');

-- ---------- Generic helpers --------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Great-circle distance in kilometres.
create or replace function public.km_between(lat1 double precision, lng1 double precision,
                                            lat2 double precision, lng2 double precision)
returns double precision language sql immutable parallel safe as $$
  select 2 * 6371.0088 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2) +
           cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- Dispatch tier: 1 = member rush, 2 = member standard, 3 = non-member rush, 4 = non-member standard.
create or replace function public.compute_priority_tier(is_member boolean, speed public.delivery_speed)
returns smallint language sql immutable as $$
  select (case when is_member then 0 else 2 end + case when speed = 'rush' then 1 else 2 end)::smallint
$$;

-- ---------- Identity ---------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text check (char_length(full_name) <= 120),
  phone text check (char_length(phone) <= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Roles live in their own table, writable only by server-side code.
-- user_metadata is never consulted for authorization.
create table public.user_roles (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
create index user_roles_role_idx on public.user_roles(role);

create or replace function public.has_role(_user uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user and role = _role)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role(auth.uid(), 'admin')
$$;

-- New auth users get a profile plus ONE self-selected role: barber or driver.
-- 'admin' can never be self-selected; anything else falls back to barber.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  requested text := lower(coalesce(new.raw_user_meta_data ->> 'signup_role', 'barber'));
begin
  insert into public.profiles (id, email, full_name, phone)
  values (new.id, new.email,
          nullif(left(new.raw_user_meta_data ->> 'full_name', 120), ''),
          nullif(left(new.raw_user_meta_data ->> 'phone', 32), ''))
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, case when requested = 'driver' then 'driver'::public.app_role else 'barber'::public.app_role end)
  on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Platform settings (single row) -----------------------------------
create table public.platform_settings (
  id boolean primary key default true check (id),
  delivery_fee_cents integer not null default 0 check (delivery_fee_cents between 0 and 10000),
  rush_fee_cents integer not null default 0 check (rush_fee_cents between 0 and 10000),
  tax_rate_bps integer not null default 0 check (tax_rate_bps between 0 and 3000),
  -- The membership price is fixed by product decision and must match the Stripe Price.
  membership_price_cents integer not null default 499 check (membership_price_cents = 499),
  driver_base_pay_cents integer not null default 0 check (driver_base_pay_cents between 0 and 10000),
  driver_rush_bonus_cents integer not null default 0 check (driver_rush_bonus_cents between 0 and 10000),
  dispatch_initial_radius_km numeric(6,2) not null default 8 check (dispatch_initial_radius_km > 0),
  dispatch_radius_step_km numeric(6,2) not null default 4 check (dispatch_radius_step_km >= 0),
  dispatch_max_radius_km numeric(6,2) not null default 24 check (dispatch_max_radius_km > 0),
  dispatch_batch_size integer not null default 3 check (dispatch_batch_size between 1 and 10),
  offer_timeout_seconds integer not null default 75 check (offer_timeout_seconds between 20 and 300),
  dispatch_retry_seconds integer not null default 30 check (dispatch_retry_seconds between 5 and 600),
  dispatch_give_up_minutes integer not null default 45 check (dispatch_give_up_minutes between 5 and 240),
  unpaid_order_timeout_minutes integer not null default 30 check (unpaid_order_timeout_minutes between 5 and 240),
  location_stale_seconds integer not null default 120 check (location_stale_seconds between 30 and 1800),
  eta_speed_kmh numeric(5,1) not null default 28 check (eta_speed_kmh > 0),
  eta_pickup_minutes integer not null default 6 check (eta_pickup_minutes between 0 and 60),
  -- True until an admin saves settings: values are placeholders, not business decisions.
  values_are_demo_defaults boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (dispatch_max_radius_km >= dispatch_initial_radius_km)
);
insert into public.platform_settings (id) values (true);

-- ---------- Audit log --------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log(created_at desc);

-- ---------- Stores & catalog -------------------------------------------------
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  address_line text not null,
  city text not null,
  state text not null,
  postal_code text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  phone text,
  image_url text,
  timezone text not null default 'America/New_York',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger stores_touch before update on public.stores
  for each row execute function public.touch_updated_at();

-- One row per open day (0 = Sunday). No row = closed that day.
create table public.store_hours (
  store_id uuid not null references public.stores(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  open_time time not null,
  close_time time not null,
  primary key (store_id, day_of_week),
  check (close_time > open_time)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 160),
  brand text not null check (char_length(brand) between 1 and 80),
  category public.product_category not null,
  description text not null default '',
  image_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();
create index products_category_idx on public.products(category) where is_active;
create index products_brand_idx on public.products(brand) where is_active;

create table public.store_products (
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  price_cents integer not null check (price_cents between 1 and 500000),
  stock_qty integer not null default 0 check (stock_qty >= 0),
  is_available boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (store_id, product_id)
);
create trigger store_products_touch before update on public.store_products
  for each row execute function public.touch_updated_at();
create index store_products_product_idx on public.store_products(product_id);

-- ---------- Addresses --------------------------------------------------------
create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Shop' check (char_length(label) between 1 and 40),
  line1 text not null check (char_length(line1) between 3 and 160),
  line2 text check (char_length(line2) <= 80),
  city text not null check (char_length(city) between 1 and 80),
  state text not null check (char_length(state) between 1 and 40),
  postal_code text not null check (char_length(postal_code) between 3 and 12),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  instructions text check (char_length(instructions) <= 300),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger addresses_touch before update on public.addresses
  for each row execute function public.touch_updated_at();
create index addresses_user_idx on public.addresses(user_id);
create unique index addresses_one_default on public.addresses(user_id) where is_default;

-- ---------- Drivers ----------------------------------------------------------
create table public.driver_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(full_name) between 2 and 120),
  phone text not null check (char_length(phone) between 7 and 32),
  vehicle_type public.vehicle_type not null,
  vehicle_description text check (char_length(vehicle_description) <= 120),
  payout_method public.payout_method not null default 'manual',
  payout_email text check (char_length(payout_email) <= 200),
  stripe_account_id text unique,
  service_area text not null check (char_length(service_area) between 2 and 120),
  service_lat double precision,
  service_lng double precision,
  onboarding_complete boolean not null default false,
  is_online boolean not null default false,
  online_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger driver_profiles_touch before update on public.driver_profiles
  for each row execute function public.touch_updated_at();
create index driver_profiles_online_idx on public.driver_profiles(is_online) where is_online;

-- Latest known location per driver (history is intentionally not retained).
create table public.driver_locations (
  driver_id uuid primary key references public.driver_profiles(user_id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  heading double precision,
  accuracy_m double precision,
  updated_at timestamptz not null default now()
);

-- ---------- Orders -----------------------------------------------------------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity unique,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  address_id uuid references public.addresses(id) on delete set null,
  delivery_address jsonb not null,           -- snapshot at order time
  delivery_lat double precision not null,
  delivery_lng double precision not null,
  driver_id uuid references public.profiles(id) on delete set null,
  status public.order_status not null default 'pending',
  speed public.delivery_speed not null,
  is_priority_member boolean not null,       -- membership snapshot used for fees + dispatch
  priority_tier smallint not null check (priority_tier between 1 and 4),
  subtotal_cents integer not null check (subtotal_cents > 0),
  delivery_fee_cents integer not null check (delivery_fee_cents >= 0),
  delivery_fee_waived boolean not null default false,
  rush_fee_cents integer not null check (rush_fee_cents >= 0),
  tax_rate_bps integer not null check (tax_rate_bps >= 0),
  tax_cents integer not null check (tax_cents >= 0),
  total_cents integer not null check (total_cents > 0),
  driver_base_pay_cents integer not null check (driver_base_pay_cents >= 0),
  driver_rush_bonus_cents integer not null check (driver_rush_bonus_cents >= 0),
  notes text check (char_length(notes) <= 500),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  payment_status public.payment_status not null default 'unpaid',
  stripe_payment_intent_id text unique,
  payment_error text,
  dispatch_round integer not null default 0,
  dispatch_radius_km numeric(6,2),
  next_dispatch_at timestamptz,
  dispatch_note text,
  flagged boolean not null default false,
  flag_reason text,
  cancel_reason text,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  searching_since timestamptz,
  accepted_at timestamptz,
  at_store_at timestamptz,
  picked_up_at timestamptz,
  en_route_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (customer_id, idempotency_key),
  check (total_cents = subtotal_cents + delivery_fee_cents + rush_fee_cents + tax_cents),
  check (priority_tier = public.compute_priority_tier(is_priority_member, speed)),
  check (status in ('pending', 'searching', 'cancelled') or driver_id is not null)
);
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();
-- A driver can hold at most one active delivery, enforced by the database.
create unique index orders_one_active_per_driver on public.orders(driver_id)
  where status in ('accepted', 'at_store', 'picked_up', 'en_route');
create index orders_dispatch_queue_idx on public.orders(priority_tier, created_at) where status = 'searching';
create index orders_customer_idx on public.orders(customer_id, created_at desc);
create index orders_driver_idx on public.orders(driver_id, created_at desc);
create index orders_status_idx on public.orders(status, created_at desc);
create index orders_created_idx on public.orders(created_at desc);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  brand text not null,
  image_url text,
  unit_price_cents integer not null check (unit_price_cents > 0),
  quantity integer not null check (quantity between 1 and 50),
  line_total_cents integer not null,
  substitution_note text check (char_length(substitution_note) <= 200),
  check (line_total_cents = unit_price_cents * quantity)
);
create index order_items_order_idx on public.order_items(order_id);

create table public.order_status_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  from_status public.order_status,
  to_status public.order_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_kind text not null check (actor_kind in ('customer', 'driver', 'admin', 'system')),
  note text,
  created_at timestamptz not null default now()
);
create index order_status_events_order_idx on public.order_status_events(order_id, created_at);

create table public.order_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  driver_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  status public.offer_status not null default 'offered',
  round integer not null,
  distance_km numeric(7,2) not null,
  payout_estimate_cents integer not null check (payout_estimate_cents >= 0),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  unique (order_id, driver_id, round)
);
-- One outstanding offer per driver at a time; higher-priority orders claim drivers first.
create unique index order_offers_one_live_per_driver on public.order_offers(driver_id) where status = 'offered';
create index order_offers_order_idx on public.order_offers(order_id, status);
create index order_offers_expiry_idx on public.order_offers(expires_at) where status = 'offered';

-- ---------- Chat -------------------------------------------------------------
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_kind text not null check (sender_kind in ('customer', 'driver', 'admin')),
  body text not null check (char_length(body) between 1 and 1000),
  client_id uuid not null,            -- client-generated id: retries never duplicate
  created_at timestamptz not null default now(),
  unique (sender_id, client_id)
);
create index chat_messages_order_idx on public.chat_messages(order_id, created_at);

create table public.chat_reads (
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (order_id, user_id)
);

-- ---------- Notifications ----------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  order_id uuid references public.orders(id) on delete cascade,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id, created_at desc);
create index notifications_unread_idx on public.notifications(user_id) where read_at is null;

-- ---------- Payments, tips, subscriptions ------------------------------------
create table public.stripe_customers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('order', 'tip')),
  order_id uuid references public.orders(id) on delete set null,
  customer_id uuid not null references auth.users(id) on delete cascade,
  stripe_payment_intent_id text not null unique,
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'processing',
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger payments_touch before update on public.payments
  for each row execute function public.touch_updated_at();
create index payments_order_idx on public.payments(order_id);

create table public.tips (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null references auth.users(id) on delete cascade,
  driver_id uuid not null references auth.users(id) on delete cascade,
  amount_cents integer not null check (amount_cents between 100 and 20000),
  status public.tip_status not null default 'pending',
  stripe_payment_intent_id text unique,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger tips_touch before update on public.tips
  for each row execute function public.touch_updated_at();
create index tips_driver_idx on public.tips(driver_id);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  stripe_customer_id text not null,
  stripe_subscription_id text not null unique,
  status text not null check (status in ('incomplete', 'incomplete_expired', 'trialing', 'active',
                                         'past_due', 'canceled', 'unpaid', 'paused')),
  price_id text,
  unit_amount_cents integer,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  last_event_at timestamptz not null,   -- Stripe event.created; older events are ignored
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function public.touch_updated_at();

-- Stripe webhook idempotency ledger.
create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 1
);

-- Benefits are active only for verified Stripe statuses with a paid-through period.
-- A scheduled cancellation keeps status 'active' until current_period_end, so
-- benefits continue through the period the customer paid for.
-- 'past_due' does NOT grant benefits (documented product decision).
create or replace function public.is_active_member(_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = _user
      and s.status in ('active', 'trialing')
      and (s.current_period_end is null or s.current_period_end > now())
  )
$$;

-- ---------- Driver pay -------------------------------------------------------
create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references auth.users(id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  status public.payout_status not null default 'pending',
  method public.payout_method not null default 'manual',
  reference text,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  paid_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index payouts_driver_idx on public.payouts(driver_id, created_at desc);

create table public.driver_earnings (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references auth.users(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  kind public.earning_kind not null,
  amount_cents integer not null check (amount_cents >= 0),
  payout_id uuid references public.payouts(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (order_id, kind)              -- earnings can never be recorded twice
);
create index driver_earnings_driver_idx on public.driver_earnings(driver_id, created_at desc);
create index driver_earnings_unpaid_idx on public.driver_earnings(driver_id) where payout_id is null;
