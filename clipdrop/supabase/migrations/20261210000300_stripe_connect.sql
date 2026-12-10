-- =============================================================================
-- Stripe Connect (Express) courier payouts.
--
--   * A courier links a Stripe Express account from Payouts → "Set up payouts".
--     Stripe hosts identity + bank collection; ClipDrop never sees bank details.
--   * Stripe's `account.updated` webhook (or a refresh on return) records whether
--     the account can receive payouts. payout_method is DERIVED from that state —
--     couriers can no longer pick it themselves.
--   * The payout ledger stays the source of truth: an admin bundles earnings into a
--     payout (unchanged), then "Send via Stripe" makes exactly one transfer for it
--     (idempotent: the transfer group is the payout id, plus an idempotency key).
-- =============================================================================

alter table public.driver_profiles
  add column stripe_payouts_enabled boolean not null default false,
  add column stripe_details_submitted boolean not null default false,
  add column stripe_requirements_due integer not null default 0,
  add column stripe_disabled_reason text,
  add column stripe_account_updated_at timestamptz;

-- Payout method follows the Stripe account state; whatever a client sends is ignored.
create or replace function public.derive_payout_method()
returns trigger language plpgsql set search_path = public as $$
begin
  new.payout_method := case when new.stripe_account_id is not null and new.stripe_payouts_enabled
                            then 'stripe_connect' else 'manual' end::public.payout_method;
  return new;
end $$;
create trigger driver_profiles_payout_method before insert or update on public.driver_profiles
  for each row execute function public.derive_payout_method();
update public.driver_profiles set payout_method = 'manual' where payout_method = 'stripe_connect';

alter table public.payouts
  add column stripe_transfer_id text unique,
  add column transfer_state text check (transfer_state in ('sending', 'sent', 'failed', 'reversed')),
  add column transfer_error text,
  add column transfer_started_at timestamptz;

-- ---------- Courier ----------------------------------------------------------
create or replace function public.driver_connect_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.driver_profiles;
begin
  perform public.require_role('driver');
  select * into d from public.driver_profiles where user_id = auth.uid();
  if not found then perform public.app_raise('Finish courier onboarding first.', 'not_found'); end if;
  return jsonb_build_object(
    'has_account', d.stripe_account_id is not null,
    'payouts_enabled', d.stripe_payouts_enabled,
    'details_submitted', d.stripe_details_submitted,
    'requirements_due', d.stripe_requirements_due,
    'disabled_reason', d.stripe_disabled_reason,
    'updated_at', d.stripe_account_updated_at);
end $$;

