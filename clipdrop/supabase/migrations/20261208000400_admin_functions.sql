-- =============================================================================
-- Admin operations. Every function checks the protected user_roles table and
-- every mutation writes to audit_log.
-- =============================================================================

create or replace function public.admin_overview(_days integer default 14)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d integer := least(greatest(coalesce(_days, 14), 1), 90);
begin
  perform public.require_role('admin');
  return jsonb_build_object(
    'days', d,
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', day::date, 'orders', orders, 'delivered', delivered,
                                          'revenue_cents', revenue, 'avg_delivery_minutes', avg_min) order by day)
      from (
        select g.day,
               count(o.id) filter (where o.status <> 'pending' or o.paid_at is not null) as orders,
               count(o.id) filter (where o.status = 'delivered') as delivered,
               coalesce(sum(o.total_cents) filter (where o.status = 'delivered'), 0) as revenue,
               round(avg(extract(epoch from o.delivered_at - o.paid_at) / 60) filter (where o.status = 'delivered')::numeric, 1) as avg_min
        from generate_series(date_trunc('day', now()) - make_interval(days => d - 1), date_trunc('day', now()), interval '1 day') g(day)
        left join public.orders o on o.created_at >= g.day and o.created_at < g.day + interval '1 day'
        group by g.day) x), '[]'::jsonb),
    'totals', jsonb_build_object(
      'orders', (select count(*) from public.orders where created_at >= now() - make_interval(days => d) and paid_at is not null),
      'delivered', (select count(*) from public.orders where delivered_at >= now() - make_interval(days => d)),
      'gross_revenue_cents', (select coalesce(sum(total_cents), 0) from public.orders where delivered_at >= now() - make_interval(days => d)),
      'fee_revenue_cents', (select coalesce(sum(delivery_fee_cents + rush_fee_cents), 0) from public.orders where delivered_at >= now() - make_interval(days => d)),
      'avg_delivery_minutes', (select round(avg(extract(epoch from delivered_at - paid_at) / 60)::numeric, 1) from public.orders where delivered_at >= now() - make_interval(days => d)),
      'driver_earnings_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where created_at >= now() - make_interval(days => d)),
      'tips_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where kind = 'tip' and created_at >= now() - make_interval(days => d)),
      'payouts_paid_cents', (select coalesce(sum(amount_cents), 0) from public.payouts where status = 'paid' and paid_at >= now() - make_interval(days => d)),
      'unpaid_driver_balance_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where payout_id is null)),
    'live', jsonb_build_object(
      'searching', (select count(*) from public.orders where status = 'searching'),
      'active', (select count(*) from public.orders where status in ('accepted', 'at_store', 'picked_up', 'en_route')),
      'awaiting_payment', (select count(*) from public.orders where status = 'pending'),
      'online_drivers', (select count(*) from public.driver_profiles where is_online),
      'active_members', (select count(*) from public.subscriptions s where public.is_active_member(s.user_id)),
      'flagged', (select count(*) from public.orders where flagged),
      'payment_issues', (select count(*) from public.orders where payment_status in ('failed', 'release_pending', 'capture_pending'))),
    'settings_are_demo_defaults', (select values_are_demo_defaults from public.platform_settings where id)
  );
end $$;

-- ---------- Settings ---------------------------------------------------------
create or replace function public.get_public_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.platform_settings := public.settings();
begin
  perform public.require_uid();
  return jsonb_build_object('delivery_fee_cents', s.delivery_fee_cents, 'rush_fee_cents', s.rush_fee_cents,
                            'tax_rate_bps', s.tax_rate_bps, 'membership_price_cents', s.membership_price_cents,
                            'location_stale_seconds', s.location_stale_seconds,
                            'offer_timeout_seconds', s.offer_timeout_seconds,
                            'values_are_demo_defaults', s.values_are_demo_defaults);
end $$;

create or replace function public.admin_get_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return to_jsonb(public.settings()) - 'id';
end $$;

