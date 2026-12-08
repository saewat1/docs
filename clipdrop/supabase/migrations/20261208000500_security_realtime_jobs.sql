-- =============================================================================
-- Row-level security, explicit grants, realtime publication, scheduled jobs.
--
-- Supabase grants ALL on new tables/functions to anon + authenticated by default.
-- This migration revokes everything and re-grants only what each role needs.
-- Writes from clients happen exclusively through SECURITY DEFINER RPCs.
-- =============================================================================

-- ---------- Tables: RLS on everything ---------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'user_roles', 'platform_settings', 'audit_log', 'stores', 'store_hours', 'products',
    'store_products', 'addresses', 'driver_profiles', 'driver_locations', 'orders', 'order_items',
    'order_status_events', 'order_offers', 'chat_messages', 'chat_reads', 'notifications',
    'stripe_customers', 'payments', 'tips', 'subscriptions', 'stripe_events', 'payouts', 'driver_earnings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- Read-only table access for signed-in users (realtime + defense in depth).
grant select on public.profiles, public.user_roles, public.platform_settings, public.stores, public.store_hours,
                public.products, public.store_products, public.addresses, public.driver_profiles,
                public.driver_locations, public.orders, public.order_items, public.order_status_events,
                public.order_offers, public.chat_messages, public.chat_reads, public.notifications,
                public.payments, public.tips, public.subscriptions, public.payouts, public.driver_earnings,
                public.audit_log, public.stripe_customers
  to authenticated;
-- stripe_events: no client access at all.

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy settings_select on public.platform_settings for select to authenticated using (true);
create policy audit_select on public.audit_log for select to authenticated using (public.is_admin());
create policy stores_select on public.stores for select to authenticated using (is_active or public.is_admin());
create policy store_hours_select on public.store_hours for select to authenticated using (true);
create policy products_select on public.products for select to authenticated using (is_active or public.is_admin());
create policy store_products_select on public.store_products for select to authenticated using (true);
create policy addresses_select on public.addresses for select to authenticated using (user_id = auth.uid());
create policy driver_profiles_select on public.driver_profiles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy driver_locations_select on public.driver_locations for select to authenticated
  using (public.can_view_driver_location(driver_id));
create policy orders_select on public.orders for select to authenticated
  using (customer_id = auth.uid() or driver_id = auth.uid() or public.is_admin());
create policy order_items_select on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy order_events_select on public.order_status_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy order_offers_select on public.order_offers for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());
create policy chat_messages_select on public.chat_messages for select to authenticated
  using (public.chat_can_read(order_id));
create policy chat_reads_select on public.chat_reads for select to authenticated using (user_id = auth.uid());
create policy notifications_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy stripe_customers_select on public.stripe_customers for select to authenticated using (public.is_admin());
create policy payments_select on public.payments for select to authenticated
  using (customer_id = auth.uid() or public.is_admin());
create policy tips_select on public.tips for select to authenticated
  using (customer_id = auth.uid() or driver_id = auth.uid() or public.is_admin());
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy payouts_select on public.payouts for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());
create policy driver_earnings_select on public.driver_earnings for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());

-- ---------- Functions: revoke all, grant explicitly --------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

-- Helpers referenced by RLS policies must be executable by the querying role.
grant execute on function public.has_role(uuid, public.app_role), public.is_admin(),
                          public.chat_can_read(uuid), public.can_view_driver_location(uuid)
  to authenticated;

-- Client RPC surface (each function re-checks auth.uid() and roles internally).
grant execute on function
  public.get_me(), public.update_profile(text, text), public.get_public_settings(),
  public.list_addresses(), public.upsert_address(jsonb), public.set_default_address(uuid), public.delete_address(uuid),
  public.list_stores(double precision, double precision), public.nearest_open_store(double precision, double precision),
  public.get_catalog(uuid, text, text, text), public.get_product(uuid, uuid),
  public.quote_order(uuid, jsonb, public.delivery_speed),
  public.create_order(uuid, uuid, public.delivery_speed, jsonb, text, text),
  public.get_order_for_payment(uuid), public.cancel_order(uuid, text),
  public.my_orders(integer), public.get_order(uuid), public.reorder_items(uuid),
  public.list_notifications(integer), public.mark_notifications_read(uuid[]),
  public.chat_send_message(uuid, text, uuid), public.chat_list(uuid, timestamptz), public.chat_mark_read(uuid),
  public.prepare_tip(uuid, integer),
  public.driver_onboard(jsonb), public.driver_set_online(boolean),
  public.driver_update_location(double precision, double precision, double precision, double precision),
  public.driver_offers(), public.accept_offer(uuid), public.decline_offer(uuid),
  public.update_order_status(uuid, public.order_status, text),
  public.driver_active_delivery(), public.driver_history(integer), public.driver_earnings_summary(), public.driver_payouts(),
  public.admin_overview(integer), public.admin_get_settings(), public.admin_update_settings(jsonb),
  public.admin_list_stores(), public.admin_upsert_store(jsonb), public.admin_set_store_hours(uuid, jsonb),
  public.admin_list_products(uuid), public.admin_upsert_product(jsonb),
  public.admin_set_inventory(uuid, uuid, integer, integer, boolean),
  public.admin_list_users(text, text), public.admin_set_role(uuid, public.app_role, boolean),
  public.admin_list_orders(text, boolean, integer), public.admin_cancel_order(uuid, text),
  public.admin_advance_order(uuid, text), public.admin_reassign_order(uuid, text),
  public.admin_flag_order(uuid, boolean, text), public.admin_list_subscriptions(),
  public.admin_payout_ledger(), public.admin_create_payout(uuid, text), public.admin_mark_payout_paid(uuid, text),
  public.admin_void_payout(uuid, text), public.admin_audit_log(integer)
  to authenticated;

-- Future functions in this schema are NOT executable by clients unless granted.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------- Realtime ---------------------------------------------------------
-- Supabase Realtime applies the SELECT policies above to postgres_changes, so
-- chat, locations and orders are only streamed to authorized participants.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders, public.chat_messages, public.driver_locations,
                                              public.notifications, public.order_offers;
  end if;
end $$;

-- ---------- Scheduled dispatch (server-side) ---------------------------------
-- Uses pg_cron when available (Supabase: enable "pg_cron" in Database → Extensions).
-- Sub-minute schedules require pg_cron >= 1.5 (current Supabase projects).
-- Without pg_cron, call the `dispatch-worker` edge function from any scheduler.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('clipdrop-dispatch-tick', '10 seconds', 'select public.dispatch_tick()');
  else
    raise notice 'pg_cron is not available: schedule public.dispatch_tick() via the dispatch-worker function.';
  end if;
exception when others then
  raise notice 'Could not schedule dispatch with pg_cron (%). Use the dispatch-worker function instead.', sqlerrm;
end $$;

-- ---------- Storage for product photos (hosted Supabase only) ----------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('product-images', 'product-images', true)
    on conflict (id) do nothing;
    execute $p$create policy "clipdrop admins manage product images" on storage.objects for all to authenticated
      using (bucket_id = 'product-images' and public.is_admin())
      with check (bucket_id = 'product-images' and public.is_admin())$p$;
  end if;
exception when duplicate_object then null;
end $$;
