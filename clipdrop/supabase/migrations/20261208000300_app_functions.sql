-- =============================================================================
-- Account, order views, driver operations, tips, and service-only (svc_*)
-- functions used by Stripe webhooks/workers.
-- =============================================================================

-- ---------- Me / profile -----------------------------------------------------
create or replace function public.membership_json(_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_active', public.is_active_member(_user),
    'price_cents', (select membership_price_cents from public.platform_settings where id),
    'status', s.status,
    'current_period_end', s.current_period_end,
    'cancel_at_period_end', coalesce(s.cancel_at_period_end, false),
    'canceled_at', s.canceled_at)
  from (select 1) one
  left join public.subscriptions s on s.user_id = _user
$$;

create or replace function public.get_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid(); p public.profiles;
begin
  select * into p from public.profiles where id = uid;
  return jsonb_build_object(
    'id', uid,
    'email', p.email,
    'full_name', p.full_name,
    'phone', p.phone,
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = uid), '[]'::jsonb),
    'membership', public.membership_json(uid),
    'driver', (select to_jsonb(d) - 'stripe_account_id' from public.driver_profiles d where d.user_id = uid),
    'unread_notifications', (select count(*) from public.notifications where user_id = uid and read_at is null)
  );
end $$;

create or replace function public.update_profile(_full_name text, _phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  if char_length(trim(coalesce(_full_name, ''))) < 2 then
    perform public.app_raise('Enter your name.', 'invalid_name');
  end if;
  update public.profiles set full_name = left(trim(_full_name), 120),
                             phone = nullif(left(trim(coalesce(_phone, '')), 32), '')
   where id = uid;
  return public.get_me();
end $$;

-- ---------- Addresses --------------------------------------------------------
create or replace function public.list_addresses()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  return coalesce((select jsonb_agg(to_jsonb(a) - 'user_id' order by a.is_default desc, a.created_at)
                   from public.addresses a where a.user_id = uid), '[]'::jsonb);
end $$;

create or replace function public.upsert_address(_address jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_uid();
  a public.addresses;
  aid uuid := nullif(_address ->> 'id', '')::uuid;
  make_default boolean := coalesce((_address ->> 'is_default')::boolean, false)
                          or not exists (select 1 from public.addresses where user_id = uid);
begin
  if (_address ->> 'lat') is null or (_address ->> 'lng') is null then
    perform public.app_raise('Set the delivery location on the map (or use your current location).', 'missing_location');
  end if;
  if (select count(*) from public.addresses where user_id = uid) >= 20 and aid is null then
    perform public.app_raise('You can save up to 20 addresses.', 'too_many');
  end if;
  if make_default then update public.addresses set is_default = false where user_id = uid and is_default; end if;

  if aid is null then
    insert into public.addresses (user_id, label, line1, line2, city, state, postal_code, lat, lng, instructions, is_default)
    values (uid, coalesce(nullif(trim(_address ->> 'label'), ''), 'Shop'), trim(_address ->> 'line1'),
            nullif(trim(_address ->> 'line2'), ''), trim(_address ->> 'city'), trim(_address ->> 'state'),
            trim(_address ->> 'postal_code'), (_address ->> 'lat')::float8, (_address ->> 'lng')::float8,
            nullif(trim(_address ->> 'instructions'), ''), make_default)
    returning * into a;
  else
    update public.addresses set
      label = coalesce(nullif(trim(_address ->> 'label'), ''), 'Shop'), line1 = trim(_address ->> 'line1'),
      line2 = nullif(trim(_address ->> 'line2'), ''), city = trim(_address ->> 'city'),
      state = trim(_address ->> 'state'), postal_code = trim(_address ->> 'postal_code'),
      lat = (_address ->> 'lat')::float8, lng = (_address ->> 'lng')::float8,
      instructions = nullif(trim(_address ->> 'instructions'), ''),
      is_default = make_default or is_default
    where id = aid and user_id = uid
    returning * into a;
    if not found then perform public.app_raise('Address not found.', 'not_found'); end if;
  end if;
  return to_jsonb(a) - 'user_id';
end $$;

create or replace function public.set_default_address(_address_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  if not exists (select 1 from public.addresses where id = _address_id and user_id = uid) then
    perform public.app_raise('Address not found.', 'not_found');
  end if;
  update public.addresses set is_default = false where user_id = uid and is_default and id <> _address_id;
  update public.addresses set is_default = true where id = _address_id;
  return public.list_addresses();
end $$;

create or replace function public.delete_address(_address_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid(); was_default boolean;
begin
  delete from public.addresses where id = _address_id and user_id = uid returning is_default into was_default;
  if not found then perform public.app_raise('Address not found.', 'not_found'); end if;
  if was_default then
    update public.addresses set is_default = true
     where id = (select id from public.addresses where user_id = uid order by created_at limit 1);
  end if;
  return public.list_addresses();
end $$;

-- ---------- Order views ------------------------------------------------------
create or replace function public.order_summary_json(o public.orders)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'status', o.status, 'status_label', public.status_label(o.status),
    'speed', o.speed, 'total_cents', o.total_cents, 'payment_status', o.payment_status,
    'is_priority_member', o.is_priority_member, 'created_at', o.created_at, 'delivered_at', o.delivered_at,
    'store', jsonb_build_object('id', st.id, 'name', st.name, 'image_url', st.image_url),
    'item_count', (select coalesce(sum(quantity), 0) from public.order_items where order_id = o.id),
    'items_preview', (select string_agg(product_name, ', ' order by product_name) from
                       (select product_name from public.order_items where order_id = o.id limit 3) x))
  from public.stores st where st.id = o.store_id
$$;

create or replace function public.my_orders(_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  return coalesce((select jsonb_agg(public.order_summary_json(o) order by o.created_at desc)
                   from (select * from public.orders where customer_id = uid
                         order by created_at desc limit least(greatest(_limit, 1), 200)) o), '[]'::jsonb);
end $$;

create or replace function public.get_order(_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := public.require_uid();
  o public.orders;
  st public.stores;
  s public.platform_settings := public.settings();
  viewer text;
  dl public.driver_locations;
  dp public.driver_profiles;
  cust public.profiles;
  active boolean;
  show_location boolean;
  stale boolean;
  eta integer;
  dist_km double precision;
  tip public.tips;
begin
  select * into o from public.orders where id = _order_id;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  viewer := case when o.customer_id = uid then 'customer'
                 when o.driver_id = uid then 'driver'
                 when public.has_role(uid, 'admin') then 'admin' end;
  if viewer is null then perform public.app_raise('Order not found.', 'not_found'); end if;

  select * into st from public.stores where id = o.store_id;
  select * into dp from public.driver_profiles where user_id = o.driver_id;
  select * into cust from public.profiles where id = o.customer_id;
  select * into tip from public.tips where order_id = o.id;
  active := o.status in ('accepted', 'at_store', 'picked_up', 'en_route');
  show_location := active and o.driver_id is not null;

  if show_location then
    select * into dl from public.driver_locations where driver_id = o.driver_id;
    if dl.driver_id is not null then
      stale := dl.updated_at < now() - make_interval(secs => s.location_stale_seconds);
      -- Estimated ETA: straight-line distance at the configured average speed (+ pickup time if not picked up).
      if o.status in ('accepted', 'at_store') then
        dist_km := public.km_between(dl.lat, dl.lng, st.lat, st.lng) + public.km_between(st.lat, st.lng, o.delivery_lat, o.delivery_lng);
        eta := ceil(dist_km / s.eta_speed_kmh * 60 * 1.3 + case when o.status = 'accepted' then s.eta_pickup_minutes else s.eta_pickup_minutes / 2 end);
      else
        dist_km := public.km_between(dl.lat, dl.lng, o.delivery_lat, o.delivery_lng);
        eta := ceil(dist_km / s.eta_speed_kmh * 60 * 1.3);
      end if;
      eta := greatest(eta, 1);
    end if;
  end if;

  return jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'viewer', viewer,
    'status', o.status, 'status_label', public.status_label(o.status),
    'speed', o.speed, 'is_priority_member', o.is_priority_member,
    'priority_tier', case when viewer = 'admin' then o.priority_tier end,
    'created_at', o.created_at, 'paid_at', o.paid_at, 'accepted_at', o.accepted_at, 'at_store_at', o.at_store_at,
    'picked_up_at', o.picked_up_at, 'en_route_at', o.en_route_at, 'delivered_at', o.delivered_at,
    'cancelled_at', o.cancelled_at, 'cancel_reason', o.cancel_reason, 'notes', o.notes,
    'store', jsonb_build_object('id', st.id, 'name', st.name, 'address_line', st.address_line, 'city', st.city,
                                'state', st.state, 'postal_code', st.postal_code, 'lat', st.lat, 'lng', st.lng,
                                'phone', st.phone, 'image_url', st.image_url),
    'delivery_address', o.delivery_address, 'delivery_lat', o.delivery_lat, 'delivery_lng', o.delivery_lng,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id,
                         'name', i.product_name, 'brand', i.brand, 'image_url', i.image_url,
                         'unit_price_cents', i.unit_price_cents, 'quantity', i.quantity,
                         'line_total_cents', i.line_total_cents, 'substitution_note', i.substitution_note)
                         order by i.product_name)
                       from public.order_items i where i.order_id = o.id), '[]'::jsonb),
    'pricing', case when viewer in ('customer', 'admin') then jsonb_build_object(
                  'subtotal_cents', o.subtotal_cents, 'delivery_fee_cents', o.delivery_fee_cents,
                  'delivery_fee_waived', o.delivery_fee_waived, 'rush_fee_cents', o.rush_fee_cents,
                  'tax_rate_bps', o.tax_rate_bps, 'tax_cents', o.tax_cents, 'total_cents', o.total_cents) end,
    'payment_status', case when viewer in ('customer', 'admin') then o.payment_status end,
    'payment_error', case when viewer in ('customer', 'admin') then o.payment_error end,
    'stripe_payment_intent_id', case when viewer = 'admin' then o.stripe_payment_intent_id end,
    'flagged', case when viewer = 'admin' then o.flagged end,
    'flag_reason', case when viewer = 'admin' then o.flag_reason end,
    'events', coalesce((select jsonb_agg(jsonb_build_object('to_status', e.to_status, 'label', public.status_label(e.to_status),
                          'actor_kind', e.actor_kind, 'note', e.note, 'created_at', e.created_at) order by e.id)
                        from public.order_status_events e where e.order_id = o.id), '[]'::jsonb),
    'dispatch', case when viewer in ('customer', 'admin') and o.status = 'searching' then jsonb_build_object(
                   'note', o.dispatch_note, 'round', o.dispatch_round, 'radius_km', o.dispatch_radius_km,
                   'searching_since', o.searching_since,
                   'live_offers', (select count(*) from public.order_offers f where f.order_id = o.id and f.status = 'offered')) end,
    'driver', case when o.driver_id is null then null
                   when viewer = 'customer' then jsonb_build_object(
                     'first_name', public.first_name(dp.full_name), 'vehicle_type', dp.vehicle_type,
                     'vehicle_description', dp.vehicle_description,
                     'phone', case when active then dp.phone end)
                   else jsonb_build_object('id', o.driver_id, 'full_name', dp.full_name, 'phone', dp.phone,
                                           'vehicle_type', dp.vehicle_type, 'vehicle_description', dp.vehicle_description) end,
    'driver_location', case when show_location and dl.driver_id is not null then jsonb_build_object(
                          'lat', dl.lat, 'lng', dl.lng, 'heading', dl.heading, 'updated_at', dl.updated_at, 'stale', stale) end,
    'eta', case when eta is not null then jsonb_build_object('minutes', eta, 'estimated', true, 'location_stale', stale) end,
    'customer', case when viewer = 'admin' then jsonb_build_object('id', cust.id, 'full_name', cust.full_name,
                                                                   'email', cust.email, 'phone', cust.phone)
                     when viewer = 'driver' then jsonb_build_object('first_name', public.first_name(cust.full_name),
                                                                    'phone', case when active then cust.phone end) end,
    'earnings', case when viewer in ('driver', 'admin') then jsonb_build_object(
                   'base_cents', o.driver_base_pay_cents, 'rush_bonus_cents', o.driver_rush_bonus_cents,
                   'tip_cents', case when tip.status = 'confirmed' then tip.amount_cents else 0 end,
                   'recorded', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where order_id = o.id)) end,
    'tip', case when tip.id is not null then jsonb_build_object('amount_cents', tip.amount_cents, 'status', tip.status,
                                                                'confirmed_at', tip.confirmed_at) end,
    'can_cancel', viewer = 'customer' and o.status in ('pending', 'searching'),
    'can_tip', viewer = 'customer' and o.status = 'delivered' and o.driver_id is not null
               and coalesce(tip.status::text, '') <> 'confirmed',
    'chat', public.chat_access(o.id, uid)
  );