create or replace function public.admin_update_settings(_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_role('admin');
  prev jsonb := to_jsonb(public.settings());
  allowed text[] := array['delivery_fee_cents', 'rush_fee_cents', 'tax_rate_bps', 'driver_base_pay_cents',
    'driver_rush_bonus_cents', 'dispatch_initial_radius_km', 'dispatch_radius_step_km', 'dispatch_max_radius_km',
    'dispatch_batch_size', 'offer_timeout_seconds', 'dispatch_retry_seconds', 'dispatch_give_up_minutes',
    'unpaid_order_timeout_minutes', 'location_stale_seconds', 'eta_speed_kmh', 'eta_pickup_minutes'];
  k text;
  merged jsonb;
begin
  for k in select jsonb_object_keys(_patch) loop
    if not k = any(allowed) then perform public.app_raise('Unknown or read-only setting: ' || k, 'invalid_setting'); end if;
  end loop;
  merged := prev || _patch;
  update public.platform_settings set
    delivery_fee_cents = (merged ->> 'delivery_fee_cents')::int,
    rush_fee_cents = (merged ->> 'rush_fee_cents')::int,
    tax_rate_bps = (merged ->> 'tax_rate_bps')::int,
    driver_base_pay_cents = (merged ->> 'driver_base_pay_cents')::int,
    driver_rush_bonus_cents = (merged ->> 'driver_rush_bonus_cents')::int,
    dispatch_initial_radius_km = (merged ->> 'dispatch_initial_radius_km')::numeric,
    dispatch_radius_step_km = (merged ->> 'dispatch_radius_step_km')::numeric,
    dispatch_max_radius_km = (merged ->> 'dispatch_max_radius_km')::numeric,
    dispatch_batch_size = (merged ->> 'dispatch_batch_size')::int,
    offer_timeout_seconds = (merged ->> 'offer_timeout_seconds')::int,
    dispatch_retry_seconds = (merged ->> 'dispatch_retry_seconds')::int,
    dispatch_give_up_minutes = (merged ->> 'dispatch_give_up_minutes')::int,
    unpaid_order_timeout_minutes = (merged ->> 'unpaid_order_timeout_minutes')::int,
    location_stale_seconds = (merged ->> 'location_stale_seconds')::int,
    eta_speed_kmh = (merged ->> 'eta_speed_kmh')::numeric,
    eta_pickup_minutes = (merged ->> 'eta_pickup_minutes')::int,
    values_are_demo_defaults = false,
    updated_at = now(), updated_by = uid
  where id;
  perform public.audit('settings.update', 'platform_settings', 'singleton',
                       jsonb_build_object('before', prev - 'updated_at', 'patch', _patch));
  return public.admin_get_settings();
exception when check_violation then
  perform public.app_raise('One of those values is out of range. Check the limits and try again.', 'invalid_setting');
  return null;
end $$;

-- ---------- Stores -----------------------------------------------------------
create or replace function public.admin_list_stores()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(public.store_json(s) order by s.name) from public.stores s), '[]'::jsonb);
end $$;

create or replace function public.admin_upsert_store(_store jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); s public.stores; sid uuid := nullif(_store ->> 'id', '')::uuid;
begin
  if sid is null then
    insert into public.stores (name, address_line, city, state, postal_code, lat, lng, phone, image_url, timezone, is_active)
    values (_store ->> 'name', _store ->> 'address_line', _store ->> 'city', _store ->> 'state', _store ->> 'postal_code',
            (_store ->> 'lat')::float8, (_store ->> 'lng')::float8, nullif(_store ->> 'phone', ''),
            nullif(_store ->> 'image_url', ''), coalesce(nullif(_store ->> 'timezone', ''), 'America/New_York'),
            coalesce((_store ->> 'is_active')::boolean, true))
    returning * into s;
  else
    update public.stores set
      name = coalesce(_store ->> 'name', name), address_line = coalesce(_store ->> 'address_line', address_line),
      city = coalesce(_store ->> 'city', city), state = coalesce(_store ->> 'state', state),
      postal_code = coalesce(_store ->> 'postal_code', postal_code),
      lat = coalesce((_store ->> 'lat')::float8, lat), lng = coalesce((_store ->> 'lng')::float8, lng),
      phone = case when _store ? 'phone' then nullif(_store ->> 'phone', '') else phone end,
      image_url = case when _store ? 'image_url' then nullif(_store ->> 'image_url', '') else image_url end,
      timezone = coalesce(nullif(_store ->> 'timezone', ''), timezone),
      is_active = coalesce((_store ->> 'is_active')::boolean, is_active)
    where id = sid returning * into s;
    if not found then perform public.app_raise('Store not found.', 'not_found'); end if;
  end if;
  perform public.audit(case when sid is null then 'store.create' else 'store.update' end, 'stores', s.id::text, _store);
  return public.store_json(s);
