import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabase'

export class ApiError extends Error {
  constructor(message: string, public code?: string, public status?: number) { super(message) }
}

const NETWORK_MESSAGE = "Can't reach ClipDrop right now. Check your connection and try again."

/** Calls a server-side database function. Errors carry human-readable messages written on the server. */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error, status } = await supabase.rpc(fn, args)
  if (error) {
    const msg = error.message?.startsWith('TypeError') || status === 0 ? NETWORK_MESSAGE : error.message
    throw new ApiError(msg || 'Something went wrong.', error.code, status)
  }
  return data as T
}

/** Calls an edge function (payments, membership). */
export async function callFunction<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      let message = 'Something went wrong.'
      try { message = (await error.context.json()).error ?? message } catch { /* keep default */ }
      throw new ApiError(message, undefined, error.context.status)
    }
    throw new ApiError(NETWORK_MESSAGE)
  }
  return data as T
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  return 'Something went wrong.'
}
