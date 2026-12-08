-- =============================================================================
-- ClipDrop server-side operations (RPC). All user-facing mutations go through
-- these SECURITY DEFINER functions, which re-check identity and authorization
-- from auth.uid() + user_roles. Client-submitted prices/totals are never read.
-- =============================================================================

-- ---------- Error + auth helpers ---------------------------------------------
create or replace function public.app_raise(_message text, _code text default 'invalid_request')
returns void language plpgsql as $$
begin
  raise exception '%', _message using errcode = 'P0001', detail = _code;
end $$;

create or replace function public.app_forbidden(_message text default 'You are not allowed to do that.')
returns void language plpgsql as $$
begin
  raise exception '%', _message using errcode = '42501', detail = 'forbidden';
end $$;

create or replace function public.require_uid() returns uuid
language plpgsql stable as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Please sign in to continue.' using errcode = '42501', detail = 'unauthenticated';
  end if;
  return uid;
end $$;

create or replace function public.require_role(_role public.app_role) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  if not public.has_role(uid, _role) then
    perform public.app_forbidden(format('This action requires %s account.', case when _role = 'admin' then 'an admin' else 'a ' || _role end));
  end if;
  return uid;
end $$;

create or replace function public.settings() returns public.platform_settings
language sql stable security definer set search_path = public as $$
  select * from public.platform_settings where id
$$;

create or replace function public.first_name(_full text) returns text
language sql immutable as $$
  select nullif(split_part(trim(coalesce(_full, '')), ' ', 1), '')
$$;

create or replace function public.notify_user(_user uuid, _kind text, _title text, _body text,
                                              _order uuid default null, _link text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, order_id, link)
  values (_user, _kind, _title, coalesce(_body, ''), _order, _link)
$$;

create or replace function public.log_order_event(_order uuid, _from public.order_status, _to public.order_status,
                                                  _actor uuid, _actor_kind text, _note text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.order_status_events (order_id, from_status, to_status, actor_id, actor_kind, note)
  values (_order, _from, _to, _actor, _actor_kind, _note)
$$;

create or replace function public.audit(_action text, _entity text, _entity_id text, _details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, details)
  values (auth.uid(), _action, _entity, _entity_id, coalesce(_details, '{}'::jsonb))
$$;

create or replace function public.status_label(_s public.order_status) returns text
language sql immutable as $$
  select case _s
    when 'pending' then 'Awaiting payment'
    when 'searching' then 'Finding a courier'
    when 'accepted' then 'Courier assigned'
    when 'at_store' then 'Courier at the store'
    when 'picked_up' then 'Supplies picked up'
    when 'en_route' then 'On the way'
    when 'delivered' then 'Delivered'
    when 'cancelled' then 'Cancelled'
  end
$$;

-- ---------- Stores -----------------------------------------------------------
create or replace function public.store_is_open(_store_id uuid, _at timestamptz default now())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.stores s
    join public.store_hours h on h.store_id = s.id
    where s.id = _store_id and s.is_active
      and h.day_of_week = extract(dow from (_at at time zone s.timezone))::int
      and (_at at time zone s.timezone)::time >= h.open_time
      and (_at at time zone s.timezone)::time < h.close_time
  )
$$;

create or replace function public.store_json(_s public.stores, _lat double precision default null,
                                             _lng double precision default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', _s.id, 'name', _s.name, 'address_line', _s.address_line, 'city', _s.city, 'state', _s.state,
    'postal_code', _s.postal_code, 'lat', _s.lat, 'lng', _s.lng, 'phone', _s.phone, 'image_url', _s.image_url,
    'timezone', _s.timezone, 'is_active', _s.is_active,
    'is_open', public.store_is_open(_s.id),
    'distance_km', case when _lat is null or _lng is null then null
                        else round(public.km_between(_lat, _lng, _s.lat, _s.lng)::numeric, 1) end,
    'hours', coalesce((select jsonb_agg(jsonb_build_object('day_of_week', h.day_of_week,
                         'open_time', to_char(h.open_time, 'HH24:MI'), 'close_time', to_char(h.close_time, 'HH24:MI'))
                         order by h.day_of_week)
                       from public.store_hours h where h.store_id = _s.id), '[]'::jsonb),
    'product_count', (select count(*) from public.store_products sp
                      join public.products p on p.id = sp.product_id
                      where sp.store_id = _s.id and sp.is_available and sp.stock_qty > 0 and p.is_active)
  )
$$;

