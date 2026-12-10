/**
 * Runtime-agnostic Web Push delivery (used by the push-worker edge function,
 * the local dev server and the tests). The caller supplies `send`, which
 * encrypts and POSTs one message — in practice the `web-push` library with the
 * VAPID private key, which must stay a server secret.
 *
 * Safety: the worker POSTs to whatever endpoint a browser registered, so only
 * well-known push services are contacted (no requests to internal addresses).
 */

export interface PushSubscriptionRow { id: string; endpoint: string; p256dh: string; auth: string }

export interface PushJob {
  notification_id: string
  kind: string
  title: string
  body: string
  link: string | null
  order_id: string | null
  attempt: number
  ttl_seconds: number
  subscriptions: PushSubscriptionRow[]
}

export interface SendOptions { TTL: number; urgency: 'very-low' | 'low' | 'normal' | 'high' }

export interface PushDeps {
  /** Calls a public.* function with the service role. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<any>
  /** Sends one encrypted message. Must throw an error with `statusCode` on HTTP failure. */
  send: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string,
         options: SendOptions) => Promise<unknown>
  /** Extra allowed push hosts (exact names), e.g. for a self-hosted push service. */
  extraHosts?: string[]
  log?: (msg: string, extra?: unknown) => void
}

/** Push services used by Chrome/Android/Edge, Firefox, Safari/iOS and Windows. */
const ALLOWED_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']
const ALLOWED_SUFFIXES = ['.notify.windows.com', '.push.apple.com']

export function isAllowedPushEndpoint(endpoint: string, extraHosts: string[] = []): boolean {
  let url: URL
  try { url = new URL(endpoint) } catch { return false }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return ALLOWED_HOSTS.includes(host) || extraHosts.map((h) => h.toLowerCase()).includes(host)
    || ALLOWED_SUFFIXES.some((s) => host.endsWith(s))
}

const URGENT_KINDS = new Set(['offer', 'message', 'order_accepted', 'order_en_route', 'order_reassigned'])

/** What the service worker receives. Kept small: push services cap payloads at ~4 KB. */
export function buildPayload(job: Pick<PushJob, 'notification_id' | 'kind' | 'title' | 'body' | 'link' | 'order_id'>) {
  const url = job.link && job.link.startsWith('/') && !job.link.startsWith('//') ? job.link : '/'
  return JSON.stringify({
    id: job.notification_id,
    kind: job.kind,
    title: job.title.slice(0, 80),
    body: job.body.slice(0, 240),
    url,
    // Same tag = the newer alert replaces the older one (one per order per kind of alert).
    tag: job.kind === 'message' || job.kind === 'offer' || job.kind.startsWith('order_')
      ? `${job.kind === 'message' ? 'chat' : job.kind === 'offer' ? 'offer' : 'order'}-${job.order_id ?? job.notification_id}`
      : job.notification_id,
  })
}

const statusOf = (e: unknown): number | undefined => {
  const s = (e as { statusCode?: unknown })?.statusCode
  return typeof s === 'number' ? s : undefined
}

export interface RunResult { jobs: number; delivered: number; gone: number; failed: number }

export async function runPushJobs(deps: PushDeps, limit = 50): Promise<RunResult> {
  const jobs: PushJob[] = (await deps.rpc('svc_push_jobs', { _limit: limit })) ?? []
  const total: RunResult = { jobs: jobs.length, delivered: 0, gone: 0, failed: 0 }
  for (const job of jobs) {
    const delivered: string[] = []
    const gone: string[] = []
    const failed: string[] = []
    let retry = false
    const payload = buildPayload(job)
    const options: SendOptions = { TTL: Math.max(0, job.ttl_seconds), urgency: URGENT_KINDS.has(job.kind) ? 'high' : 'normal' }
    for (const sub of job.subscriptions) {
      if (!isAllowedPushEndpoint(sub.endpoint, deps.extraHosts)) {
        gone.push(sub.id) // not a real push service: drop it
        deps.log?.('push: dropped subscription with a non-push endpoint', { id: sub.id })
        continue
      }
      try {
        await deps.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, options)
        delivered.push(sub.id)
      } catch (e) {
        const status = statusOf(e)
        if (status === 404 || status === 410) {
          gone.push(sub.id) // the person turned alerts off or reinstalled the browser
        } else {
          failed.push(sub.id)
          // Retry network errors, rate limits and push-service outages; not bad requests.
          if (status === undefined || status === 429 || status >= 500) retry = true
          deps.log?.('push: send failed', { id: sub.id, status, message: (e as Error)?.message })
        }
      }
    }
    await deps.rpc('svc_push_result', {
      _notification_id: job.notification_id, _delivered: delivered, _gone: gone, _failed: failed, _retry: retry,
    })
    total.delivered += delivered.length
    total.gone += gone.length
    total.failed += failed.length
  }
  return total
}
