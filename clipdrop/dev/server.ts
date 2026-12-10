/**
 * ClipDrop LOCAL "lite stack" API server — development and demo only.
 *
 * Implements the subset of the Supabase HTTP API the app uses, backed by the
 * real migrations running on local Postgres:
 *   /auth/v1/*          email + password auth (signup, token, user, logout, recover)
 *   /rest/v1/rpc/:fn    database functions, executed as the caller's role with JWT claims (RLS applies)
 *   /functions/v1/:fn   payment/membership/payout functions with a SIMULATED Stripe (no real charges or transfers)
 * plus server-side workers: dispatch_tick every 5 s, a simulated payments worker, and a REAL
 * Web Push sender (local VAPID keys in .local/vapid.json; needs internet to reach the push service).
 *
 * Never deploy this server. Production uses Supabase + supabase/functions (real Stripe).
 */
import http from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { SignJWT, jwtVerify } from 'jose'
import { API_PORT, DB_NAME, LOCAL_DIR, adminUrl, jwtSecret, vapidKeys } from './db'
import { callRpc, mapPgError, RpcError, serviceCtx, userCtx, type RpcContext } from './pgrpc'
import {
  assertMembershipPrice, MEMBERSHIP_PRICE_CENTS, processStripeEvent, type StripeEventLike,
} from '../supabase/functions/_shared/stripe-handlers'
import webpush from 'web-push'
import { runPushJobs } from '../supabase/functions/_shared/push-sender'
import { sendPayoutTransfer, type TransferBegin } from '../supabase/functions/_shared/payout-transfer'
import { parseResults, pickProvider, searchUrl } from '../supabase/functions/_shared/geocode-providers'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? adminUrl(DB_NAME), max: 20 })
const secret = new TextEncoder().encode(jwtSecret())
const APP_URL = process.env.APP_URL ?? 'http://localhost:5173'
const ACCESS_TTL = 3600

// ---------------------------------------------------------------- utilities
type Json = Record<string, any>
class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') { super(message) }
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

async function readJson(req: http.IncomingMessage): Promise<Json> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > 1_000_000) throw new HttpError(413, 'Request too large')
    chunks.push(c as Buffer)
  }
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new HttpError(400, 'Invalid JSON') }
}

async function signAccess(user: Json) {
  return new SignJWT({
    sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email,
    app_metadata: user.raw_app_meta_data ?? {}, user_metadata: user.raw_user_meta_data ?? {},
    session_id: randomUUID(),
  }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setIssuedAt().setExpirationTime(`${ACCESS_TTL}s`).sign(secret)
}

function userJson(u: Json) {
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, phone: '',
    email_confirmed_at: u.email_confirmed_at, confirmed_at: u.email_confirmed_at, last_sign_in_at: u.last_sign_in_at,
    app_metadata: u.raw_app_meta_data ?? {}, user_metadata: u.raw_user_meta_data ?? {}, identities: [],
    created_at: u.created_at, updated_at: u.updated_at,
  }
}

async function session(u: Json) {
  const refresh = randomBytes(24).toString('base64url')
  await pool.query('insert into auth.refresh_tokens (token, user_id) values ($1, $2)', [refresh, u.id])
  await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [u.id])
  return {
    access_token: await signAccess(u), token_type: 'bearer', expires_in: ACCESS_TTL,
    expires_at: Math.floor(Date.now() / 1000) + ACCESS_TTL, refresh_token: refresh, user: userJson(u),
  }
}

/** Resolves the request's database role from the apikey/Authorization JWT, like Supabase's gateway. */
async function context(req: http.IncomingMessage): Promise<RpcContext> {
  const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || String(req.headers.apikey ?? '')
  if (!bearer) throw new HttpError(401, 'No API key found in request', 'no_api_key')
  try {
    const { payload } = await jwtVerify(bearer, secret)
    const role = payload.role
    if (role === 'authenticated' && payload.sub) return userCtx(String(payload.sub), payload as Json)
    if (role === 'service_role') return serviceCtx
    if (role === 'anon') return { role: 'anon', claims: payload as Json }
  } catch {
    throw new HttpError(401, 'JWT expired or invalid', 'bad_jwt')
  }
  throw new HttpError(401, 'Invalid role', 'bad_jwt')
}