exception when not_null_violation or check_violation or invalid_text_representation then
  perform public.app_raise('Store details are incomplete or invalid.', 'invalid_store');
  return null;
end $$;

-- _hours: [{"day_of_week":0-6,"open_time":"08:00","close_time":"20:00"}]; missing days are closed.
create or replace function public.admin_set_store_hours(_store_id uuid, _hours jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin');
begin
  if not exists (select 1 from public.stores where id = _store_id) then perform public.app_raise('Store not found.', 'not_found'); end if;
  delete from public.store_hours where store_id = _store_id;
  insert into public.store_hours (store_id, day_of_week, open_time, close_time)
  select _store_id, (h ->> 'day_of_week')::smallint, (h ->> 'open_time')::time, (h ->> 'close_time')::time
  from jsonb_array_elements(coalesce(_hours, '[]'::jsonb)) h;
  perform public.audit('store.hours', 'stores', _store_id::text, jsonb_build_object('hours', _hours));
  return (select public.store_json(s) from public.stores s where s.id = _store_id);
exception when check_violation or unique_violation or invalid_datetime_format then
  perform public.app_raise('Hours are invalid: closing time must be after opening time, one row per day.', 'invalid_hours');
  return null;
end $$;

-- ---------- Catalog & inventory ----------------------------------------------
create or replace function public.admin_list_products(_store_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object(
            'inventory', coalesce((select jsonb_agg(jsonb_build_object('store_id', sp.store_id, 'store_name', s.name,
                                     'price_cents', sp.price_cents, 'stock_qty', sp.stock_qty, 'is_available', sp.is_available)
                                     order by s.name)
                                   from public.store_products sp join public.stores s on s.id = sp.store_id
                                   where sp.product_id = p.id and (_store_id is null or sp.store_id = _store_id)), '[]'::jsonb))
          order by p.category, p.name)
          from public.products p), '[]'::jsonb);
end $$;

create or replace function public.admin_upsert_product(_product jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); p public.products; pid uuid := nullif(_product ->> 'id', '')::uuid;
begin
  if pid is null then
    insert into public.products (name, brand, category, description, image_url, is_active)
    values (_product ->> 'name', _product ->> 'brand', (_product ->> 'category')::public.product_category,
            coalesce(_product ->> 'description', ''), nullif(_product ->> 'image_url', ''),
            coalesce((_product ->> 'is_active')::boolean, true))
    returning * into p;
  else
    update public.products set
      name = coalesce(_product ->> 'name', name), brand = coalesce(_product ->> 'brand', brand),
      category = coalesce((_product ->> 'category')::public.product_category, category),
      description = coalesce(_product ->> 'description', description),
      image_url = case when _product ? 'image_url' then nullif(_product ->> 'image_url', '') else image_url end,
      is_active = coalesce((_product ->> 'is_active')::boolean, is_active)
    where id = pid returning * into p;
    if not found then perform public.app_raise('Product not found.', 'not_found'); end if;
  end if;
  perform public.audit(case when pid is null then 'product.create' else 'product.update' end, 'products', p.id::text, _product);
  return to_jsonb(p);
