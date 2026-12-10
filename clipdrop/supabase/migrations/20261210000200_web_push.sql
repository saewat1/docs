-- =============================================================================
-- Web Push: phone/desktop notifications while the app is closed.
--
-- How it works
--   1. A signed-in user turns on alerts; the browser hands us a push subscription
--      (endpoint + encryption keys) which save_push_subscription() stores.
--   2. Every in-app notification (public.notify_user) for a user with a device is
--      marked push_state = 'pending' by a trigger — no change to existing code paths.
--   3. A server worker (push-worker edge function, or the local dev server) claims
--      pending rows with svc_push_jobs(), encrypts + sends them with the VAPID private
--      key (a server secret), and reports back with svc_push_result().
-- Payloads are encrypted end-to-end to the device; push services never see the text.
-- =============================================================================

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 2048),
  p256dh text not null check (length(p256dh) between 40 and 200),
  auth_secret text not null check (length(auth_secret) between 8 and 100),
  user_agent text check (length(user_agent) <= 300),
  failure_count integer not null default 0,
  last_success_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from anon, authenticated;
grant all on table public.push_subscriptions to service_role;
-- Clients never read or write this table directly (keys stay server-side); RPCs only.

alter table public.notifications
  add column push_state text check (push_state in ('pending', 'sending', 'sent', 'failed', 'skipped', 'expired')),
  add column push_attempts integer not null default 0,
  add column push_claimed_at timestamptz;
create index notifications_push_pending_idx on public.notifications(created_at)
  where push_state in ('pending', 'sending');

-- Queue a push for every new notification whose recipient has at least one device.
create or replace function public.queue_push_for_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.push_subscriptions where user_id = new.user_id) then
    new.push_state := 'pending';
  end if;
  return new;
end $$;

create trigger notifications_queue_push before insert on public.notifications
  for each row execute function public.queue_push_for_notification();

-- ---------- Client RPCs -------------------------------------------------------
create or replace function public.save_push_subscription(_endpoint text, _p256dh text, _auth text,
                                                         _user_agent text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  saved uuid;
begin
  if me is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  if _endpoint is null or _endpoint !~ '^https://' or length(_endpoint) > 2048 then
    raise exception 'This browser gave an invalid push address.' using errcode = 'P0001';
  end if;

  insert into public.push_subscriptions as ps (user_id, endpoint, p256dh, auth_secret, user_agent)
  values (me, _endpoint, _p256dh, _auth, left(_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = me, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        user_agent = excluded.user_agent, failure_count = 0, updated_at = now()
    -- A device can move to another account only if the caller also holds its keys,
    -- i.e. really is that browser (shared shop phone: one person signs out, another signs in).
    where ps.user_id = me or (ps.p256dh = excluded.p256dh and ps.auth_secret = excluded.auth_secret)
  returning id into saved;

  if saved is null then
    raise exception 'This device is already linked to another account.' using errcode = 'P0001';
  end if;

  -- Keep at most 10 devices per person (oldest go first).
  delete from public.push_subscriptions
  where user_id = me and id in (
    select id from public.push_subscriptions where user_id = me order by updated_at desc offset 10);

  return jsonb_build_object('ok', true,
    'devices', (select count(*) from public.push_subscriptions where user_id = me));
end $$;

create or replace function public.delete_push_subscription(_endpoint text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  delete from public.push_subscriptions where user_id = me and endpoint = _endpoint;
  return jsonb_build_object('ok', true,
    'devices', (select count(*) from public.push_subscriptions where user_id = me));
end $$;

-- ---------- Server worker RPCs (service_role only) -----------------------------
-- Claims up to _limit pending notifications. Rows stuck in 'sending' (a worker crashed)
-- are retried after 2 minutes. Anything older than 10 minutes is dropped: a late
-- "new offer" or "on the way" alert is worse than none.
create or replace function public.svc_push_jobs(_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  offer_ttl integer;
  result jsonb;
begin
  update public.notifications set push_state = 'expired'
  where push_state in ('pending', 'sending') and created_at < now() - interval '10 minutes';
  update public.notifications set push_state = 'skipped'
  where push_state = 'pending' and read_at is not null;   -- already seen in the app

  select offer_timeout_seconds into offer_ttl from public.platform_settings limit 1;

  with picked as (
    select n.id from public.notifications n
    where (n.push_state = 'pending'
           or (n.push_state = 'sending' and n.push_claimed_at < now() - interval '2 minutes'))
    order by n.created_at
    limit greatest(1, least(coalesce(_limit, 50), 200))
    for update skip locked
  ), claimed as (
    update public.notifications n
       set push_state = 'sending', push_claimed_at = now(), push_attempts = n.push_attempts + 1
      from picked where n.id = picked.id
    returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'notification_id', c.id,
      'kind', c.kind,
      'title', c.title,
      'body', c.body,
      'link', c.link,
      'order_id', c.order_id,
      'attempt', c.push_attempts,
      -- Offers expire quickly; push services drop the message after this many seconds.
      'ttl_seconds', case when c.kind = 'offer' then coalesce(offer_ttl, 60) else 3600 end,
      'subscriptions', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret))
        from public.push_subscriptions s where s.user_id = c.user_id), '[]'::jsonb)
    ) order by c.created_at), '[]'::jsonb)
  into result from claimed c;
  return result;
end $$;

-- _delivered: subscriptions the push service accepted.
-- _gone:      subscriptions the push service says no longer exist (HTTP 404/410) — removed.
-- _failed:    temporary errors; a device that keeps failing is removed after 10 tries.
-- _retry:     true to try this notification again (max 3 attempts in total).
create or replace function public.svc_push_result(_notification_id uuid, _delivered uuid[] default '{}',
                                                  _gone uuid[] default '{}', _failed uuid[] default '{}',
                                                  _retry boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n public.notifications;
begin
  delete from public.push_subscriptions where id = any(coalesce(_gone, '{}'));
  update public.push_subscriptions set failure_count = 0, last_success_at = now()
  where id = any(coalesce(_delivered, '{}'));
  update public.push_subscriptions set failure_count = failure_count + 1
  where id = any(coalesce(_failed, '{}'));
  delete from public.push_subscriptions where id = any(coalesce(_failed, '{}')) and failure_count >= 10;

  update public.notifications
     set push_state = case
           when coalesce(array_length(_delivered, 1), 0) > 0 then 'sent'
           when _retry and push_attempts < 3 then 'pending'
           else 'failed' end
   where id = _notification_id and push_state = 'sending'
  returning * into n;
  return jsonb_build_object('ok', n.id is not null, 'push_state', n.push_state);
end $$;

-- ---------- Grants -----------------------------------------------------------
revoke all on function public.queue_push_for_notification() from public, anon, authenticated;
revoke all on function public.svc_push_jobs(integer), public.svc_push_result(uuid, uuid[], uuid[], uuid[], boolean)
  from public, anon, authenticated;
grant execute on function public.svc_push_jobs(integer), public.svc_push_result(uuid, uuid[], uuid[], uuid[], boolean)
  to service_role;
-- New functions are executable by PUBLIC (and so anon) by default: revoke, then grant signed-in users only.
revoke all on function public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text)
  from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text)
  to authenticated;