async function requireUser(req: http.IncomingMessage) {
  const ctx = await context(req)
  if (ctx.role !== 'authenticated') throw new HttpError(401, 'Please sign in.')
  return { ctx, userId: String(ctx.claims.sub) }
}

const svc = (fn: string, args: Json = {}) => callRpc(pool, serviceCtx, fn, args) as Promise<any>
const asUser = (ctx: RpcContext, fn: string, args: Json = {}) => callRpc(pool, ctx, fn, args) as Promise<any>
const stripeDeps = {
  rpc: svc,
  cancelPaymentIntent: async (id: string) => { await simulate('payment_intent.canceled', { id, metadata: { kind: 'order' } }) },
  log: (m: string, x?: unknown) => console.log('[stripe-sim]', m, x ?? ''),
}
/** Builds a Stripe-shaped event and feeds it through the SAME handler the production webhook uses. */
function simulate(type: string, object: Json) {
  const event: StripeEventLike = { id: `evt_sim_${randomUUID()}`, type, created: Math.floor(Date.now() / 1000), data: { object } }
  return processStripeEvent(event, stripeDeps)
}

// ---------------------------------------------------------------- auth
async function auth(req: http.IncomingMessage, res: http.ServerResponse, sub: string, url: URL) {
  if (sub === 'signup' && req.method === 'POST') {
    const b = await readJson(req)
    const email = String(b.email ?? '').trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.', 'validation_failed')
    if (String(b.password ?? '').length < 8) throw new HttpError(422, 'Password should be at least 8 characters.', 'weak_password')
    const exists = await pool.query('select 1 from auth.users where email = $1', [email])
    if (exists.rowCount) throw new HttpError(422, 'User already registered', 'user_already_exists')
    const r = await pool.query(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
       values ($1, extensions.crypt($2, extensions.gen_salt('bf')), $3, now()) returning *`,
      [email, b.password, JSON.stringify(b.data ?? {})])
    return send(res, 200, await session(r.rows[0]))
  }
  if (sub === 'token' && req.method === 'POST') {
    const b = await readJson(req)
    const grant = url.searchParams.get('grant_type')
    if (grant === 'password') {
      const r = await pool.query(
        `select * from auth.users where email = $1 and encrypted_password = extensions.crypt($2, encrypted_password)`,
        [String(b.email ?? '').trim().toLowerCase(), String(b.password ?? '')])
      if (!r.rowCount) throw new HttpError(400, 'Invalid login credentials', 'invalid_credentials')
      return send(res, 200, await session(r.rows[0]))
    }
    if (grant === 'refresh_token') {
      const r = await pool.query(
        `update auth.refresh_tokens set revoked = true where token = $1 and not revoked returning user_id`, [b.refresh_token])
      if (!r.rowCount) throw new HttpError(400, 'Invalid Refresh Token', 'refresh_token_not_found')
      const u = await pool.query('select * from auth.users where id = $1', [r.rows[0].user_id])
      return send(res, 200, await session(u.rows[0]))
    }
    throw new HttpError(400, 'Unsupported grant type')
  }
  if (sub === 'user') {
    const { userId } = await requireUser(req)
    if (req.method === 'PUT') {
      const b = await readJson(req)
      if (b.password !== undefined && String(b.password).length < 8) {
        throw new HttpError(422, 'Password should be at least 8 characters.', 'weak_password')
      }
      if (b.password) {
        await pool.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')),
                          updated_at = now() where id = $1`, [userId, b.password])
      }
      if (b.data) {
        await pool.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || $2, updated_at = now() where id = $1`,
          [userId, JSON.stringify(b.data)])
      }
    }
    const u = await pool.query('select * from auth.users where id = $1', [userId])
    if (!u.rowCount) throw new HttpError(404, 'User not found')
    return send(res, 200, userJson(u.rows[0]))
  }
  if (sub === 'logout' && req.method === 'POST') {
    try {
      const { userId } = await requireUser(req)
      await pool.query('update auth.refresh_tokens set revoked = true where user_id = $1', [userId])
    } catch { /* already signed out */ }
    res.writeHead(204).end()
    return
  }
  if (sub === 'recover' && req.method === 'POST') {
    const b = await readJson(req)
    const r = await pool.query('select * from auth.users where email = $1', [String(b.email ?? '').trim().toLowerCase()])
    if (r.rowCount) {
      // No email server locally: the recovery link is written to the console and .local/outbox.log.
      const s = await session(r.rows[0])
      const link = `${APP_URL}/reset-password#access_token=${s.access_token}&refresh_token=${s.refresh_token}` +
        `&expires_in=${s.expires_in}&expires_at=${s.expires_at}&token_type=bearer&type=recovery`
      const line = `[${new Date().toISOString()}] Password reset for ${r.rows[0].email}: ${link}\n`
      appendFileSync(path.join(LOCAL_DIR, 'outbox.log'), line)
      console.log(`\n📧  ${line}`)
    }
    return send(res, 200, {}) // same response whether or not the account exists
  }
  if (sub === 'settings') return send(res, 200, { external: { email: true }, disable_signup: false, mailer_autoconfirm: true })
  throw new HttpError(404, 'Not found')
}