end $$;

-- Items from a past order that can be re-added to the cart at the same store, with current prices.
create or replace function public.reorder_items(_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid(); o public.orders;
begin
  select * into o from public.orders where id = _order_id and customer_id = uid;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  return jsonb_build_object(
    'store', (select public.store_json(s) from public.stores s where s.id = o.store_id),
    'speed', o.speed,
    'items', coalesce((select jsonb_agg(public.product_json(p, o.store_id)
                                         || jsonb_build_object('quantity', i.quantity, 'substitution_note', i.substitution_note))
                       from public.order_items i join public.products p on p.id = i.product_id
                       where i.order_id = o.id and p.is_active), '[]'::jsonb));
end $$;

-- ---------- Notifications ----------------------------------------------------
create or replace function public.list_notifications(_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id' order by n.created_at desc)
                       from (select * from public.notifications where user_id = uid
                             order by created_at desc limit least(greatest(_limit, 1), 100)) n), '[]'::jsonb),
    'unread', (select count(*) from public.notifications where user_id = uid and read_at is null));
end $$;

create or replace function public.mark_notifications_read(_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid();
begin
  update public.notifications set read_at = now()
   where user_id = uid and read_at is null and (_ids is null or id = any(_ids));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Driver -----------------------------------------------------------
create or replace function public.driver_onboard(_profile jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  if char_length(trim(coalesce(_profile ->> 'full_name', ''))) < 2 then perform public.app_raise('Enter your full name.', 'invalid'); end if;
  if char_length(regexp_replace(coalesce(_profile ->> 'phone', ''), '\D', '', 'g')) < 7 then
    perform public.app_raise('Enter a valid phone number.', 'invalid');
  end if;
  if char_length(trim(coalesce(_profile ->> 'service_area', ''))) < 2 then perform public.app_raise('Enter your service area.', 'invalid'); end if;
  if coalesce(_profile ->> 'payout_method', 'manual') = 'manual'
     and coalesce(_profile ->> 'payout_email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform public.app_raise('Enter the email we should use for payout details.', 'invalid');
  end if;

  insert into public.driver_profiles (user_id, full_name, phone, vehicle_type, vehicle_description, payout_method,
                                      payout_email, service_area, service_lat, service_lng, onboarding_complete)
  values (uid, trim(_profile ->> 'full_name'), trim(_profile ->> 'phone'),
          (_profile ->> 'vehicle_type')::public.vehicle_type, nullif(trim(_profile ->> 'vehicle_description'), ''),
          coalesce(_profile ->> 'payout_method', 'manual')::public.payout_method,
          nullif(trim(_profile ->> 'payout_email'), ''), trim(_profile ->> 'service_area'),
          nullif(_profile ->> 'service_lat', '')::float8, nullif(_profile ->> 'service_lng', '')::float8, true)
  on conflict (user_id) do update set
    full_name = excluded.full_name, phone = excluded.phone, vehicle_type = excluded.vehicle_type,
    vehicle_description = excluded.vehicle_description, payout_method = excluded.payout_method,
    payout_email = excluded.payout_email, service_area = excluded.service_area,
    service_lat = excluded.service_lat, service_lng = excluded.service_lng, onboarding_complete = true;

  update public.profiles set full_name = trim(_profile ->> 'full_name'), phone = trim(_profile ->> 'phone') where id = uid;
  return public.get_me();
end $$;

create or replace function public.driver_set_online(_online boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('driver'); dp public.driver_profiles;
begin
  select * into dp from public.driver_profiles where user_id = uid for update;
  if not found or not dp.onboarding_complete then
    perform public.app_raise('Finish onboarding before going online.', 'onboarding_required');
  end if;
  if not _online and exists (select 1 from public.orders where driver_id = uid
                             and status in ('accepted', 'at_store', 'picked_up', 'en_route')) then
    perform public.app_raise('Finish your active delivery before going offline.', 'driver_busy');
  end if;
  update public.driver_profiles set is_online = _online,
         online_since = case when _online then coalesce(online_since, now()) else null end
   where user_id = uid;
  if not _online then
    -- Hand any outstanding offer straight back to dispatch.
    update public.orders set next_dispatch_at = now()
     where id in (select order_id from public.order_offers where driver_id = uid and status = 'offered');
    update public.order_offers set status = 'withdrawn', responded_at = now() where driver_id = uid and status = 'offered';
  end if;
  return jsonb_build_object('is_online', _online);
end $$;

create or replace function public.driver_update_location(_lat double precision, _lng double precision,
                                                         _accuracy_m double precision default null,
                                                         _heading double precision default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  if not exists (select 1 from public.driver_profiles where user_id = uid and onboarding_complete) then
    perform public.app_raise('Finish onboarding first.', 'onboarding_required');
  end if;
  if _lat is null or _lng is null or _lat not between -90 and 90 or _lng not between -180 and 180 then
    perform public.app_raise('Invalid location.', 'invalid_location');
  end if;
  insert into public.driver_locations (driver_id, lat, lng, accuracy_m, heading, updated_at)
  values (uid, _lat, _lng, _accuracy_m, _heading, now())
  on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m,
                                        heading = excluded.heading, updated_at = now();
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;

-- Offers show only what a courier needs to decide: no customer name or street address until accepted.
create or replace function public.driver_offers()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'offer_id', f.id, 'order_id', o.id, 'order_number', o.order_number, 'expires_at', f.expires_at,
      'seconds_left', greatest(0, floor(extract(epoch from f.expires_at - now()))),
      'speed', o.speed, 'is_priority_member', o.is_priority_member,
      'payout_estimate_cents', f.payout_estimate_cents,
      'pickup_distance_km', f.distance_km,
      'delivery_distance_km', round(public.km_between(st.lat, st.lng, o.delivery_lat, o.delivery_lng)::numeric, 1),
      'store', jsonb_build_object('name', st.name, 'address_line', st.address_line, 'city', st.city,
                                  'lat', st.lat, 'lng', st.lng),
      'dropoff_area', jsonb_build_object('city', o.delivery_address ->> 'city',
                                         'postal_code', o.delivery_address ->> 'postal_code'),
      'item_count', (select sum(quantity) from public.order_items where order_id = o.id))
      order by f.expires_at)
    from public.order_offers f
    join public.orders o on o.id = f.order_id
    join public.stores st on st.id = o.store_id
    where f.driver_id = uid and f.status = 'offered' and f.expires_at > now() and o.status = 'searching'
  ), '[]'::jsonb);
end $$;

create or replace function public.driver_active_delivery()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_role('driver'); oid uuid;
begin
  select id into oid from public.orders where driver_id = uid and status in ('accepted', 'at_store', 'picked_up', 'en_route');
  if oid is null then return null; end if;
  return public.get_order(oid);
end $$;

create or replace function public.driver_history(_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'status', o.status,
                       'status_label', public.status_label(o.status), 'speed', o.speed, 'store_name', st.name,
                       'delivered_at', o.delivered_at, 'created_at', o.created_at,
                       'earned_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.order_id = o.id)) order by o.created_at desc)
                   from (select * from public.orders where driver_id = uid order by created_at desc
                         limit least(greatest(_limit, 1), 100)) o
                   join public.stores st on st.id = o.store_id), '[]'::jsonb);
