# Deploying ClipDrop — step by step

This guide takes ClipDrop from "runs on my laptop" to a real website you can open on your phone, with **Stripe in test mode**, so no real money moves. Plan on about 1–2 hours the first time. Every step says *where* to click and *why*.

> **Golden rule for keys.** A key that starts with `pk_`, `VITE_…` or "anon/publishable" is **public** and may go in the website. A key that starts with `sk_`, `whsec_`, `sbp_`, "service_role", or a VAPID **private** key is **secret**. Secrets go only into Supabase's secret store (step 5). Never put them in the website, in GitHub or in a chat message.

---

## 0. What you need

| Account | Cost to start | Used for |
|---|---|---|
| [Supabase](https://supabase.com) | Free tier | Database, logins, server functions |
| [Stripe](https://stripe.com) | Free; fees per real charge only | Card payments, membership, courier payouts |
| A static host: [Vercel](https://vercel.com), [Netlify](https://netlify.com) or [Cloudflare Pages](https://pages.cloudflare.com) | Free tier | Serves the website |
| [MapTiler](https://www.maptiler.com) *(or Mapbox)* | Free tier | Map pictures and address search |

On your computer: [Node.js 20+](https://nodejs.org) and the [Supabase CLI](https://supabase.com/docs/guides/cli). Run all commands below from the `clipdrop/` folder.

---

## 1. Create the Supabase project

1. In Supabase, click **New project**. Pick the region closest to your customers (e.g. *East US* for Atlanta) and save the database password in a password manager.
2. Go to **Database → Extensions** and enable **pg_cron** and **pg_net**. *Why:* they run the background jobs (dispatch, capturing payments, phone alerts) on a timer.
3. Note three values from **Project Settings → API**: the **Project URL**, the **anon (public) key**, and the **project ref** (the `xxxx` in `xxxx.supabase.co`).

## 2. Load the database

```bash
supabase login                         # opens your browser once
supabase link --project-ref <your-ref>
supabase db push                       # creates every table, rule and security policy
```

Optional demo catalog with fictional brands: run `supabase/seed.sql` in **SQL Editor**. Skip it if you'll enter your real partner stores in Admin.

*Check:* in **Table Editor**, `platform_settings` shows delivery fee **499**, Rush fee **699**, courier base **700** and Rush bonus **300**.

## 3. Set up Stripe (TEST mode)

Make sure the **Test mode** toggle (top right in Stripe) is ON for every step here.

1. **Membership price:** go to **Product catalog → Add product**. Name it "ClipDrop Priority Member", choose **Recurring, Monthly, $4.99 USD**, and copy the **price id** (`price_…`). The app refuses any other price on purpose.
2. **Keys:** go to **Developers → API keys** and copy the **Publishable key** (`pk_test_…`, public) and the **Secret key** (`sk_test_…`, secret).
3. **Webhook #1 (your account):** go to **Developers → Webhooks → Add endpoint**.
   - **URL:** `https://<your-ref>.supabase.co/functions/v1/stripe-webhook`
   - **Events:** `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`, `charge.dispute.created`, `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `transfer.reversed`
   - Copy the **Signing secret** (`whsec_…`).
4. **Connect (courier payouts):** open **Connect → Get started** and choose **Express** accounts for a marketplace/platform. Fill in the platform profile; in test mode this takes a few minutes.
5. **Webhook #2 (connected accounts):** add another endpoint with the **same URL**, but choose **Listen to events on Connected accounts**. Pick the event `account.updated` and copy its signing secret too.
6. **Customer portal:** go to **Settings → Billing → Customer portal** and turn it on, so members can cancel or change their card themselves.

## 4. Make the Web Push keys (phone alerts)

```bash
npx web-push generate-vapid-keys
```

You get a **Public Key** (goes in the website) and a **Private Key** (secret, goes in step 5). Generate them once and keep them: if you change them later, everyone has to switch alerts on again.

## 5. Store the secrets in Supabase

```bash
supabase secrets set \
  STRIPE_SECRET_KEY=sk_test_... \
  STRIPE_WEBHOOK_SECRET=whsec_...first... \
  STRIPE_CONNECT_WEBHOOK_SECRET=whsec_...second... \
  STRIPE_MEMBERSHIP_PRICE_ID=price_... \
  APP_URL=https://your-site.example.com \
  APP_ORIGINS=https://your-site.example.com \
  CRON_SECRET=$(openssl rand -hex 32) \
  VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:support@your-domain.com \
  MAPTILER_KEY=...
```

Write down the `CRON_SECRET` value; you need it in step 7. (`supabase secrets list` shows names only, never values.)

## 6. Deploy the server functions

```bash
supabase functions deploy create-order-payment create-tip-payment create-membership-checkout \
  billing-portal stripe-webhook payments-worker dispatch-worker push-worker geocode \
  connect-onboarding send-payout
```

## 7. Schedule the background jobs

Open **SQL Editor**. First store the cron secret in Supabase Vault, so it isn't written into the job:

```sql
select vault.create_secret('<your CRON_SECRET>', 'clipdrop_cron_secret');
```

Then schedule the two workers that run every 10 seconds and every minute:

```sql
-- Phone alerts: every 10 seconds (offers expire fast)
select cron.schedule('clipdrop-push', '10 seconds', $$
  select net.http_post(
    url := 'https://<your-ref>.supabase.co/functions/v1/push-worker',
    headers := jsonb_build_object('x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'clipdrop_cron_secret')))$$);

-- Capture card holds after delivery / release them after cancellation: every minute
select cron.schedule('clipdrop-payments', '* * * * *', $$
  select net.http_post(
    url := 'https://<your-ref>.supabase.co/functions/v1/payments-worker',
    headers := jsonb_build_object('x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'clipdrop_cron_secret')))$$);
```

Dispatch (`clipdrop-dispatch-tick`) was scheduled automatically by `db push` if pg_cron was enabled first. Check with `select jobname, schedule from cron.job;`. You should see three jobs.

## 8. Put the website online

1. Connect your host (Vercel, Netlify or Cloudflare Pages) to the GitHub repo:
   - **Root directory:** `clipdrop`
   - **Build command:** `npm run build`
   - **Output directory:** `dist`
   - Add an **SPA fallback** so every path serves `index.html`. On Netlify, add a `_redirects` line `/* /index.html 200`. Vercel and Cloudflare do this for Vite apps automatically.
2. Add these **environment variables** on the host. All of them are public values:
   - `VITE_SUPABASE_URL`: your Project URL
   - `VITE_SUPABASE_ANON_KEY`: your anon key
   - `VITE_STRIPE_PUBLISHABLE_KEY`: `pk_test_…`
   - `VITE_VAPID_PUBLIC_KEY`: the VAPID **public** key
   - `VITE_MAPTILER_KEY`: your MapTiler key. In MapTiler, restrict it to your website's address.
3. Deploy. Use the final address for `APP_URL` and `APP_ORIGINS`; if it changed, rerun step 5 with the new address.
4. In Supabase, go to **Authentication → URL Configuration** and set the Site URL to your website (this makes password-reset links work).

## 9. Make yourself the admin

Sign up on your site as a normal user. Then, in **SQL Editor**:

```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'you@your-domain.com';
```

Nobody can make themselves an admin from the website. That's deliberate.

---

## 10. Test everything (still in test mode)

Use 3 browsers or devices: barber, courier and admin. Stripe test cards are listed at [stripe.com/docs/testing](https://stripe.com/docs/testing). Tick each item as you go:

- [ ] **Order:** use card `4242 4242 4242 4242`. Dispatch starts, the courier accepts, and after delivery the charge shows as **captured** in Stripe within about a minute.
- [ ] **Declined card:** use `4000 0000 0000 0002`. The order shows the failure. Cancelling while searching releases the hold, and Stripe shows the payment as *Canceled*.
- [ ] **Membership:** subscribe. The Member badge appears, the delivery fee is waived and orders jump the queue. Cancel in the portal and benefits last until period end.
- [ ] **Duplicate webhook:** in Stripe, resend an event. It's processed once (no double credit).
- [ ] **Tip:** tip $5. The courier's earnings go up by exactly $5.00.
- [ ] **Phone alerts:** on an Android phone (Chrome) turn on *Phone alerts*, close the app, and place an order from another device. The alert arrives. On iPhone, first do Share → Add to Home Screen, open ClipDrop from the icon, then turn alerts on.
- [ ] **Courier payouts:**
  1. The courier opens **Payouts → Set up payouts with Stripe** and completes Stripe's test onboarding (use Stripe's test SSN `000-00-0000` and test bank `000123456789` / routing `110000000`). The card should show "Direct deposit via Stripe is on".
  2. Make sure your platform has an *available* test balance: pay one test order with `4000 0000 0000 0077`, which makes funds available immediately.
  3. Admin → Payouts → **Create payout**, then **Send via Stripe**. Stripe → Connect shows the transfer, and the payout is marked *paid* with a `tr_…` reference.
- [ ] **Address search:** typing an address at checkout shows suggestions (needs `MAPTILER_KEY` or `MAPBOX_TOKEN`).

If something fails, check **Supabase → Edge Functions → Logs** and **Stripe → Developers → Events**. Both show the exact error.

---

## 11. Before real customers (going live)

Do **not** flip to live mode until every box in step 10 is ticked. Then:

1. **Legal:** add a Terms of Service, a Privacy Policy and a Courier Agreement. Classifying couriers as contractors has legal consequences, so get an attorney to review it.
2. **Sales tax:** the app charges a flat 8.9% (Atlanta combined rate). Confirm the rules for barber supplies, and for delivery fees, in every city you serve. Stripe Tax can automate this later.
3. **Stripe live mode:** complete account activation, then repeat step 3 with the live toggle (new keys, new price id, new webhooks, live Connect settings). Update the secrets (step 5) and `VITE_STRIPE_PUBLISHABLE_KEY`.
4. **Supabase:** turn on email confirmation and a custom SMTP sender, and enable daily backups (paid plans).
5. **Monitoring:** watch Edge Function logs and Stripe → Events during your first real orders.

---

## Letting Claude deploy for you (optional)

If you'd like Claude to run steps 2 and 5–7 from a cloud session, add these as **environment secrets** in the session's environment settings. Never paste them into chat.

- A **Supabase personal access token** (`sbp_…`) from Supabase → Account → Access Tokens.
- A **Stripe TEST secret key**, which starts with `sk_test_`. A key starting with `sk_live_` moves real money. Claude will refuse to use it for testing, and you should never use it for testing either.