// ---------------------------------------------------------------- functions (simulated Stripe)
async function ownedOrderByIntent(userId: string, pi: string) {
  const r = await pool.query('select customer_id from public.orders where stripe_payment_intent_id = $1', [pi])
  if (!r.rowCount || r.rows[0].customer_id !== userId) throw new HttpError(404, 'Payment not found.')
}

async function functions(req: http.IncomingMessage, res: http.ServerResponse, name: string) {
  const { ctx, userId } = await requireUser(req)
  const b = await readJson(req)
  switch (name) {
    case 'create-order-payment': {
      const order = await asUser(ctx, 'get_order_for_payment', { _order_id: b.order_id })
      let pi = order.stripe_payment_intent_id as string | null
      if (!pi) {
        pi = `pi_sim_${randomUUID().replace(/-/g, '').slice(0, 20)}`
        await svc('svc_attach_order_payment_intent', { _order_id: order.order_id, _payment_intent_id: pi, _amount_cents: order.total_cents })
      }
      return send(res, 200, { mode: 'demo', payment_intent_id: pi, amount_cents: order.total_cents })
    }
    case 'demo-confirm-payment': {
      await ownedOrderByIntent(userId, b.payment_intent_id)
      const { rows: [o] } = await pool.query('select total_cents from public.orders where stripe_payment_intent_id = $1', [b.payment_intent_id])
      const r = b.simulate === 'decline'
        ? await simulate('payment_intent.payment_failed', { id: b.payment_intent_id, metadata: { kind: 'order' },
            last_payment_error: { message: 'Your card was declined. (Simulated decline — demo mode)' } })
        : await simulate('payment_intent.amount_capturable_updated', { id: b.payment_intent_id, amount: o.total_cents,
            amount_capturable: o.total_cents, metadata: { kind: 'order' } })
      return send(res, 200, { ok: true, result: r })
    }
    case 'create-tip-payment': {
      const tip = await asUser(ctx, 'prepare_tip', { _order_id: b.order_id, _amount_cents: Math.round(Number(b.amount_cents)) })
      const pi = tip.stripe_payment_intent_id ?? `pi_sim_tip_${randomUUID().replace(/-/g, '').slice(0, 16)}`
      if (!tip.stripe_payment_intent_id) {
        await svc('svc_attach_tip_payment_intent', { _tip_id: tip.tip_id, _payment_intent_id: pi, _amount_cents: tip.amount_cents })
      }
      return send(res, 200, { mode: 'demo', payment_intent_id: pi, amount_cents: tip.amount_cents })
    }
    case 'demo-confirm-tip': {
      const r = await pool.query(`select t.amount_cents from public.tips t where t.stripe_payment_intent_id = $1 and t.customer_id = $2`,
        [b.payment_intent_id, userId])
      if (!r.rowCount) throw new HttpError(404, 'Tip not found.')
      await simulate('payment_intent.succeeded', { id: b.payment_intent_id, amount: r.rows[0].amount_cents,
        amount_received: r.rows[0].amount_cents, metadata: { kind: 'tip' } })
      return send(res, 200, { ok: true })
    }
    case 'create-membership-checkout': {
      const me = await asUser(ctx, 'get_me')
      if (me.membership?.is_active) throw new HttpError(409, 'You are already a Priority Member.')
      return send(res, 200, { mode: 'demo' })
    }
    case 'demo-complete-membership':
    case 'demo-manage-membership': {
      const action = name === 'demo-complete-membership' ? 'subscribe' : String(b.action)
      const simulatedPrice = { unit_amount: MEMBERSHIP_PRICE_CENTS, currency: 'usd', recurring: { interval: 'month' }, active: true }
      assertMembershipPrice(simulatedPrice)
      const existing = await pool.query('select * from public.subscriptions where user_id = $1', [userId])
      const cur = existing.rows[0]
      if (action !== 'subscribe' && !cur) throw new HttpError(404, 'No membership to manage.')
      const periodEnd = action === 'subscribe' && (!cur || cur.status !== 'active')
        ? Math.floor(Date.now() / 1000) + 30 * 86400
        : Math.floor(new Date(cur.current_period_end).getTime() / 1000)
      const object = {
        id: cur?.stripe_subscription_id && action !== 'subscribe' ? cur.stripe_subscription_id : `sub_sim_${randomUUID().slice(0, 12)}`,
        customer: cur?.stripe_customer_id ?? `cus_sim_${userId.slice(0, 12)}`,
        status: action === 'cancel_now' ? 'canceled' : 'active',
        metadata: { user_id: userId },
        cancel_at_period_end: action === 'cancel_at_period_end',
        canceled_at: action === 'cancel_now' ? Math.floor(Date.now() / 1000) : null,
        items: { data: [{ price: { id: 'price_sim_member', ...simulatedPrice }, current_period_end: periodEnd }] },
      }
      const type = action === 'subscribe' ? 'customer.subscription.created'
        : action === 'cancel_now' ? 'customer.subscription.deleted' : 'customer.subscription.updated'
      await simulate(type, object)
      return send(res, 200, { ok: true, membership: (await asUser(ctx, 'get_me')).membership })
    }
    case 'billing-portal':
      return send(res, 200, { mode: 'demo' })
    // Stripe Connect (simulated): an Express account is "created" and, when the courier finishes the
    // demo onboarding dialog, Stripe's account.updated webhook is simulated.
    case 'connect-onboarding': {
      await asUser(ctx, 'driver_connect_status')
      const info = await svc('svc_connect_account', { _user_id: userId })
      const action = String(b.action ?? 'start')
      if (action === 'start' && !info.account_id) {
        await svc('svc_link_connect_account', { _user_id: userId, _account_id: `acct_sim_${randomUUID().replace(/-/g, '').slice(0, 16)}` })
      }
      if (action === 'refresh' || action === 'dashboard') return send(res, 200, { mode: 'demo', ...(await asUser(ctx, 'driver_connect_status')) })
      return send(res, 200, { mode: 'demo' })
    }
    case 'demo-complete-connect': {
      await asUser(ctx, 'driver_connect_status')
      const info = await svc('svc_connect_account', { _user_id: userId })
      if (!info.account_id) throw new HttpError(409, 'Start Stripe setup first.')
      await simulate('account.updated', { id: info.account_id, payouts_enabled: true, details_submitted: true,
        requirements: { currently_due: [], past_due: [], disabled_reason: null } })
      return send(res, 200, await asUser(ctx, 'driver_connect_status'))
    }
    case 'send-payout': {
      const r = await sendPayoutTransfer(String(b.payout_id), {
        begin: (id) => asUser(ctx, 'admin_begin_stripe_transfer', { _payout_id: id }) as Promise<TransferBegin>,
        rpc: svc,
        findExisting: async () => null,
        createTransfer: async () => ({ id: `tr_sim_${randomUUID().replace(/-/g, '').slice(0, 16)}` }),
      })
      return send(res, 200, { ok: true, mode: 'demo', ...r })
    }
    case 'geocode': {
      // Real address search if you export MAPBOX_TOKEN or MAPTILER_KEY before starting the server.
      const p = pickProvider((k) => process.env[k])
      if (!p) throw new HttpError(501, 'Address search is not configured locally. Drop a pin on the map instead.')
      if (typeof b.query !== 'string' || b.query.trim().length < 4) throw new HttpError(400, 'Type a longer address.')
      const r = await fetch(searchUrl(p.provider, p.key, b.query, process.env.GEOCODE_COUNTRY ?? 'us'))
      if (!r.ok) throw new HttpError(502, 'Address search is unavailable right now.')
      return send(res, 200, { results: parseResults(p.provider, await r.json()) })
    }
    default:
      throw new HttpError(404, `Unknown function ${name}`)
  }
}