end $$;

create or replace function public.driver_earnings_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  return jsonb_build_object(
    'today_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where driver_id = uid and created_at >= date_trunc('day', now())),
    'week_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where driver_id = uid and created_at >= now() - interval '7 days'),
    'all_time_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where driver_id = uid),
    'tips_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where driver_id = uid and kind = 'tip'),
    'unpaid_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings where driver_id = uid and payout_id is null),
    'deliveries', (select count(*) from public.orders where driver_id = uid and status = 'delivered'),
    'pay_terms', (select jsonb_build_object('base_cents', driver_base_pay_cents, 'rush_bonus_cents', driver_rush_bonus_cents,
                                            'demo_defaults', values_are_demo_defaults) from public.platform_settings where id),
    'recent', coalesce((
      select jsonb_agg(x order by x.delivered_at desc nulls last) from (
        select o.id as order_id, o.order_number, o.delivered_at, o.speed,
               sum(e.amount_cents) filter (where e.kind = 'base') as base_cents,
               sum(e.amount_cents) filter (where e.kind = 'rush_bonus') as rush_bonus_cents,
               sum(e.amount_cents) filter (where e.kind = 'tip') as tip_cents,
               sum(e.amount_cents) as total_cents,
               bool_and(e.payout_id is not null) as paid_out
        from public.driver_earnings e join public.orders o on o.id = e.order_id
        where e.driver_id = uid
        group by o.id order by max(e.created_at) desc limit 30) x), '[]'::jsonb));
