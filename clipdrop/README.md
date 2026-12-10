# ClipDrop

**Supplies delivered fast to your chair.** On-demand barber supply delivery. Barbers order from nearby supply stores, couriers pick up and deliver, and admins run the marketplace.

- **Frontend:** React 19, TypeScript, Vite, Tailwind v4, shadcn-style UI (Radix), React Router, TanStack Query, Leaflet.
- **Backend:** Supabase: Postgres with RLS, Auth, Realtime, Storage and Edge Functions (Deno). Stripe handles payments and the membership subscription.
- **Where the rules live:** all business rules run in Postgres `SECURITY DEFINER` functions. The browser cannot write to tables directly. It can only call functions that check who you are, what role you hold and whether the action is allowed.

---

## Status (honest)

| Area | State |
|---|---|
| Database schema, RLS, business rules (pricing, dispatch, lifecycle, chat windows, tips, earnings, payout ledger, push queue, Connect state) | ✅ Implemented. **123 tests pass** (DB tests against real Postgres 16, plus unit tests). |
| Barber / courier / admin web app | ✅ Implemented. Typechecks, builds, and passes the **end-to-end browser flow** (barber → courier → barber → admin) on the local stack with **0 console errors**. |
| Stripe webhook logic (`processStripeEvent`) | ✅ Tested through the local simulator and unit tests (idempotency, $4.99 price guard). |
| Edge Functions on real Supabase + real Stripe test mode | ⚠️ **Written but not yet run.** Not yet deployed to a real project. Follow **[DEPLOY.md](DEPLOY.md)**, then run its verification checklist. |
| Courier payouts | ✅ Ledger + **Stripe Connect Express**: couriers onboard on Stripe's hosted page; admins send each ledger payout as exactly one transfer. Tested with a simulated Stripe locally; ⚠️ not yet run against real Stripe test mode. Manual "mark paid" still works for couriers without Stripe. |
| Push notifications | ✅ In-app + **Web Push** (alerts while the app is closed) via a service worker and VAPID. Queue, retry, expiry and dead-device cleanup are tested; encryption verified with a real RFC 8291 round trip. ⚠️ Not yet tested on a physical phone. iPhone requires *Add to Home Screen* (iOS 16.4+). |
| Map tiles / geocoding | MapTiler or Mapbox presets (`VITE_MAPTILER_KEY` / `VITE_MAPBOX_TOKEN`); OSM community tiles are a **development-only** default. Address search with `MAPTILER_KEY` or `MAPBOX_TOKEN` (parsers unit-tested against documented response shapes; ⚠️ not yet called live). Without a key, barbers drop a pin. |
| ETAs | Straight-line heuristic, always labelled as an **estimate** in the UI. |

---

## Quick start: local demo (no Docker, no Stripe account)

The **lite local stack** runs Postgres 16 and a small Node API (`dev/server.ts`). That API speaks the Supabase Auth and RPC endpoints the app uses, simulates Stripe, and runs the dispatch and payment workers every 5 s.

```bash
cd clipdrop
npm install
npm run local:db            # creates .local/pgdata, builds DB "clipdrop" (migrations + seed), writes .env.development.local
npm run local:demo-users    # creates the 3 demo accounts with RANDOM passwords → .local/demo-credentials.json
npm run local               # API on :54321 + app on http://127.0.0.1:5173
```

Postgres binaries are found automatically (or set `LOCAL_PG_BIN`). If you run as root, the cluster runs as the `postgres` OS user.

### Demo accounts (development only)

| Email | Role |
|---|---|
| `barber_demo@example.com` | Barber, with a saved shop address in Atlanta |
| `driver_demo@example.com` | Courier, onboarded and near the demo stores |
| `admin_demo@example.com` | Admin |

- **Passwords:** random on each run, printed once and saved to `.local/demo-credentials.json` (gitignored, mode 600). Set `DEMO_PASSWORD=…` if you want a fixed local password.
- **Hosted projects:** the script refuses to touch a hosted project unless you pass `--hosted --i-understand-this-is-not-production`. **Never create these accounts in production.**

### Try the full flow
1. **Courier:** log in as the courier in one browser profile and flip **Online**. Allow location.
2. **Barber:** log in as the barber in another profile. Go to **Shop**, then **Use nearest open store**. Add items, then **Checkout**, pick **Rush**, and **Place order**. Pay with the **demo card** (or *Simulate a declined card*).
3. **Courier:** the offer appears with a countdown. **Accept**, then step through *At store*, *Picked up*, *Start delivery*, *Delivered*. Chat works in both directions.
4. **Barber:** tip $2, $5, $10, $15 or a custom amount. **Courier:** check **Earnings**. **Admin:** check **Payouts**, then *Create payout*, then *Mark paid*.