exception when not_null_violation or check_violation or invalid_text_representation then
  perform public.app_raise('Product details are incomplete or invalid.', 'invalid_product');
  return null;
end $$;

create or replace function public.admin_set_inventory(_store_id uuid, _product_id uuid, _price_cents integer,
                                                      _stock_qty integer, _is_available boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); sp public.store_products;
begin
  insert into public.store_products (store_id, product_id, price_cents, stock_qty, is_available)
  values (_store_id, _product_id, _price_cents, _stock_qty, coalesce(_is_available, true))
  on conflict (store_id, product_id) do update set price_cents = excluded.price_cents,
     stock_qty = excluded.stock_qty, is_available = excluded.is_available
  returning * into sp;
  perform public.audit('inventory.set', 'store_products', _store_id || ':' || _product_id,
                       jsonb_build_object('price_cents', _price_cents, 'stock_qty', _stock_qty, 'is_available', _is_available));
  return to_jsonb(sp);
exception when check_violation or foreign_key_violation or not_null_violation then
  perform public.app_raise('Price must be at least 1¢ and stock cannot be negative.', 'invalid_inventory');
  return null;
end $$;

-- ---------- Users ------------------------------------------------------------
create or replace function public.admin_list_users(_search text default null, _role text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(trim(coalesce(_search, '')), '');
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(u order by u ->> 'created_at' desc) from (
    select jsonb_build_object(
      'id', p.id, 'email', p.email, 'full_name', p.full_name, 'phone', p.phone, 'created_at', p.created_at,
      'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.user_roles r where r.user_id = p.id), '[]'::jsonb),
      'membership', public.membership_json(p.id),
      'driver', (select jsonb_build_object('is_online', d.is_online, 'vehicle_type', d.vehicle_type,
                                           'service_area', d.service_area, 'onboarding_complete', d.onboarding_complete)
                 from public.driver_profiles d where d.user_id = p.id),
      'order_count', (select count(*) from public.orders o where o.customer_id = p.id)) u
    from public.profiles p
    where (q is null or p.email ilike '%' || q || '%' or p.full_name ilike '%' || q || '%')
      and (_role is null or _role = '' or exists (select 1 from public.user_roles r where r.user_id = p.id and r.role::text = _role))
    order by p.created_at desc limit 200) x), '[]'::jsonb);
end $$;

-- Admins may grant/revoke barber and driver roles. The admin role itself is managed
-- only with the service-role CLI (dev/create-demo-users.ts / SQL), never from the app.
create or replace function public.admin_set_role(_user_id uuid, _role public.app_role, _enabled boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin');
begin
  if _role = 'admin' then perform public.app_forbidden('Admin access is managed outside the app.'); end if;
  if _enabled then
    insert into public.user_roles (user_id, role) values (_user_id, _role) on conflict do nothing;
  else
    delete from public.user_roles where user_id = _user_id and role = _role;
    if _role = 'driver' then update public.driver_profiles set is_online = false where user_id = _user_id; end if;
  end if;
  perform public.audit(case when _enabled then 'role.grant' else 'role.revoke' end, 'user_roles', _user_id::text,
                       jsonb_build_object('role', _role));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Orders -----------------------------------------------------------
create or replace function public.admin_list_orders(_status text default null, _flagged_only boolean default false,
                                                    _limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(public.order_summary_json(o) || jsonb_build_object(
            'customer_email', (select email from public.profiles where id = o.customer_id),
            'driver_name', (select full_name from public.driver_profiles where user_id = o.driver_id),
            'priority_tier', o.priority_tier, 'flagged', o.flagged, 'flag_reason', o.flag_reason,
            'dispatch_note', o.dispatch_note) order by o.created_at desc)
          from (select * from public.orders
                where (_status is null or _status = '' or status::text = _status
                       or (_status = 'active' and status in ('accepted', 'at_store', 'picked_up', 'en_route')))
                  and (not coalesce(_flagged_only, false) or flagged
                       or payment_status in ('failed', 'refunded', 'release_pending', 'capture_pending'))
                order by created_at desc limit least(greatest(coalesce(_limit, 100), 1), 500)) o), '[]'::jsonb);