// ---------------------------------------------------------------- workers (server-side, never the browser)
async function dispatchWorker() {
  try {
    const r = await svc('dispatch_tick')
    if (r?.offers_created || r?.cancelled_orders || r?.expired_offers) console.log('[dispatch]', JSON.stringify(r))
  } catch (e) { console.error('[dispatch] failed', (e as Error).message) }
}
async function paymentsWorker() {
  try {
    const jobs = await svc('svc_payment_jobs', { _limit: 50 })
    for (const j of jobs ?? []) {
      // Simulates Stripe capture/cancel succeeding, then Stripe sending the webhook.
      if (j.action === 'capture') {
        await simulate('payment_intent.succeeded', { id: j.payment_intent_id, amount_received: j.amount_cents, metadata: { kind: 'order' } })
      } else {
        await simulate('payment_intent.canceled', { id: j.payment_intent_id, metadata: { kind: 'order' } })
      }
      console.log(`[payments] simulated ${j.action} for ${j.payment_intent_id}`)
    }
  } catch (e) { console.error('[payments] failed', (e as Error).message) }
}

const vapid = vapidKeys()
webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:dev@localhost.invalid', vapid.publicKey, vapid.privateKey)
let pushBusy = false
async function pushWorker() {
  if (pushBusy) return
  pushBusy = true
  try {
    const r = await runPushJobs({
      rpc: svc,
      send: (subscription, payload, options) => webpush.sendNotification(subscription, payload, { ...options, timeout: 8000 }),
      log: (msg, extra) => console.warn('[push]', msg, extra ?? ''),
    })
    if (r.jobs) console.log('[push]', JSON.stringify(r))
  } catch (e) { console.error('[push] failed', (e as Error).message) } finally { pushBusy = false }
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*')
  res.setHeader('Access-Control-Allow-Headers',
    'authorization, x-client-info, apikey, content-type, content-profile, accept-profile, prefer, x-supabase-api-version')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Vary', 'Origin')
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return }
  const url = new URL(req.url ?? '/', 'http://localhost')
  try {
    const parts = url.pathname.split('/').filter(Boolean)
    if (url.pathname === '/health') return send(res, 200, { ok: true })
    if (parts[0] === 'auth' && parts[1] === 'v1') return await auth(req, res, parts[2] ?? '', url)
    if (parts[0] === 'rest' && parts[1] === 'v1' && parts[2] === 'rpc' && parts[3] && req.method === 'POST') {
      const ctx = await context(req)
      const body = await readJson(req)
      return send(res, 200, await callRpc(pool, ctx, parts[3], body))
    }
    if (parts[0] === 'rest') {
      throw new HttpError(404, 'The local lite stack only serves /rest/v1/rpc. Use `supabase start` for full PostgREST.')
    }
    if (parts[0] === 'functions' && parts[1] === 'v1' && parts[2] && req.method === 'POST') {
      return await functions(req, res, parts[2])
    }
    throw new HttpError(404, 'Not found')
  } catch (err) {
    if (err instanceof HttpError) {
      const body = url.pathname.startsWith('/auth') ? { code: err.status, error_code: err.code, msg: err.message, message: err.message }
        : url.pathname.startsWith('/functions') ? { error: err.message } : { code: err.code, message: err.message }
      return send(res, err.status, body)
    }
    const e = err instanceof RpcError ? err : mapPgError(err)
    if (e.status >= 500) console.error(err)
    const body = url.pathname.startsWith('/functions') ? { error: e.message }
      : { code: e.code, message: e.message, details: e.details ?? null, hint: e.hint ?? null }
    return send(res, e.status, body)
  }
})

server.listen(API_PORT, '127.0.0.1', () => {
  console.log(`ClipDrop local API (DEMO — simulated Stripe) on http://127.0.0.1:${API_PORT}`)
  setInterval(dispatchWorker, Number(process.env.DISPATCH_INTERVAL_MS ?? 5000))
  setInterval(paymentsWorker, Number(process.env.PAYMENTS_INTERVAL_MS ?? 5000))
  setInterval(pushWorker, Number(process.env.PUSH_INTERVAL_MS ?? 3000))
})