Membership is simulated locally: **Membership → Join** completes a fake Stripe Checkout and fires the same webhook code path as production.

---

## Tests

```bash
npm run test        # DB + unit tests (vitest). Each DB test gets a fresh database cloned from a template.
npm run test:e2e    # Playwright browser flow on an isolated stack (DB "clipdrop_e2e", ports 54331/5174)
npm run typecheck && npm run build
```

What's covered:
- **Pricing:** membership fixed at $4.99; members get the delivery fee waived, but the rush fee still applies; tax rounding; stock reservation; integer cents throughout.
- **Dispatch:**
  - All four priority tiers, in order: member rush, member standard, non-member rush, non-member standard.
  - FIFO within a tier.
  - Eligibility: online, a fresh location, within the radius, not busy.
  - Offers ranked by distance and sent in batches.
  - Expiry, radius expansion, give-up.
  - **Concurrent accept on raw parallel connections:** exactly one courier wins.
- **Lifecycle and chat:**
  - Every valid and invalid transition. Only the assigned courier can advance an order. Admin actions are audited.
  - Chat windows: members can message from order creation. Non-members can message from acceptance until delivery, then read-only. Dedupe of repeated sends.
- **Money and Stripe:**
  - Tips go 100% to the courier and are recorded once.
  - Duplicate and out-of-order Stripe webhooks are handled.
- **Security:** cross-user data access is denied; anonymous access is denied; customers cannot set subscription or benefit flags; admin cannot be self-granted.
- **E2E:** the full barber → courier → barber → admin flow; mobile (iPhone 13 / Pixel 7), desktop and 320 px layouts with no horizontal overflow; zero console errors. Screenshots go to `tests/e2e/screenshots/`.

---

## Environment variables

**Frontend.** These are public values; anything prefixed `VITE_` ships to the browser. See `.env.example`.

| Var | Purpose |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Supabase project URL and anon key |
| `VITE_STRIPE_PUBLISHABLE_KEY` | `pk_test_…`. When empty, the app runs payments in **demo mode** and shows a banner. |
| `VITE_MAPTILER_KEY` or `VITE_MAPBOX_TOKEN` | Map tiles from MapTiler / Mapbox (public browser keys — restrict them to your domain) |
| `VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION` | Any other XYZ tile provider (`none` disables tiles) |
| `VITE_VAPID_PUBLIC_KEY` | Public half of the Web Push key pair (phone alerts) |
| `VITE_REALTIME` | `on` (Supabase Realtime plus slow polling) or `off` (polling only) |

**Server secrets.** Set these with `supabase secrets set`. **Never** give them a `VITE_` prefix or commit them.

| Secret | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` while testing |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` from the webhook endpoint |
| `STRIPE_MEMBERSHIP_PRICE_ID` | A **$4.99 USD monthly** recurring Price. Checkout refuses any other price. |
| `APP_URL` | Used for Checkout/Portal return URLs |
| `APP_ORIGINS` | Comma-separated CORS allow-list |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | `whsec_…` of the second webhook endpoint ("Events on Connected accounts") |
| `CRON_SECRET` | Shared secret for `payments-worker` / `dispatch-worker` / `push-worker`, sent as the `x-cron-secret` header |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push signing keys (`npx web-push generate-vapid-keys`); subject like `mailto:support@yourdomain` |
| `MAPTILER_KEY` or `MAPBOX_TOKEN` (opt.), `GEOCODER`, `GEOCODE_COUNTRY` (opt., default `us`) | Address search |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected into Edge Functions by Supabase. The service-role key is only ever used server-side.

---

## Deploy (Supabase + Stripe test mode)

> **Step-by-step, plain-language guide: [DEPLOY.md](DEPLOY.md).** The summary below is the short version.

```bash
supabase link --project-ref <ref>
supabase db push                       # applies supabase/migrations/*
psql "$DATABASE_URL" -f supabase/seed.sql   # optional demo catalog/stores (fictional brands)
supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... \
  STRIPE_MEMBERSHIP_PRICE_ID=price_... APP_URL=https://app.example.com \
  APP_ORIGINS=https://app.example.com CRON_SECRET=$(openssl rand -hex 32)
supabase functions deploy create-order-payment create-tip-payment create-membership-checkout \
  billing-portal stripe-webhook payments-worker dispatch-worker push-worker geocode \
  connect-onboarding send-payout
```

`supabase/config.toml` disables gateway JWT checks for `stripe-webhook` and the two workers. The webhook verifies Stripe's signature instead, and the workers check `x-cron-secret`. Every other function verifies the user's JWT itself.

Then host the frontend (`npm run build` → `dist/`) on any static host with SPA fallback to `index.html`.