end $$;

create or replace function public.admin_cancel_order(_order_id uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); o public.orders;
begin
  if char_length(trim(coalesce(_reason, ''))) < 3 then perform public.app_raise('Add a reason for the audit log.', 'reason_required'); end if;
  o := public.cancel_order_internal(_order_id, uid, 'admin', trim(_reason));
  perform public.audit('order.cancel', 'orders', _order_id::text, jsonb_build_object('reason', _reason));
  return public.get_order(_order_id);
end $$;

-- Admin moves an order one valid step forward (e.g. courier phone died).
create or replace function public.admin_advance_order(_order_id uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); o public.orders; nxt public.order_status;
begin
  if char_length(trim(coalesce(_reason, ''))) < 3 then perform public.app_raise('Add a reason for the audit log.', 'reason_required'); end if;
  select * into o from public.orders where id = _order_id for update;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  nxt := public.next_status(o.status);
  if nxt is null then perform public.app_raise('This order has no next step.', 'invalid_transition'); end if;
  o := public.apply_status(o, nxt, uid, 'admin', trim(_reason));
  perform public.audit('order.advance', 'orders', _order_id::text, jsonb_build_object('to', nxt, 'reason', _reason));
  return public.get_order(_order_id);
end $$;

-- Remove the assigned courier and put the order back into dispatch (before pickup only).
create or replace function public.admin_reassign_order(_order_id uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); o public.orders;
begin
  if char_length(trim(coalesce(_reason, ''))) < 3 then perform public.app_raise('Add a reason for the audit log.', 'reason_required'); end if;
  select * into o from public.orders where id = _order_id for update;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  if o.status not in ('accepted', 'at_store') then
    perform public.app_raise('Only orders that have not been picked up can be reassigned.', 'invalid_transition');
  end if;
  update public.orders set status = 'searching', driver_id = null, accepted_at = null, at_store_at = null,
         dispatch_round = 0, dispatch_radius_km = null, next_dispatch_at = now(), searching_since = now(),
         dispatch_note = 'Finding you a new courier…'
   where id = o.id;
  perform public.log_order_event(o.id, o.status, 'searching', uid, 'admin', trim(_reason));
  if o.driver_id is not null then
    perform public.notify_user(o.driver_id, 'order_reassigned', 'Delivery reassigned',
                               'Order #' || o.order_number || ' was reassigned by support.', o.id, '/driver');
  end if;
  perform public.audit('order.reassign', 'orders', _order_id::text, jsonb_build_object('from_driver', o.driver_id, 'reason', _reason));
  return public.get_order(_order_id);
end $$;

create or replace function public.admin_flag_order(_order_id uuid, _flagged boolean, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin');
begin
  update public.orders set flagged = _flagged, flag_reason = case when _flagged then nullif(trim(_reason), '') end
   where id = _order_id;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  perform public.audit(case when _flagged then 'order.flag' else 'order.unflag' end, 'orders', _order_id::text,
                       jsonb_build_object('reason', _reason));
  return public.get_order(_order_id);
end $$;

-- ---------- Subscriptions (read-only: Stripe is the source of truth) ---------
create or replace function public.admin_list_subscriptions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(jsonb_build_object(
            'user_id', s.user_id, 'email', p.email, 'full_name', p.full_name, 'status', s.status,
            'benefits_active', public.is_active_member(s.user_id), 'current_period_end', s.current_period_end,
            'cancel_at_period_end', s.cancel_at_period_end, 'unit_amount_cents', s.unit_amount_cents,
            'stripe_subscription_id', s.stripe_subscription_id, 'updated_at', s.updated_at) order by s.updated_at desc)
          from public.subscriptions s join public.profiles p on p.id = s.user_id), '[]'::jsonb);
end $$;