create or replace function public.list_stores(_lat double precision default null, _lng double precision default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_uid();
  return coalesce((
    select jsonb_agg(j order by (j ->> 'is_open')::boolean desc,
                               (j ->> 'distance_km')::numeric nulls last, j ->> 'name')
    from (select public.store_json(s, _lat, _lng) j from public.stores s where s.is_active) x
  ), '[]'::jsonb);
end $$;

-- Nearest store that is open right now (null when none are open).
create or replace function public.nearest_open_store(_lat double precision, _lng double precision)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.stores;
begin
  perform public.require_uid();
  select * into s from public.stores st
  where st.is_active and public.store_is_open(st.id)
  order by public.km_between(_lat, _lng, st.lat, st.lng)
  limit 1;
  if not found then return null; end if;
  return public.store_json(s, _lat, _lng);
end $$;

-- ---------- Catalog ----------------------------------------------------------
create or replace function public.product_json(_p public.products, _store_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', _p.id, 'name', _p.name, 'brand', _p.brand, 'category', _p.category,
    'description', _p.description, 'image_url', _p.image_url,
    'price_cents', sp.price_cents,
    'stock_qty', coalesce(sp.stock_qty, 0),
    'carried', sp.product_id is not null,
    'available', coalesce(sp.is_available and sp.stock_qty > 0, false)
  )
  from (select 1) one
  left join public.store_products sp on sp.store_id = _store_id and sp.product_id = _p.id
$$;

create or replace function public.get_catalog(_store_id uuid, _category text default null,
                                              _brand text default null, _search text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(trim(coalesce(_search, '')), '');
begin
  perform public.require_uid();
  return jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(public.product_json(p, _store_id)
                       order by (sp.is_available and sp.stock_qty > 0) desc, p.category, p.name)
      from public.products p
      join public.store_products sp on sp.product_id = p.id and sp.store_id = _store_id
      where p.is_active
        and (_category is null or _category = '' or p.category::text = _category)
        and (_brand is null or _brand = '' or p.brand = _brand)
        and (q is null or p.name ilike '%' || q || '%' or p.brand ilike '%' || q || '%'
             or p.description ilike '%' || q || '%')
    ), '[]'::jsonb),
    'brands', coalesce((
      select jsonb_agg(distinct p.brand)
      from public.products p join public.store_products sp on sp.product_id = p.id and sp.store_id = _store_id
      where p.is_active
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.get_product(_product_id uuid, _store_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.products;
begin
  perform public.require_uid();
  select * into p from public.products where id = _product_id and is_active;
  if not found then perform public.app_raise('That product is no longer available.', 'not_found'); end if;
  return public.product_json(p, _store_id) || jsonb_build_object(
    'other_stores', coalesce((
      select jsonb_agg(jsonb_build_object('store_id', s.id, 'store_name', s.name,
                                          'price_cents', sp.price_cents, 'is_open', public.store_is_open(s.id))
                       order by sp.price_cents)
      from public.store_products sp join public.stores s on s.id = sp.store_id
      where sp.product_id = p.id and s.is_active and sp.is_available and sp.stock_qty > 0
        and (_store_id is null or s.id <> _store_id)
    ), '[]'::jsonb));
end $$;

-- ---------- Pricing (single source of truth) ---------------------------------
-- _items: [{"product_id": uuid, "quantity": int, "substitution_note": text}]
-- When _reserve is true, stock is decremented atomically and any problem raises.
create or replace function public.price_items(_store_id uuid, _items jsonb, _speed public.delivery_speed,
                                              _customer uuid, _reserve boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.platform_settings := public.settings();
  it record;
  rec record;
  lines jsonb := '[]'::jsonb;
  issues jsonb := '[]'::jsonb;
  subtotal integer := 0;
  member boolean := public.is_active_member(_customer);
  delivery_list integer;
  delivery_charged integer;
  rush integer;
  tax integer;
  reserved_price integer;
begin
  if _items is null or jsonb_typeof(_items) <> 'array' or jsonb_array_length(_items) = 0 then
    perform public.app_raise('Your cart is empty.', 'empty_cart');
  end if;
  if jsonb_array_length(_items) > 40 then
    perform public.app_raise('Too many different items in one order (max 40).', 'too_many_items');
  end if;
  if _speed is null then perform public.app_raise('Choose Standard or Rush delivery.', 'invalid_speed'); end if;

  -- Aggregate duplicates and lock rows in a stable order (prevents deadlocks).
  for it in
    select (e ->> 'product_id')::uuid as product_id,
           sum(coalesce((e ->> 'quantity')::int, 0))::int as quantity,
           max(nullif(left(trim(coalesce(e ->> 'substitution_note', '')), 200), '')) as note
    from jsonb_array_elements(_items) e
    group by 1 order by 1
  loop
    if it.product_id is null then perform public.app_raise('Invalid product in cart.', 'invalid_item'); end if;
    if it.quantity < 1 or it.quantity > 50 then
      perform public.app_raise('Quantities must be between 1 and 50.', 'invalid_quantity');
    end if;

    select p.id, p.name, p.brand, p.image_url, p.is_active,
           sp.price_cents, sp.stock_qty, sp.is_available, (sp.product_id is not null) as carried
      into rec
    from public.products p
    left join public.store_products sp on sp.product_id = p.id and sp.store_id = _store_id
    where p.id = it.product_id;

    if not found or not rec.is_active or not rec.carried then
      issues := issues || jsonb_build_object('product_id', it.product_id, 'name', coalesce(rec.name, 'Item'),
                                             'issue', 'not_carried', 'available_qty', 0);
      continue;
    end if;
    if not rec.is_available or rec.stock_qty < it.quantity then
      issues := issues || jsonb_build_object('product_id', it.product_id, 'name', rec.name,
                  'issue', case when not rec.is_available or rec.stock_qty = 0 then 'sold_out' else 'insufficient_stock' end,
                  'available_qty', case when rec.is_available then rec.stock_qty else 0 end);
      continue;
    end if;

    if _reserve then
      update public.store_products
         set stock_qty = stock_qty - it.quantity
       where store_id = _store_id and product_id = it.product_id
         and is_available and stock_qty >= it.quantity
      returning price_cents into reserved_price;
      if not found then
        issues := issues || jsonb_build_object('product_id', it.product_id, 'name', rec.name,
                                               'issue', 'sold_out', 'available_qty', 0);
        continue;
      end if;
      rec.price_cents := reserved_price;
    end if;

    subtotal := subtotal + rec.price_cents * it.quantity;
    lines := lines || jsonb_build_object(
      'product_id', it.product_id, 'name', rec.name, 'brand', rec.brand, 'image_url', rec.image_url,
      'unit_price_cents', rec.price_cents, 'quantity', it.quantity,
      'line_total_cents', rec.price_cents * it.quantity, 'substitution_note', it.note);
  end loop;

  if _reserve and jsonb_array_length(issues) > 0 then
    raise exception '%', (
      select 'Some items are no longer available: ' ||
             string_agg(i ->> 'name' || case when i ->> 'issue' = 'insufficient_stock'
                                             then ' (only ' || (i ->> 'available_qty') || ' left)' else ' (sold out)' end, ', ')
      from jsonb_array_elements(issues) i)
      using errcode = 'P0001', detail = 'items_unavailable', hint = issues::text;
  end if;

  delivery_list := s.delivery_fee_cents;
  delivery_charged := case when member then 0 else delivery_list end;   -- members: delivery fee waived
  rush := case when _speed = 'rush' then s.rush_fee_cents else 0 end;   -- rush fee always applies
  tax := (subtotal::bigint * s.tax_rate_bps + 5000) / 10000;             -- half-up rounding on goods

  return jsonb_build_object(
    'lines', lines,
    'issues', issues,
    'is_priority_member', member,
    'speed', _speed,
    'subtotal_cents', subtotal,
    'delivery_fee_list_cents', delivery_list,
    'delivery_fee_cents', delivery_charged,
    'delivery_fee_waived', member,
    'rush_fee_cents', rush,
    'tax_rate_bps', s.tax_rate_bps,
    'tax_cents', tax,
    'total_cents', subtotal + delivery_charged + rush + tax,
    'priority_tier', public.compute_priority_tier(member, _speed)
  );
end $$;

create or replace function public.quote_order(_store_id uuid, _items jsonb, _speed public.delivery_speed)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_role('barber');
  st public.stores;
begin
  select * into st from public.stores where id = _store_id and is_active;
  if not found then perform public.app_raise('That store is not available.', 'store_unavailable'); end if;
  return public.price_items(_store_id, _items, _speed, uid, false)
         || jsonb_build_object('store_open', public.store_is_open(_store_id));
end $$;

-- ---------- Orders -----------------------------------------------------------
create or replace function public.create_order(_store_id uuid, _address_id uuid, _speed public.delivery_speed,
                                               _items jsonb, _notes text, _idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_role('barber');
  existing public.orders;
  st public.stores;
  addr public.addresses;
  priced jsonb;
  s public.platform_settings := public.settings();
  o public.orders;
  line jsonb;
begin
  if _idempotency_key is null or char_length(_idempotency_key) not between 8 and 100 then
    perform public.app_raise('Missing request id. Please try again.', 'invalid_idempotency_key');
  end if;

  -- Serialize retries of the same checkout attempt; replay returns the original order.
  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':' || _idempotency_key, 0));
  select * into existing from public.orders where customer_id = uid and idempotency_key = _idempotency_key;
  if found then
    return jsonb_build_object('order_id', existing.id, 'order_number', existing.order_number,
                              'total_cents', existing.total_cents, 'status', existing.status, 'replayed', true);
  end if;

  select * into addr from public.addresses where id = _address_id and user_id = uid;
  if not found then perform public.app_raise('Choose a saved delivery address.', 'invalid_address'); end if;

  select * into st from public.stores where id = _store_id and is_active for share;
  if not found then perform public.app_raise('That store is not available.', 'store_unavailable'); end if;
  if not public.store_is_open(_store_id) then
    perform public.app_raise(st.name || ' is closed right now. Pick an open store.', 'store_closed');
  end if;

  priced := public.price_items(_store_id, _items, _speed, uid, true);

  insert into public.orders (
    customer_id, store_id, address_id, delivery_address, delivery_lat, delivery_lng, speed,
    is_priority_member, priority_tier, subtotal_cents, delivery_fee_cents, delivery_fee_waived,
    rush_fee_cents, tax_rate_bps, tax_cents, total_cents, driver_base_pay_cents, driver_rush_bonus_cents,
    notes, idempotency_key)
  values (
    uid, _store_id, addr.id,
    jsonb_build_object('label', addr.label, 'line1', addr.line1, 'line2', addr.line2, 'city', addr.city,
                       'state', addr.state, 'postal_code', addr.postal_code, 'instructions', addr.instructions),
    addr.lat, addr.lng, _speed,
    (priced ->> 'is_priority_member')::boolean, (priced ->> 'priority_tier')::smallint,
    (priced ->> 'subtotal_cents')::int, (priced ->> 'delivery_fee_cents')::int,
    (priced ->> 'delivery_fee_waived')::boolean, (priced ->> 'rush_fee_cents')::int,
    (priced ->> 'tax_rate_bps')::int, (priced ->> 'tax_cents')::int, (priced ->> 'total_cents')::int,
    s.driver_base_pay_cents, case when _speed = 'rush' then s.driver_rush_bonus_cents else 0 end,
    nullif(left(trim(coalesce(_notes, '')), 500), ''), _idempotency_key)
  returning * into o;

  for line in select * from jsonb_array_elements(priced -> 'lines') loop
    insert into public.order_items (order_id, product_id, product_name, brand, image_url, unit_price_cents,
                                    quantity, line_total_cents, substitution_note)
    values (o.id, (line ->> 'product_id')::uuid, line ->> 'name', line ->> 'brand', line ->> 'image_url',
            (line ->> 'unit_price_cents')::int, (line ->> 'quantity')::int,
            (line ->> 'line_total_cents')::int, line ->> 'substitution_note');
  end loop;

  perform public.log_order_event(o.id, null, 'pending', uid, 'customer', 'Order placed');
  return jsonb_build_object('order_id', o.id, 'order_number', o.order_number, 'total_cents', o.total_cents,
                            'status', o.status, 'replayed', false);
end $$;

-- Called with the CUSTOMER's JWT by the payment function before creating a PaymentIntent.
create or replace function public.get_order_for_payment(_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid(); o public.orders;
begin
  select * into o from public.orders where id = _order_id and customer_id = uid;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  if o.status <> 'pending' or o.payment_status not in ('unpaid', 'processing', 'failed') then
    perform public.app_raise('This order no longer needs payment.', 'not_payable');
  end if;
  return jsonb_build_object('order_id', o.id, 'order_number', o.order_number, 'customer_id', o.customer_id,
                            'total_cents', o.total_cents, 'stripe_payment_intent_id', o.stripe_payment_intent_id,
                            'email', (select email from public.profiles where id = uid));
end $$;

-- Shared cancellation path. Releases payment holds, withdraws offers and restocks.
create or replace function public.cancel_order_internal(_order_id uuid, _actor uuid, _actor_kind text, _reason text)
returns public.orders language plpgsql security definer set search_path = public as $$
declare o public.orders; old_status public.order_status;
begin
  select * into o from public.orders where id = _order_id for update;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  old_status := o.status;
  if o.status in ('delivered', 'cancelled') then
    perform public.app_raise('This order can no longer be cancelled.', 'invalid_transition');
  end if;

  update public.orders set
    status = 'cancelled', cancelled_at = now(), cancel_reason = _reason, cancelled_by = _actor,
    next_dispatch_at = null, dispatch_note = null,
    payment_status = case
      when stripe_payment_intent_id is not null and payment_status in ('processing', 'authorized', 'failed')
        then 'release_pending'::public.payment_status
      else payment_status end
  where id = _order_id
  returning * into o;

  update public.order_offers set status = 'withdrawn', responded_at = now()
   where order_id = _order_id and status = 'offered';

  update public.store_products sp
     set stock_qty = sp.stock_qty + oi.qty
    from (select product_id, sum(quantity)::int qty from public.order_items
          where order_id = _order_id and product_id is not null group by product_id) oi
   where sp.store_id = o.store_id and sp.product_id = oi.product_id;

  perform public.log_order_event(o.id, old_status, 'cancelled', _actor, _actor_kind, _reason);
  if _actor_kind <> 'customer' then
    perform public.notify_user(o.customer_id, 'order_cancelled', 'Order #' || o.order_number || ' cancelled',
                               coalesce(_reason, ''), o.id, '/orders/' || o.id);
  end if;
  if o.driver_id is not null then
    perform public.notify_user(o.driver_id, 'order_cancelled', 'Delivery #' || o.order_number || ' cancelled',
                               coalesce(_reason, ''), o.id, '/driver');
  end if;
  return o;
end $$;

-- Customers may cancel only before a courier accepts. After that, support/admin intervenes.
create or replace function public.cancel_order(_order_id uuid, _reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid(); o public.orders;
begin
  select * into o from public.orders where id = _order_id and customer_id = uid for update;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  if o.status not in ('pending', 'searching') then
    perform public.app_raise('A courier is already on this order, so it can''t be cancelled in the app. Message your courier or contact support.', 'invalid_transition');
  end if;
  o := public.cancel_order_internal(_order_id, uid, 'customer',
                                    coalesce(nullif(trim(_reason), ''), 'Cancelled by customer'));
  return jsonb_build_object('order_id', o.id, 'status', o.status, 'payment_status', o.payment_status);
end $$;

-- ---------- Dispatch ---------------------------------------------------------
create or replace function public.eligible_drivers(_order_id uuid, _radius_km numeric)
returns table (driver_id uuid, distance_km double precision)
language sql stable security definer set search_path = public as $$
  with o as (select ord.*, st.lat as store_lat, st.lng as store_lng
             from public.orders ord join public.stores st on st.id = ord.store_id
             where ord.id = _order_id),
       s as (select * from public.platform_settings where id)
  select d.user_id, d.dist
  from (
    select dp.user_id, public.km_between(o.store_lat, o.store_lng, dl.lat, dl.lng) as dist
    from public.driver_profiles dp
    join public.driver_locations dl on dl.driver_id = dp.user_id
    cross join o cross join s
    where dp.is_online and dp.onboarding_complete
      and public.has_role(dp.user_id, 'driver')
      and dl.updated_at > now() - make_interval(secs => s.location_stale_seconds)
      and not exists (select 1 from public.orders a where a.driver_id = dp.user_id
                      and a.status in ('accepted', 'at_store', 'picked_up', 'en_route'))
      and not exists (select 1 from public.order_offers f where f.driver_id = dp.user_id and f.status = 'offered')
      and not exists (select 1 from public.order_offers f where f.driver_id = dp.user_id and f.order_id = o.id
                      and (f.status = 'declined'
                           or (f.status = 'expired' and f.expires_at > now() - make_interval(secs => s.offer_timeout_seconds * 2))))
  ) d
  where d.dist <= _radius_km
  order by d.dist, d.user_id
$$;

-- The dispatch queue, in the exact required priority order:
-- member rush > member standard > non-member rush > non-member standard, then oldest first.
create or replace function public.dispatch_queue()
returns table (order_id uuid, priority_tier smallint, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.priority_tier, o.created_at
  from public.orders o
  where o.status = 'searching' and o.driver_id is null
  order by o.priority_tier, o.created_at, o.id
$$;

-- Run by the server-side scheduler (pg_cron / worker), never by a browser tab.
create or replace function public.dispatch_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.platform_settings := public.settings();
  o record;
  d record;
  radius numeric;
  offered integer;
  n_offers integer := 0;
  n_expired integer := 0;
  n_cancelled integer := 0;
  n_orders integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('clipdrop:dispatch_tick', 0)) then
    return jsonb_build_object('skipped', true);
  end if;

  -- 1. Expire stale offers.
  with e as (update public.order_offers set status = 'expired', responded_at = now()
             where status = 'offered' and expires_at <= now() returning 1)
  select count(*) into n_expired from e;

  -- 2. Abandon checkouts that were never paid.
  for o in select id from public.orders where status = 'pending'
           and created_at < now() - make_interval(mins => s.unpaid_order_timeout_minutes) for update skip locked loop
    perform public.cancel_order_internal(o.id, null, 'system', 'Payment wasn''t completed in time.');
    n_cancelled := n_cancelled + 1;
  end loop;

  -- 3. Give up honestly when nobody can take an order.
  for o in select id from public.orders where status = 'searching'
           and searching_since < now() - make_interval(mins => s.dispatch_give_up_minutes)
           and not exists (select 1 from public.order_offers f where f.order_id = orders.id and f.status = 'offered')
           for update skip locked loop
    perform public.cancel_order_internal(o.id, null, 'system',
      'No couriers were available. Your card was not charged and the hold has been released.');
    n_cancelled := n_cancelled + 1;
  end loop;

  -- 4. Offer orders to drivers, strictly in priority order.
  for o in
    select ord.* from public.orders ord
    where ord.status = 'searching' and ord.driver_id is null
      and coalesce(ord.next_dispatch_at, now()) <= now()
      and not exists (select 1 from public.order_offers f where f.order_id = ord.id and f.status = 'offered')
    order by ord.priority_tier, ord.created_at, ord.id
    for update skip locked
  loop
    n_orders := n_orders + 1;
    -- First attempt uses the initial radius; each further attempt widens it up to the max.
    radius := case when o.dispatch_round = 0 or o.dispatch_radius_km is null then s.dispatch_initial_radius_km
                   else least(o.dispatch_radius_km + s.dispatch_radius_step_km, s.dispatch_max_radius_km) end;
    offered := 0;
    for d in select * from public.eligible_drivers(o.id, radius) limit s.dispatch_batch_size loop
      begin
        insert into public.order_offers (order_id, driver_id, round, distance_km, payout_estimate_cents, expires_at)
        values (o.id, d.driver_id, o.dispatch_round + 1, round(d.distance_km::numeric, 2),
                o.driver_base_pay_cents + o.driver_rush_bonus_cents,
                now() + make_interval(secs => s.offer_timeout_seconds));
        offered := offered + 1;
        perform public.notify_user(d.driver_id, 'offer', 'New delivery offer',
          format('Order #%s · %s · %s km to store', o.order_number, initcap(o.speed::text),
                 round(d.distance_km::numeric, 1)), o.id, '/driver/offers');
      exception when unique_violation then
        null; -- driver just received another offer; skip
      end;
    end loop;
    n_offers := n_offers + offered;

    update public.orders set
      dispatch_round = dispatch_round + 1,
      dispatch_radius_km = radius,
      next_dispatch_at = case when offered > 0 then null
                              else now() + make_interval(secs => s.dispatch_retry_seconds) end,
      dispatch_note = case
        when offered > 0 then format('Offered to %s nearby courier%s. Waiting for a response…',
                                     offered, case when offered = 1 then '' else 's' end)
        when radius >= s.dispatch_max_radius_km then
          'No couriers are available nearby right now. We''re still trying — you can cancel anytime before pickup at no charge.'
        else format('No couriers within %s km yet. Widening the search…', trim(to_char(radius, 'FM990.0')))
      end
    where id = o.id;
  end loop;

  return jsonb_build_object('expired_offers', n_expired, 'cancelled_orders', n_cancelled,
                            'orders_considered', n_orders, 'offers_created', n_offers);
end $$;

create or replace function public.accept_offer(_offer_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_role('driver');
  f public.order_offers;
  o public.orders;
begin
  -- Serialize all acceptances by this driver (cannot hold two active deliveries).
  perform pg_advisory_xact_lock(hashtextextended('clipdrop:driver:' || uid::text, 0));

  select * into f from public.order_offers where id = _offer_id and driver_id = uid for update;
  if not found then perform public.app_raise('Offer not found.', 'not_found'); end if;
  if f.status <> 'offered' or f.expires_at <= now() then
    perform public.app_raise('This offer has expired or was taken by another courier.', 'offer_unavailable');
  end if;

  -- Row lock on the order: the first valid acceptance wins; everyone else sees it taken.
  select * into o from public.orders where id = f.order_id for update;
  if o.status <> 'searching' or o.driver_id is not null then
    update public.order_offers set status = 'withdrawn', responded_at = now() where id = f.id;
    perform public.app_raise('This order was already accepted by another courier.', 'offer_unavailable');
  end if;
  if exists (select 1 from public.orders a where a.driver_id = uid
             and a.status in ('accepted', 'at_store', 'picked_up', 'en_route')) then
    perform public.app_raise('Finish your current delivery before accepting another.', 'driver_busy');
  end if;
  if not exists (select 1 from public.driver_profiles where user_id = uid and onboarding_complete and is_online) then
    perform public.app_raise('Go online to accept deliveries.', 'driver_offline');
  end if;

  update public.orders set status = 'accepted', driver_id = uid, accepted_at = now(),
                           next_dispatch_at = null, dispatch_note = null
   where id = o.id;
  update public.order_offers set status = 'accepted', responded_at = now() where id = f.id;
  update public.order_offers set status = 'withdrawn', responded_at = now()
   where order_id = o.id and status = 'offered' and id <> f.id;

  perform public.log_order_event(o.id, 'searching', 'accepted', uid, 'driver', null);
  perform public.notify_user(o.customer_id, 'order_accepted', 'Courier assigned',
    coalesce(public.first_name((select full_name from public.driver_profiles where user_id = uid)), 'Your courier')
      || ' accepted order #' || o.order_number || '.', o.id, '/orders/' || o.id);
  return jsonb_build_object('order_id', o.id, 'status', 'accepted');
end $$;

create or replace function public.decline_offer(_offer_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('driver'); f public.order_offers;
begin
  update public.order_offers set status = 'declined', responded_at = now()
   where id = _offer_id and driver_id = uid and status = 'offered'
  returning * into f;
  if not found then return jsonb_build_object('ok', true, 'already_closed', true); end if;
  update public.orders set next_dispatch_at = now()
   where id = f.order_id and status = 'searching'
     and not exists (select 1 from public.order_offers x where x.order_id = f.order_id and x.status = 'offered');
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Status transitions -----------------------------------------------
create or replace function public.next_status(_s public.order_status) returns public.order_status
language sql immutable as $$
  select case _s when 'accepted' then 'at_store'::public.order_status
                 when 'at_store' then 'picked_up'::public.order_status
                 when 'picked_up' then 'en_route'::public.order_status
                 when 'en_route' then 'delivered'::public.order_status end
$$;

-- Shared transition writer: timestamps, event log, notifications, earnings, payment capture flag.
create or replace function public.apply_status(_o public.orders, _to public.order_status, _actor uuid,
                                               _actor_kind text, _note text)
returns public.orders language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  update public.orders set
    status = _to,
    at_store_at = case when _to = 'at_store' then now() else at_store_at end,
    picked_up_at = case when _to = 'picked_up' then now() else picked_up_at end,
    en_route_at = case when _to = 'en_route' then now() else en_route_at end,
    delivered_at = case when _to = 'delivered' then now() else delivered_at end,
    payment_status = case when _to = 'delivered' and payment_status = 'authorized'
                          then 'capture_pending'::public.payment_status else payment_status end
  where id = _o.id
  returning * into o;

  perform public.log_order_event(o.id, _o.status, _to, _actor, _actor_kind, _note);

  if _to = 'delivered' then
    -- Exactly-once earnings: unique (order_id, kind) makes repeats no-ops.
    insert into public.driver_earnings (driver_id, order_id, kind, amount_cents)
    values (o.driver_id, o.id, 'base', o.driver_base_pay_cents)
    on conflict (order_id, kind) do nothing;
    if o.speed = 'rush' and o.driver_rush_bonus_cents > 0 then
      insert into public.driver_earnings (driver_id, order_id, kind, amount_cents)
      values (o.driver_id, o.id, 'rush_bonus', o.driver_rush_bonus_cents)
      on conflict (order_id, kind) do nothing;
    end if;
  end if;

  perform public.notify_user(o.customer_id, 'order_' || _to::text,
    case _to when 'at_store' then 'Courier at the store'
             when 'picked_up' then 'Supplies picked up'
             when 'en_route' then 'On the way to you'
             when 'delivered' then 'Delivered — thanks for using ClipDrop' end,
    case _to when 'delivered' then 'Order #' || o.order_number || ' was delivered. Want to add a tip?'
             else 'Order #' || o.order_number || ': ' || public.status_label(_to) || '.' end,
    o.id, '/orders/' || o.id);
  return o;
end $$;

create or replace function public.update_order_status(_order_id uuid, _status public.order_status,
                                                      _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('driver'); o public.orders;
begin
  select * into o from public.orders where id = _order_id for update;
  if not found or o.driver_id is distinct from uid then
    perform public.app_forbidden('Only the assigned courier can update this delivery.');
  end if;
  if public.next_status(o.status) is distinct from _status then
    perform public.app_raise(format('Can''t move from "%s" to "%s".', public.status_label(o.status),
                                    public.status_label(_status)), 'invalid_transition');
  end if;
  o := public.apply_status(o, _status, uid, 'driver', nullif(left(trim(coalesce(_note, '')), 300), ''));
  return jsonb_build_object('order_id', o.id, 'status', o.status);
end $$;

-- ---------- Chat -------------------------------------------------------------
-- Rules (enforced here and by RLS through chat_can_read):
--  * Priority Members: may send from order creation; keep sending after delivery.
--    Before a courier is assigned, messages wait in the thread for the eventual courier.
--  * Non-members: may send only from courier acceptance until delivery; then read-only.
--  * Cancelled orders are read-only for everyone except admins.
create or replace function public.chat_access(_order_id uuid, _user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  o public.orders;
  member boolean;
  active boolean;
begin
  select * into o from public.orders where id = _order_id;
  if not found or _user is null then
    return jsonb_build_object('can_read', false, 'can_send', false, 'role', null, 'reason', 'Not available.');
  end if;
  member := public.is_active_member(o.customer_id);
  active := o.status in ('accepted', 'at_store', 'picked_up', 'en_route');

  if _user = o.customer_id then
    return case
      when o.status = 'cancelled' then jsonb_build_object('can_read', true, 'can_send', false, 'role', 'customer',
           'reason', 'This order was cancelled. Chat is read-only.')
      when member then jsonb_build_object('can_read', true, 'can_send', true, 'role', 'customer',
           'reason', case when o.driver_id is null then 'Priority Member: your messages will be waiting for your courier.' end)
      when active then jsonb_build_object('can_read', true, 'can_send', true, 'role', 'customer', 'reason', null)
      when o.status = 'delivered' then jsonb_build_object('can_read', true, 'can_send', false, 'role', 'customer',
           'reason', 'Chat is read-only after delivery. Priority Members keep chat access.')
      else jsonb_build_object('can_read', true, 'can_send', false, 'role', 'customer',
           'reason', 'Chat opens when a courier accepts your order. Priority Members can message right away.')
    end;
  elsif o.driver_id is not null and _user = o.driver_id then
    return case
      when active or (o.status = 'delivered' and member)
        then jsonb_build_object('can_read', true, 'can_send', true, 'role', 'driver', 'reason', null)
      else jsonb_build_object('can_read', true, 'can_send', false, 'role', 'driver',
           'reason', 'This delivery is complete. Chat is read-only.')
    end;
  elsif public.has_role(_user, 'admin') then
    return jsonb_build_object('can_read', true, 'can_send', true, 'role', 'admin', 'reason', 'Viewing as admin.');
  end if;
  return jsonb_build_object('can_read', false, 'can_send', false, 'role', null, 'reason', 'Not available.');
end $$;

create or replace function public.chat_can_read(_order_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((public.chat_access(_order_id, auth.uid()) ->> 'can_read')::boolean, false)
$$;

create or replace function public.message_json(m public.chat_messages)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', m.id, 'order_id', m.order_id, 'sender_id', m.sender_id,
                            'sender_kind', m.sender_kind, 'body', m.body, 'client_id', m.client_id,
                            'created_at', m.created_at)
$$;

create or replace function public.chat_send_message(_order_id uuid, _body text, _client_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_uid();
  acc jsonb := public.chat_access(_order_id, uid);
  body text := trim(coalesce(_body, ''));
  m public.chat_messages;
  o public.orders;
  recipient uuid;
begin
  if not (acc ->> 'can_read')::boolean then perform public.app_raise('Order not found.', 'not_found'); end if;
  if not (acc ->> 'can_send')::boolean then
    perform public.app_raise(coalesce(acc ->> 'reason', 'You can''t send messages on this order.'), 'chat_closed');
  end if;
  if char_length(body) = 0 then perform public.app_raise('Type a message first.', 'empty_message'); end if;
  if char_length(body) > 1000 then perform public.app_raise('Messages are limited to 1000 characters.', 'too_long'); end if;
  if _client_id is null then perform public.app_raise('Missing message id.', 'invalid_request'); end if;

  -- Duplicate-safe: retrying with the same client id returns the original message.
  insert into public.chat_messages (order_id, sender_id, sender_kind, body, client_id)
  values (_order_id, uid, acc ->> 'role', body, _client_id)
  on conflict (sender_id, client_id) do nothing
  returning * into m;
  if not found then
    select * into m from public.chat_messages where sender_id = uid and client_id = _client_id;
    if m.order_id <> _order_id then perform public.app_raise('Duplicate message id.', 'invalid_request'); end if;
    return public.message_json(m) || jsonb_build_object('duplicate', true);
  end if;

  select * into o from public.orders where id = _order_id;
  recipient := case when uid = o.customer_id then o.driver_id else o.customer_id end;
  -- One message notification per minute per thread (avoids notification spam).
  if recipient is not null and recipient <> uid and not exists (
      select 1 from public.notifications n where n.user_id = recipient and n.order_id = _order_id
        and n.kind = 'message' and n.read_at is null and n.created_at > now() - interval '60 seconds') then
    perform public.notify_user(recipient, 'message', 'New message · Order #' || o.order_number, left(body, 120),
                               o.id, case when recipient = o.driver_id then '/driver/active' else '/orders/' || o.id end);
  end if;
  return public.message_json(m) || jsonb_build_object('duplicate', false);
end $$;

create or replace function public.chat_list(_order_id uuid, _after timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid(); acc jsonb := public.chat_access(_order_id, uid);
begin
  if not (acc ->> 'can_read')::boolean then perform public.app_raise('Order not found.', 'not_found'); end if;
  return jsonb_build_object(
    'access', acc,
    'messages', coalesce((select jsonb_agg(public.message_json(m) order by m.created_at, m.id)
                          from public.chat_messages m
                          where m.order_id = _order_id and (_after is null or m.created_at > _after)), '[]'::jsonb),
    'unread', (select count(*) from public.chat_messages m
               where m.order_id = _order_id and m.sender_id <> uid
                 and m.created_at > coalesce((select last_read_at from public.chat_reads r
                                              where r.order_id = _order_id and r.user_id = uid), '-infinity')));
end $$;

create or replace function public.chat_mark_read(_order_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  if not public.chat_can_read(_order_id) then perform public.app_raise('Order not found.', 'not_found'); end if;
  insert into public.chat_reads (order_id, user_id, last_read_at) values (_order_id, uid, now())
  on conflict (order_id, user_id) do update set last_read_at = excluded.last_read_at;
  update public.notifications set read_at = now()
   where user_id = uid and order_id = _order_id and kind = 'message' and read_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- Location is visible to: the driver, admins, and the customer of an ACTIVE order assigned to that driver.
create or replace function public.can_view_driver_location(_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() = _driver
      or public.is_admin()
      or exists (select 1 from public.orders o where o.driver_id = _driver and o.customer_id = auth.uid()
                 and o.status in ('accepted', 'at_store', 'picked_up', 'en_route'))
$$;
