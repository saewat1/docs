// Optional HTTP trigger for public.dispatch_tick() when pg_cron is not available.
// Call every 10–15 s from any scheduler with header `x-cron-secret: $CRON_SECRET`.
import { handler, json, rpc, serviceClient, requireCronSecret } from '../_shared/http.ts'

Deno.serve(handler(async (req) => {
  requireCronSecret(req)
  return json(req, await rpc(serviceClient(), 'dispatch_tick'))
}))
