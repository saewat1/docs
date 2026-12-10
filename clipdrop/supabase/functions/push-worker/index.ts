// Scheduled (every ~10 s via pg_cron + pg_net, see DEPLOY.md). Sends queued notifications
// as Web Push messages to the person's phone/computer while the app is closed.
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (e.g. mailto:support@yourdomain).
import webpush from 'npm:web-push@3.6.7'
import { env, handler, json, rpc, serviceClient, requireCronSecret } from '../_shared/http.ts'
import { runPushJobs } from '../_shared/push-sender.ts'

Deno.serve(handler(async (req) => {
  requireCronSecret(req)
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'))
  const svc = serviceClient()
  const result = await runPushJobs({
    rpc: (fn, args) => rpc(svc, fn, args),
    send: (subscription, payload, options) => webpush.sendNotification(subscription, payload, options),
    extraHosts: (Deno.env.get('PUSH_EXTRA_HOSTS') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    log: (msg, extra) => console.warn(msg, extra),
  })
  return json(req, result)
}))