end $$;

create or replace function public.driver_payouts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.require_role('driver');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'amount_cents', p.amount_cents, 'status', p.status,
                       'method', p.method, 'reference', p.reference, 'created_at', p.created_at, 'paid_at', p.paid_at,
                       'earning_count', (select count(*) from public.driver_earnings e where e.payout_id = p.id))
                       order by p.created_at desc)
                   from public.payouts p where p.driver_id = uid and p.status <> 'void'), '[]'::jsonb);
end $$;

-- ---------- Tips -------------------------------------------------------------
-- Called with the CUSTOMER's JWT by the tip payment function before creating a PaymentIntent.
create or replace function public.prepare_tip(_order_id uuid, _amount_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_uid(); o public.orders; t public.tips;
begin
  select * into o from public.orders where id = _order_id and customer_id = uid;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  if o.status <> 'delivered' or o.driver_id is null then
    perform public.app_raise('You can tip once your order is delivered.', 'not_delivered');
  end if;
  if _amount_cents is null or _amount_cents < 100 or _amount_cents > 20000 then
    perform public.app_raise('Tips must be between $1 and $200.', 'invalid_amount');
  end if;
  select * into t from public.tips where order_id = o.id for update;
  if found and t.status = 'confirmed' then
    perform public.app_raise('You already tipped for this order. Thank you!', 'already_tipped');
  end if;
  insert into public.tips (order_id, customer_id, driver_id, amount_cents, status)
  values (o.id, uid, o.driver_id, _amount_cents, 'pending')
  on conflict (order_id) do update set
    amount_cents = excluded.amount_cents, status = 'pending',
    stripe_payment_intent_id = case when tips.amount_cents = excluded.amount_cents then tips.stripe_payment_intent_id end
  returning * into t;
  return jsonb_build_object('tip_id', t.id, 'order_id', o.id, 'order_number', o.order_number, 'customer_id', uid,
                            'amount_cents', t.amount_cents, 'stripe_payment_intent_id', t.stripe_payment_intent_id,
                            'email', (select email from public.profiles where id = uid));
end $$;

-- =============================================================================
-- Service-only functions (granted to service_role only; called by verified
-- Stripe webhook handlers and workers). Every one of them is idempotent.
-- =============================================================================
create or replace function public.svc_begin_stripe_event(_event_id text, _type text)
returns boolean language plpgsql security definer set search_path = public as $$
declare e public.stripe_events;
begin
  insert into public.stripe_events (id, type) values (_event_id, _type)
  on conflict (id) do nothing returning * into e;
  if found then return true; end if;
  -- Already seen: reprocess only if a previous attempt crashed before finishing.
  update public.stripe_events set attempts = attempts + 1
   where id = _event_id and processed_at is null and received_at < now() - interval '2 minutes'
  returning * into e;
  return found;
end $$;

create or replace function public.svc_finish_stripe_event(_event_id text)
returns void language sql security definer set search_path = public as $$
  update public.stripe_events set processed_at = now() where id = _event_id and processed_at is null
$$;

create or replace function public.svc_get_stripe_customer(_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select stripe_customer_id from public.stripe_customers where user_id = _user_id
$$;

create or replace function public.svc_link_stripe_customer(_user_id uuid, _stripe_customer_id text)
returns void language sql security definer set search_path = public as $$
  insert into public.stripe_customers (user_id, stripe_customer_id) values (_user_id, _stripe_customer_id)
  on conflict (user_id) do nothing
$$;

create or replace function public.svc_user_for_stripe_customer(_stripe_customer_id text)
returns uuid language sql stable security definer set search_path = public as $$
  select user_id from public.stripe_customers where stripe_customer_id = _stripe_customer_id
$$;

create or replace function public.svc_attach_order_payment_intent(_order_id uuid, _payment_intent_id text, _amount_cents integer)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = _order_id for update;
  if not found then perform public.app_raise('Order not found.', 'not_found'); end if;
  if _amount_cents <> o.total_cents then perform public.app_raise('Payment amount mismatch.', 'amount_mismatch'); end if;
  if o.stripe_payment_intent_id is not null and o.stripe_payment_intent_id <> _payment_intent_id then
    perform public.app_raise('Order already has a payment.', 'conflict');
  end if;
  update public.orders set stripe_payment_intent_id = _payment_intent_id,
         payment_status = case when payment_status = 'unpaid' then 'processing'::public.payment_status else payment_status end
   where id = o.id;
  insert into public.payments (kind, order_id, customer_id, stripe_payment_intent_id, amount_cents, status)
  values ('order', o.id, o.customer_id, _payment_intent_id, _amount_cents, 'processing')
  on conflict (stripe_payment_intent_id) do nothing;
end $$;

-- Funds held → start dispatch. Returns {"action":"release"} if the order was cancelled meanwhile.
create or replace function public.svc_payment_authorized(_payment_intent_id text, _amount_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.orders; s public.platform_settings := public.settings();
begin
  select * into o from public.orders where stripe_payment_intent_id = _payment_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_payment_intent'); end if;
  update public.payments set status = 'authorized', last_error = null where stripe_payment_intent_id = _payment_intent_id;
  if o.status = 'cancelled' then
    update public.orders set payment_status = 'release_pending' where id = o.id and payment_status not in ('released', 'captured', 'refunded');
    return jsonb_build_object('ok', true, 'action', 'release');
  end if;
  if o.payment_status in ('authorized', 'capture_pending', 'captured') or o.status <> 'pending' then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if _amount_cents < o.total_cents then
    update public.orders set flagged = true, flag_reason = 'Authorized amount lower than order total' where id = o.id;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;
  update public.orders set payment_status = 'authorized', payment_error = null, paid_at = now(),
         status = 'searching', searching_since = now(), dispatch_round = 0,
         dispatch_radius_km = s.dispatch_initial_radius_km, next_dispatch_at = now(),
         dispatch_note = 'Looking for a nearby courier…'
   where id = o.id;
  perform public.log_order_event(o.id, 'pending', 'searching', null, 'system', 'Payment authorized');
  perform public.notify_user(o.customer_id, 'order_paid', 'Payment confirmed',
                             'Order #' || o.order_number || ': finding you a courier now.', o.id, '/orders/' || o.id);
  perform public.dispatch_tick();
  return jsonb_build_object('ok', true, 'action', 'dispatched');
end $$;

create or replace function public.svc_payment_failed(_payment_intent_id text, _message text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  update public.payments set status = 'failed', last_error = left(_message, 300) where stripe_payment_intent_id = _payment_intent_id;
  select * into o from public.orders where stripe_payment_intent_id = _payment_intent_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if o.status = 'pending' and o.payment_status in ('unpaid', 'processing', 'failed') then
    update public.orders set payment_status = 'failed',
           payment_error = coalesce(left(_message, 300), 'Your payment was declined.') where id = o.id;
    perform public.notify_user(o.customer_id, 'payment_failed', 'Payment didn''t go through',
                               coalesce(left(_message, 200), 'Try another payment method.'), o.id, '/orders/' || o.id);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_payment_captured(_payment_intent_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.payments set status = 'captured' where stripe_payment_intent_id = _payment_intent_id and kind = 'order';
  update public.orders set payment_status = 'captured'
   where stripe_payment_intent_id = _payment_intent_id and payment_status in ('authorized', 'capture_pending');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_payment_released(_payment_intent_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.payments set status = 'released' where stripe_payment_intent_id = _payment_intent_id;
  update public.orders set payment_status = 'released'
   where stripe_payment_intent_id = _payment_intent_id and payment_status not in ('captured', 'refunded');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_payment_refunded(_payment_intent_id text, _amount_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.payments set status = 'refunded' where stripe_payment_intent_id = _payment_intent_id;
  update public.orders set payment_status = 'refunded', flagged = true,
         flag_reason = coalesce(flag_reason || '; ', '') || format('Refund of %s cents recorded from Stripe', _amount_cents)
   where stripe_payment_intent_id = _payment_intent_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_flag_dispute(_payment_intent_id text, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.orders set flagged = true,
         flag_reason = coalesce(flag_reason || '; ', '') || 'Dispute opened: ' || coalesce(_reason, 'unknown')
   where stripe_payment_intent_id = _payment_intent_id
      or id = (select order_id from public.payments where stripe_payment_intent_id = _payment_intent_id);
  return jsonb_build_object('ok', true);
end $$;

-- Work for the payments worker: captures after delivery, releases after cancellation.
create or replace function public.svc_payment_jobs(_limit integer default 50)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('order_id', id, 'payment_intent_id', stripe_payment_intent_id,
                                               'action', case when payment_status = 'capture_pending' then 'capture' else 'release' end,
                                               'amount_cents', total_cents)), '[]'::jsonb)
  from (select * from public.orders
        where payment_status in ('capture_pending', 'release_pending') and stripe_payment_intent_id is not null
        order by updated_at limit _limit) o
$$;

create or replace function public.svc_attach_tip_payment_intent(_tip_id uuid, _payment_intent_id text, _amount_cents integer)
returns void language plpgsql security definer set search_path = public as $$
declare t public.tips;
begin
  select * into t from public.tips where id = _tip_id for update;
  if not found or t.status = 'confirmed' then perform public.app_raise('Tip is not payable.', 'conflict'); end if;
  if t.amount_cents <> _amount_cents then perform public.app_raise('Tip amount mismatch.', 'amount_mismatch'); end if;
  update public.tips set stripe_payment_intent_id = _payment_intent_id where id = t.id;
  insert into public.payments (kind, order_id, customer_id, stripe_payment_intent_id, amount_cents, status)
  values ('tip', t.order_id, t.customer_id, _payment_intent_id, _amount_cents, 'processing')
  on conflict (stripe_payment_intent_id) do nothing;
end $$;

-- Confirmed tip → 100% of the tip amount is credited to the courier, exactly once.
create or replace function public.svc_tip_succeeded(_payment_intent_id text, _amount_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pay public.payments; t public.tips; o public.orders;
begin
  select * into pay from public.payments where stripe_payment_intent_id = _payment_intent_id and kind = 'tip' for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_payment_intent'); end if;
  update public.payments set status = 'captured' where id = pay.id;
  select * into t from public.tips where order_id = pay.order_id for update;
  select * into o from public.orders where id = pay.order_id;

  if t.status = 'confirmed' then
    if t.stripe_payment_intent_id is distinct from _payment_intent_id then
      update public.orders set flagged = true,
             flag_reason = coalesce(flag_reason || '; ', '') || 'Second tip payment received; review for refund'
       where id = o.id;
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  update public.tips set status = 'confirmed', confirmed_at = now(), amount_cents = _amount_cents,
                         stripe_payment_intent_id = _payment_intent_id
   where id = t.id;
  insert into public.driver_earnings (driver_id, order_id, kind, amount_cents)
  values (t.driver_id, t.order_id, 'tip', _amount_cents)   -- full amount; fees are never deducted from tips
  on conflict (order_id, kind) do nothing;
  perform public.notify_user(t.driver_id, 'tip', 'You got a tip!',
                             format('$%s tip on order #%s', to_char(_amount_cents / 100.0, 'FM999990.00'), o.order_number),
                             o.id, '/driver/earnings');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_tip_failed(_payment_intent_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.payments set status = 'failed' where stripe_payment_intent_id = _payment_intent_id and kind = 'tip';
  update public.tips set status = 'failed' where stripe_payment_intent_id = _payment_intent_id and status = 'pending';
  return jsonb_build_object('ok', true);
end $$;

-- Subscription state comes only from verified Stripe events. Older events never overwrite newer state.
create or replace function public.svc_upsert_subscription(
  _user_id uuid, _stripe_customer_id text, _stripe_subscription_id text, _status text, _price_id text,
  _unit_amount_cents integer, _current_period_end timestamptz, _cancel_at_period_end boolean,
  _canceled_at timestamptz, _event_created timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare existing public.subscriptions;
begin
  if _user_id is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  perform public.svc_link_stripe_customer(_user_id, _stripe_customer_id);
  select * into existing from public.subscriptions where user_id = _user_id for update;
  if found and existing.last_event_at > _event_created then
    return jsonb_build_object('ok', true, 'stale', true);
  end if;
  -- A user has one membership row. A different, older subscription that ends must not
  -- overwrite a newer active one.
  if found and existing.stripe_subscription_id <> _stripe_subscription_id
     and existing.status in ('active', 'trialing') and _status not in ('active', 'trialing') then
    return jsonb_build_object('ok', true, 'ignored', 'other_subscription_active');
  end if;
  insert into public.subscriptions (user_id, stripe_customer_id, stripe_subscription_id, status, price_id,
                                    unit_amount_cents, current_period_end, cancel_at_period_end, canceled_at, last_event_at)
  values (_user_id, _stripe_customer_id, _stripe_subscription_id, _status, _price_id, _unit_amount_cents,
          _current_period_end, coalesce(_cancel_at_period_end, false), _canceled_at, _event_created)
  on conflict (user_id) do update set
    stripe_customer_id = excluded.stripe_customer_id, stripe_subscription_id = excluded.stripe_subscription_id,
    status = excluded.status, price_id = excluded.price_id, unit_amount_cents = excluded.unit_amount_cents,
    current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
    canceled_at = excluded.canceled_at, last_event_at = excluded.last_event_at;
  return jsonb_build_object('ok', true, 'active', public.is_active_member(_user_id));
end $$;