### Stripe
1. **Product and price:** create a Product "ClipDrop Member" with a **recurring monthly Price of $4.99 USD**, and put its id in `STRIPE_MEMBERSHIP_PRICE_ID`.
2. **Webhook endpoint:** `https://<ref>.functions.supabase.co/stripe-webhook`, subscribed to these events:
   - `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`
   - `charge.refunded`, `charge.dispute.created`
   - `checkout.session.completed`
   - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
3. **Connect (courier payouts):** enable Connect (Express), then add a second endpoint at the same URL for **Events on Connected accounts** with `account.updated`, plus `transfer.reversed` on the main endpoint. Put the second endpoint's secret in `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. **Customer portal:** enable it (Settings → Billing → Customer portal) so members can cancel or update their card.

**How money moves:**
- **Orders:** a **manual-capture** PaymentIntent holds the card. Dispatch starts only after Stripe confirms the hold (`amount_capturable_updated`). After delivery, `payments-worker` captures the charge; after a cancellation, it releases the hold.
- **Tips:** charged as a separate PaymentIntent. They're credited 100% to the courier once `payment_intent.succeeded` arrives.
- **Idempotency:** every event id is recorded in `stripe_events`, and every handler is idempotent, so retries and duplicates are safe.

### Scheduled jobs
- **Dispatch:** the migration schedules `select public.dispatch_tick()` every **10 s** with `pg_cron` when the extension is available (enable it under Database → Extensions *before* `db push`, or rerun the last migration's block). Without pg_cron, call `dispatch-worker` from any scheduler.
- **Payments:** call `payments-worker` every minute, for example with pg_cron + pg_net:
  ```sql
  select cron.schedule('clipdrop-payments', '* * * * *', $$
    select net.http_post(url := 'https://<ref>.functions.supabase.co/payments-worker',
                         headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>'))$$);
  ```
  (Store the secret in Vault rather than inline if you prefer.)
- **Phone alerts:** call `push-worker` every **10 s** the same way (`'10 seconds'` schedule). Offers expire quickly, so a slower schedule means late offer alerts.

### Admins
Nobody can self-register as admin; sign-up grants only barber or courier. To grant admin, use SQL with the service role:
```sql
insert into public.user_roles (user_id, role) select id, 'admin' from auth.users where email = 'you@yourco.com';
```

### Verify on Stripe test mode (checklist, not yet done)
- [ ] Order with card `4242 4242 4242 4242`: dispatch starts, courier delivers, the charge is **captured**.
- [ ] Card `4000 0000 0000 0002`: payment fails and the order shows the failure. Cancel while searching releases the hold.
- [ ] Membership checkout, then the badge appears, the fee is waived and the order gets priority. Cancel in the portal and benefits end at period end.
- [ ] `stripe trigger` / resend the same event: it's processed once.
- [ ] Tip $5: courier earnings +$5.00.

---

## Architecture notes

- **Order lifecycle:** `pending → searching → accepted → at_store → picked_up → en_route → delivered`, or `cancelled`. Transitions are validated in `apply_status()`. Only the assigned courier can call `update_order_status`. Admin overrides (`admin_advance_order` / `admin_reassign_order` / `admin_cancel_order`) require a reason and are written to `audit_log`.
- **Dispatch:** `dispatch_tick()` works through searching orders in priority order (`priority_tier, created_at`), using `FOR UPDATE SKIP LOCKED`.
  - It offers each order to the nearest *N* eligible couriers within the current radius, then widens the radius each round up to the maximum. When nobody accepts in time, it cancels the order and releases the hold.
  - `accept_offer()` serializes on per-courier and per-order locks, and a unique partial index guarantees one active delivery per courier.
- **Membership:** status comes only from Stripe webhooks. `is_active_member()` requires `active`/`trialing` **and** an unexpired period. The member flag is snapshotted on the order at creation.
- **Chat:** one thread per order. The `chat_access()` matrix is enforced in SQL. `client_id` dedupes retried sends.
- **Location privacy:**
  - Couriers share location only while online, at most every ~15 s while moving and at least every ~20 s.
  - Customers see their courier's location only during their own active order.
  - Offers show couriers the drop-off area, not the street address, until they accept.
- **Settings:** fees, tax and courier pay live in `platform_settings`. The seeded values are **demo defaults** and are flagged in the admin UI until changed.

## Project layout
```
src/            app (pages/barber, pages/driver, pages/admin, components, lib)
supabase/       migrations, seed.sql, functions (Deno edge functions + shared Stripe handler)
dev/            local lite stack (Postgres bootstrap, API server, demo users)
tests/          db (vitest + Postgres), unit, e2e (Playwright)
public/         self-hosted product/store illustrations, icons, manifest
```