-- ---------- Payout ledger ----------------------------------------------------
create or replace function public.admin_payout_ledger()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return jsonb_build_object(
    'drivers', coalesce((select jsonb_agg(jsonb_build_object(
        'driver_id', d.user_id, 'full_name', d.full_name, 'payout_method', d.payout_method, 'payout_email', d.payout_email,
        'unpaid_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id and e.payout_id is null),
        'unpaid_tips_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id and e.payout_id is null and e.kind = 'tip'),
        'lifetime_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id),
        'last_paid_at', (select max(paid_at) from public.payouts p where p.driver_id = d.user_id and p.status = 'paid'))
        order by d.full_name) from public.driver_profiles d), '[]'::jsonb),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'driver_id', p.driver_id,
        'driver_name', (select full_name from public.driver_profiles where user_id = p.driver_id),
        'amount_cents', p.amount_cents, 'status', p.status, 'method', p.method, 'reference', p.reference,
        'note', p.note, 'created_at', p.created_at, 'paid_at', p.paid_at) order by p.created_at desc)
        from (select * from public.payouts order by created_at desc limit 200) p), '[]'::jsonb));
end $$;

-- Bundles all unpaid earnings for a driver into one pending payout.
create or replace function public.admin_create_payout(_driver_id uuid, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); total integer; p public.payouts;
begin
  perform pg_advisory_xact_lock(hashtextextended('clipdrop:payout:' || _driver_id::text, 0));
  select coalesce(sum(amount_cents), 0) into total from public.driver_earnings
   where driver_id = _driver_id and payout_id is null;
  if total <= 0 then perform public.app_raise('This courier has no unpaid earnings.', 'nothing_to_pay'); end if;
  insert into public.payouts (driver_id, amount_cents, method, note, created_by)
  values (_driver_id, total, coalesce((select payout_method from public.driver_profiles where user_id = _driver_id), 'manual'),
          nullif(trim(coalesce(_note, '')), ''), uid)
  returning * into p;
  update public.driver_earnings set payout_id = p.id where driver_id = _driver_id and payout_id is null;
  perform public.audit('payout.create', 'payouts', p.id::text, jsonb_build_object('driver_id', _driver_id, 'amount_cents', total));
  return to_jsonb(p);
end $$;

create or replace function public.admin_mark_payout_paid(_payout_id uuid, _reference text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); p public.payouts;
begin
  if char_length(trim(coalesce(_reference, ''))) < 2 then
    perform public.app_raise('Add the transfer reference (e.g. bank or Stripe transfer id).', 'reference_required');
  end if;
  update public.payouts set status = 'paid', paid_at = now(), paid_by = uid, reference = trim(_reference)
   where id = _payout_id and status = 'pending' returning * into p;
  if not found then perform public.app_raise('Payout not found or already paid.', 'not_found'); end if;
  perform public.notify_user(p.driver_id, 'payout', 'Payout sent',
                             format('$%s was marked paid.', to_char(p.amount_cents / 100.0, 'FM999990.00')), null, '/driver/payouts');
  perform public.audit('payout.paid', 'payouts', p.id::text, jsonb_build_object('reference', _reference));
  return to_jsonb(p);
end $$;

create or replace function public.admin_void_payout(_payout_id uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); p public.payouts;
begin
  update public.payouts set status = 'void', note = coalesce(note || ' · ', '') || 'Voided: ' || coalesce(_reason, '')
   where id = _payout_id and status = 'pending' returning * into p;
  if not found then perform public.app_raise('Only pending payouts can be voided.', 'not_found'); end if;
  update public.driver_earnings set payout_id = null where payout_id = p.id;
  perform public.audit('payout.void', 'payouts', p.id::text, jsonb_build_object('reason', _reason));
  return to_jsonb(p);
end $$;

create or replace function public.admin_audit_log(_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object('actor_email', (select email from public.profiles where id = a.actor_id))
                                    order by a.created_at desc)
                   from (select * from public.audit_log order by created_at desc limit least(greatest(_limit, 1), 500)) a), '[]'::jsonb);
end $$;
