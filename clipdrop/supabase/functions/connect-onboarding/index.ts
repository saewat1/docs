// Courier → Stripe Express onboarding. Actions:
//   start     create the courier's Express account once, return a Stripe-hosted onboarding link
//   refresh   re-read the account from Stripe (called when the courier returns from Stripe)
//   dashboard a login link to the courier's Stripe Express dashboard
import { env, handler, HttpError, json, rpc, serviceClient, userClient } from '../_shared/http.ts'
import { stripe } from '../_shared/stripe.ts'
import { connectAccountUpdate } from '../_shared/stripe-handlers.ts'

Deno.serve(handler(async (req) => {
  const { client, userId } = await userClient(req)
  await rpc(client, 'driver_connect_status') // checks the caller is a courier
  const { action = 'start' } = await req.json().catch(() => ({}))
  const svc = serviceClient()
  const s = stripe()
  const info = await rpc<{ account_id: string | null; email: string; full_name: string }>(svc, 'svc_connect_account', { _user_id: userId })
  const appUrl = env('APP_URL').replace(/\/$/, '')

  let accountId = info.account_id
  if (action === 'start' && !accountId) {
    const account = await s.accounts.create({
      type: 'express', country: 'US', email: info.email, business_type: 'individual',
      capabilities: { transfers: { requested: true } },
      business_profile: { product_description: 'Courier delivering barber supplies for ClipDrop' },
      metadata: { user_id: userId },
    }, { idempotencyKey: `clipdrop-connect-${userId}` })
    await rpc(svc, 'svc_link_connect_account', { _user_id: userId, _account_id: account.id })
    accountId = account.id
  }
  if (!accountId) throw new HttpError(409, 'Set up Stripe payouts first.')

  if (action === 'refresh') {
    const account = await s.accounts.retrieve(accountId)
    await rpc(svc, 'svc_connect_account_updated', connectAccountUpdate(account, Math.floor(Date.now() / 1000)))
    return json(req, { mode: 'stripe', ...(await rpc(client, 'driver_connect_status')) })
  }
  if (action === 'dashboard') {
    const link = await s.accounts.createLoginLink(accountId)
    return json(req, { mode: 'stripe', url: link.url })
  }
  const link = await s.accountLinks.create({
    account: accountId, type: 'account_onboarding',
    refresh_url: `${appUrl}/driver/payouts?connect=retry`,
    return_url: `${appUrl}/driver/payouts?connect=return`,
  })
  return json(req, { mode: 'stripe', url: link.url })
}))
