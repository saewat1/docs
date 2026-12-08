/**
 * Executes a public.* function the way Supabase's PostgREST does: inside a
 * transaction, as the request's database role, with the verified JWT claims in
 * `request.jwt.claims`. RLS and EXECUTE grants therefore apply exactly as in
 * production. Used by the local API server and the database tests.
 */
import pg from 'pg'

export type DbRole = 'anon' | 'authenticated' | 'service_role'
export interface RpcContext {
  role: DbRole
  claims: Record<string, unknown>
}

export class RpcError extends Error {
  constructor(public status: number, public code: string, message: string,
              public details?: string | null, public hint?: string | null) {
    super(message)
  }
}

type Signature = { names: string[]; types: string[] }
const signatureCache = new Map<string, Signature>()

async function signature(client: pg.PoolClient, fn: string): Promise<Signature | null> {
  const cached = signatureCache.get(fn)
  if (cached) return cached
  const r = await client.query(
    `select coalesce(p.proargnames, '{}') as names,
            array(select format_type(t, null) from unnest(p.proargtypes) t) as types
       from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn])
  if (r.rowCount !== 1) return null
  const sig = { names: r.rows[0].names.slice(0, r.rows[0].types.length), types: r.rows[0].types }
  signatureCache.set(fn, sig)
  return sig
}

export function mapPgError(err: unknown): RpcError {
  if (err instanceof RpcError) return err
  const e = err as { code?: string; message?: string; detail?: string; hint?: string }
  const code = e.code ?? 'XX000'
  const status = code === '42501' ? 403 : code === 'P0001' ? 400 : code === '23505' ? 409
    : code.startsWith('22') || code.startsWith('23') ? 400 : code === '42883' ? 404 : 500
  // Never leak internal SQL errors to clients; app errors (P0001/42501) are written for humans.
  const message = code === 'P0001' || code === '42501' ? e.message ?? 'Request failed'
    : status === 500 ? 'Something went wrong on our side. Please try again.' : e.message ?? 'Request failed'
  return new RpcError(status, code, message, e.detail ?? null, e.hint ?? null)
}

export async function callRpc(pool: pg.Pool, ctx: RpcContext, fn: string,
                              args: Record<string, unknown> = {}): Promise<unknown> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(fn)) throw new RpcError(404, 'PGRST202', 'Unknown function')
  if (!['anon', 'authenticated', 'service_role'].includes(ctx.role)) throw new RpcError(401, 'PGRST301', 'Bad role')
  const client = await pool.connect()
  try {
    const sig = await signature(client, fn)
    if (!sig) throw new RpcError(404, 'PGRST202', `Could not find the function public.${fn}`)
    const names = Object.keys(args)
    const params: unknown[] = []
    const parts: string[] = []
    for (const name of names) {
      const idx = sig.names.indexOf(name)
      if (idx < 0) throw new RpcError(404, 'PGRST202', `Could not find the function public.${fn}(${name})`)
      const type = sig.types[idx]
      const value = args[name]
      params.push(value === undefined || value === null ? null
        : type === 'jsonb' || type === 'json' ? JSON.stringify(value) : value)
      parts.push(`"${name}" => $${params.length}::${type}`)
    }
    await client.query('begin')
    await client.query(`set local role ${ctx.role}`)
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(ctx.claims)])
    const res = await client.query(`select public."${fn}"(${parts.join(', ')}) as r`, params)
    await client.query('commit')
    return res.rows[0]?.r ?? null
  } catch (err) {
    await client.query('rollback').catch(() => undefined)
    throw mapPgError(err)
  } finally {
    client.release()
  }
}

export const userCtx = (userId: string, extra: Record<string, unknown> = {}): RpcContext => ({
  role: 'authenticated',
  claims: { sub: userId, role: 'authenticated', aud: 'authenticated', ...extra },
})
export const serviceCtx: RpcContext = { role: 'service_role', claims: { role: 'service_role' } }
export const anonCtx: RpcContext = { role: 'anon', claims: { role: 'anon' } }
