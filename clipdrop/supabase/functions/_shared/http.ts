// Shared helpers for ClipDrop edge functions (Deno runtime on Supabase).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const allowedOrigins = (Deno.env.get('APP_ORIGINS') ?? Deno.env.get('APP_URL') ?? '*')
  .split(',').map((s) => s.trim()).filter(Boolean)

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  const allow = allowedOrigins.includes('*') ? '*' : allowedOrigins.includes(origin) ? origin : allowedOrigins[0] ?? ''
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function env(name: string): string {
  const v = Deno.env.get(name)
  if (!v) throw new HttpError(503, `Server is missing configuration: ${name}`)
  return v
}

/** Service-role client: bypasses RLS. Only used after the caller is authorized. */
export function serviceClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
}

/** Client acting as the signed-in user, so database functions apply their own auth checks. */
export async function userClient(req: Request): Promise<{ client: SupabaseClient; userId: string; email?: string }> {
  const authorization = req.headers.get('Authorization')
  if (!authorization) throw new HttpError(401, 'Please sign in.')
  const client = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  })
  const { data, error } = await client.auth.getUser(authorization.replace(/^Bearer\s+/i, ''))
  if (error || !data.user) throw new HttpError(401, 'Your session expired. Please sign in again.')
  return { client, userId: data.user.id, email: data.user.email }
}

export async function rpc<T = any>(client: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client.rpc(fn, args)
  if (error) throw new HttpError(error.code === '42501' ? 403 : 400, error.message)
  return data as T
}

export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
    if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405)
    try {
      return await fn(req)
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500
      if (status >= 500) console.error(e)
      const message = e instanceof HttpError ? e.message : 'Something went wrong. Please try again.'
      return json(req, { error: message }, status)
    }
  }
}

/** Workers are invoked by a scheduler with a shared secret, never by browsers. */
export function requireCronSecret(req: Request) {
  const expected = env('CRON_SECRET')
  const got = req.headers.get('x-cron-secret') ?? ''
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw new HttpError(401, 'Unauthorized')
}

function timingSafeEqual(a: string, b: string) {
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