-- ---------- Server (edge functions / webhook) ---------------------------------
create or replace function public.svc_connect_account(_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.driver_profiles;
begin
  select * into d from public.driver_profiles where user_id = _user_id and onboarding_complete;
  if not found or not public.has_role(_user_id, 'driver') then
    perform public.app_raise('Finish courier onboarding first.', 'not_found');
  end if;
  return jsonb_build_object('account_id', d.stripe_account_id, 'full_name', d.full_name,
    'email', (select email from public.profiles where id = _user_id), 'payouts_enabled', d.stripe_payouts_enabled);
end $$;

create or replace function public.svc_link_connect_account(_user_id uuid, _account_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if _account_id !~ '^acct_[A-Za-z0-9_]+$' then perform public.app_raise('Invalid Stripe account id.', 'invalid'); end if;
  update public.driver_profiles set stripe_account_id = _account_id
   where user_id = _user_id and (stripe_account_id is null or stripe_account_id = _account_id);
  if not found then perform public.app_raise('This courier already has a different Stripe account.', 'conflict'); end if;
  perform public.audit('connect.link', 'driver_profiles', _user_id::text, jsonb_build_object('account_id', _account_id));
  return jsonb_build_object('ok', true);
end $$;

-- From `account.updated` webhooks and on-return refreshes. Older snapshots never overwrite newer ones.
create or replace function public.svc_connect_account_updated(_account_id text, _payouts_enabled boolean,
    _details_submitted boolean, _requirements_due integer, _disabled_reason text, _as_of timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.driver_profiles; was_enabled boolean;
begin
  select * into d from public.driver_profiles where stripe_account_id = _account_id for update;
  if not found then return jsonb_build_object('found', false); end if;
  if d.stripe_account_updated_at is not null and d.stripe_account_updated_at > _as_of then
    return jsonb_build_object('found', true, 'stale', true);
  end if;
  was_enabled := d.stripe_payouts_enabled;
  update public.driver_profiles
     set stripe_payouts_enabled = coalesce(_payouts_enabled, false),
         stripe_details_submitted = coalesce(_details_submitted, false),
         stripe_requirements_due = greatest(coalesce(_requirements_due, 0), 0),
         stripe_disabled_reason = left(_disabled_reason, 200),
         stripe_account_updated_at = _as_of
   where user_id = d.user_id;
  if coalesce(_payouts_enabled, false) and not was_enabled then
    perform public.notify_user(d.user_id, 'payout', 'Stripe payouts ready',
      'Your bank account is connected. Future payouts go straight to it.', null, '/driver/payouts');
  end if;
  return jsonb_build_object('found', true, 'payouts_enabled', coalesce(_payouts_enabled, false));
end $$;

-- ---------- Admin: send a ledger payout through Stripe -------------------------
-- Step 1 (as the admin): lock the payout for sending. Returns what to transfer and where.
create or replace function public.admin_begin_stripe_transfer(_payout_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); p public.payouts; d public.driver_profiles;
begin
  select * into p from public.payouts where id = _payout_id for update;
  if not found then perform public.app_raise('Payout not found.', 'not_found'); end if;
  if p.status <> 'pending' then perform public.app_raise('Only pending payouts can be sent.', 'invalid_state'); end if;
  if p.transfer_state = 'sending' and p.transfer_started_at > now() - interval '5 minutes' then
    perform public.app_raise('This payout is already being sent.', 'in_progress');
  end if;
  select * into d from public.driver_profiles where user_id = p.driver_id;
  if d.stripe_account_id is null or not d.stripe_payouts_enabled then
    perform public.app_raise('This courier hasn''t finished Stripe payout setup.', 'not_ready');
  end if;
  update public.payouts set transfer_state = 'sending', transfer_started_at = now(), transfer_error = null,
                            method = 'stripe_connect'
   where id = p.id;
  perform public.audit('payout.stripe_send', 'payouts', p.id::text,
    jsonb_build_object('amount_cents', p.amount_cents, 'destination', d.stripe_account_id));
  return jsonb_build_object('payout_id', p.id, 'driver_id', p.driver_id, 'amount_cents', p.amount_cents,
                            'destination', d.stripe_account_id, 'admin_id', uid);
end $$;

-- Step 2 (server, after Stripe accepted the transfer).
create or replace function public.svc_transfer_succeeded(_payout_id uuid, _transfer_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.payouts;
begin
  update public.payouts
     set status = 'paid', paid_at = now(), reference = _transfer_id, stripe_transfer_id = _transfer_id,
         transfer_state = 'sent', transfer_error = null
   where id = _payout_id and status = 'pending'
  returning * into p;
  if not found then
    select * into p from public.payouts where id = _payout_id;
    return jsonb_build_object('ok', p.stripe_transfer_id = _transfer_id, 'duplicate', true);
  end if;
  perform public.notify_user(p.driver_id, 'payout', 'Payout sent',
    format('$%s is on its way to your bank via Stripe.', to_char(p.amount_cents / 100.0, 'FM999990.00')), null, '/driver/payouts');
  perform public.audit('payout.paid', 'payouts', p.id::text, jsonb_build_object('stripe_transfer_id', _transfer_id));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_transfer_failed(_payout_id uuid, _error text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.payouts set transfer_state = 'failed', transfer_error = left(coalesce(_error, 'Transfer failed'), 300)
   where id = _payout_id and status = 'pending' and transfer_state = 'sending';
  return jsonb_build_object('ok', found);
end $$;

-- `transfer.reversed` (e.g. reversed from the Stripe dashboard): flag it for an admin.
create or replace function public.svc_transfer_reversed(_transfer_id text, _amount_reversed_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.payouts;
begin
  update public.payouts set transfer_state = 'reversed',
         note = coalesce(note || ' · ', '') || format('Stripe reversed $%s', to_char(_amount_reversed_cents / 100.0, 'FM999990.00'))
   where stripe_transfer_id = _transfer_id and transfer_state is distinct from 'reversed'
  returning * into p;
  if found then
    perform public.audit('payout.reversed', 'payouts', p.id::text,
      jsonb_build_object('stripe_transfer_id', _transfer_id, 'amount_reversed_cents', _amount_reversed_cents));
  end if;
  return jsonb_build_object('found', found);
end $$;

-- ---------- Existing admin payout actions: respect Stripe sends -----------------
create or replace function public.admin_mark_payout_paid(_payout_id uuid, _reference text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_role('admin'); p public.payouts;
begin
  if char_length(trim(coalesce(_reference, ''))) < 2 then
    perform public.app_raise('Add the transfer reference (e.g. bank or Stripe transfer id).', 'reference_required');
  end if;
  if exists (select 1 from public.payouts where id = _payout_id and transfer_state = 'sending') then
    perform public.app_raise('A Stripe transfer for this payout is in progress. Wait for it to finish.', 'in_progress');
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
  if exists (select 1 from public.payouts where id = _payout_id and transfer_state = 'sending') then
    perform public.app_raise('A Stripe transfer for this payout is in progress, so it can''t be voided.', 'in_progress');
  end if;
  update public.payouts set status = 'void', note = coalesce(note || ' · ', '') || 'Voided: ' || coalesce(_reason, '')
   where id = _payout_id and status = 'pending' returning * into p;
  if not found then perform public.app_raise('Only pending payouts can be voided.', 'not_found'); end if;
  update public.driver_earnings set payout_id = null where payout_id = p.id;
  perform public.audit('payout.void', 'payouts', p.id::text, jsonb_build_object('reason', _reason));
  return to_jsonb(p);
end $$;

create or replace function public.admin_payout_ledger()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_role('admin');
  return jsonb_build_object(
    'drivers', coalesce((select jsonb_agg(jsonb_build_object(
        'driver_id', d.user_id, 'full_name', d.full_name, 'payout_method', d.payout_method, 'payout_email', d.payout_email,
        'stripe_status', case when d.stripe_account_id is null then 'none'
                              when d.stripe_payouts_enabled then 'ready' else 'pending' end,
        'unpaid_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id and e.payout_id is null),
        'unpaid_tips_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id and e.payout_id is null and e.kind = 'tip'),
        'lifetime_cents', (select coalesce(sum(amount_cents), 0) from public.driver_earnings e where e.driver_id = d.user_id),
        'last_paid_at', (select max(paid_at) from public.payouts p where p.driver_id = d.user_id and p.status = 'paid'))
        order by d.full_name) from public.driver_profiles d), '[]'::jsonb),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'driver_id', p.driver_id,
        'driver_name', d.full_name,
        'stripe_ready', coalesce(d.stripe_account_id is not null and d.stripe_payouts_enabled, false),
        'amount_cents', p.amount_cents, 'status', p.status, 'method', p.method, 'reference', p.reference,
        'transfer_state', p.transfer_state, 'transfer_error', p.transfer_error,
        'note', p.note, 'created_at', p.created_at, 'paid_at', p.paid_at) order by p.created_at desc)
        from (select * from public.payouts order by created_at desc limit 200) p
        left join public.driver_profiles d on d.user_id = p.driver_id), '[]'::jsonb));
end $$;

-- ---------- Grants -----------------------------------------------------------
revoke all on function public.derive_payout_method(), public.driver_connect_status(), public.admin_begin_stripe_transfer(uuid),
  public.svc_connect_account(uuid), public.svc_link_connect_account(uuid, text),
  public.svc_connect_account_updated(text, boolean, boolean, integer, text, timestamptz),
  public.svc_transfer_succeeded(uuid, text), public.svc_transfer_failed(uuid, text), public.svc_transfer_reversed(text, integer)
  from public, anon, authenticated;
grant execute on function public.driver_connect_status(), public.admin_begin_stripe_transfer(uuid) to authenticated;
grant execute on function public.svc_connect_account(uuid), public.svc_link_connect_account(uuid, text),
  public.svc_connect_account_updated(text, boolean, boolean, integer, text, timestamptz),
  public.svc_transfer_succeeded(uuid, text), public.svc_transfer_failed(uuid, text), public.svc_transfer_reversed(text, integer)
  to service_role;
