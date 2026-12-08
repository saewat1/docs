import * as React from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { supabase } from './supabase'
import { config } from './config'

/**
 * Subscribes to row changes (RLS-filtered by Supabase Realtime) and invalidates
 * the given queries. When realtime is off or disconnected, views fall back to
 * polling (see LIVE_POLL_MS), so nothing depends on the socket staying up.
 */
export function useLiveInvalidate(channel: string | null, subs: { table: string; filter?: string }[], keys: QueryKey[]) {
  const qc = useQueryClient()
  const keysRef = React.useRef(keys)
  keysRef.current = keys
  const subsKey = JSON.stringify(subs)
  React.useEffect(() => {
    if (!config.realtime || !channel) return
    let ch = supabase.channel(channel)
    for (const s of JSON.parse(subsKey) as { table: string; filter?: string }[]) {
      ch = ch.on('postgres_changes' as never, { event: '*', schema: 'public', table: s.table, filter: s.filter } as never, () => {
        for (const k of keysRef.current) qc.invalidateQueries({ queryKey: k })
      })
    }
    ch.subscribe((status) => {
      // On (re)connect, refetch to catch anything missed while disconnected.
      if (status === 'SUBSCRIBED') for (const k of keysRef.current) qc.invalidateQueries({ queryKey: k })
    })
    return () => { supabase.removeChannel(ch) }
  }, [channel, subsKey, qc])
}
