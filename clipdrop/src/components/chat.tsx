import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Lock, MessageCircle, RotateCw, Send } from 'lucide-react'
import { rpc, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useLiveInvalidate } from '@/lib/realtime'
import { LIVE_POLL_MS } from '@/lib/config'
import { time } from '@/lib/format'
import type { ChatList, ChatMessage } from '@/lib/types'
import { cn, uuid } from '@/lib/utils'
import { Button } from './ui/button'
import { ErrorState } from './states'

const QUICK = {
  customer: ["I'm in chair 2", 'Call when outside', 'Substitute if out of stock'],
  driver: ["I'm at the store", 'Picked up — on my way', "I'm outside", 'Item out of stock — OK to substitute?'],
  admin: ['ClipDrop support here — how can we help?'],
}

type Pending = { client_id: string; body: string; failed: boolean; created_at: string }

/** Order chat: persisted, realtime when available, polling fallback, retry-safe sends (client ids). */
export function ChatPanel({ orderId, className, title = 'Messages' }: { orderId: string; className?: string; title?: string }) {
  const { session } = useAuth()
  const uid = session?.user.id
  const qc = useQueryClient()
  const key = ['chat', orderId]
  const q = useQuery({ queryKey: key, queryFn: () => rpc<ChatList>('chat_list', { _order_id: orderId }), refetchInterval: LIVE_POLL_MS })
  useLiveInvalidate(`chat:${orderId}`, [{ table: 'chat_messages', filter: `order_id=eq.${orderId}` }], [key])

  const [text, setText] = React.useState('')
  const [pending, setPending] = React.useState<Pending[]>([])
  const listRef = React.useRef<HTMLDivElement>(null)

  const send = useMutation({
    mutationFn: (p: Pending) => rpc<ChatMessage>('chat_send_message', { _order_id: orderId, _body: p.body, _client_id: p.client_id }),
    onSuccess: (_m, p) => { setPending((x) => x.filter((y) => y.client_id !== p.client_id)); qc.invalidateQueries({ queryKey: key }) },
    onError: (_e, p) => setPending((x) => x.map((y) => (y.client_id === p.client_id ? { ...y, failed: true } : y))),
  })

  const submit = (body: string) => {
    const b = body.trim()
    if (!b) return
    const p: Pending = { client_id: uuid(), body: b, failed: false, created_at: new Date().toISOString() }
    setPending((x) => [...x, p])
    setText('')
    send.mutate(p)
  }
  const retry = (p: Pending) => { setPending((x) => x.map((y) => (y.client_id === p.client_id ? { ...y, failed: false } : y))); send.mutate(p) }

  const messages = q.data?.messages ?? []
  const confirmedIds = new Set(messages.map((m) => m.client_id))
  const visiblePending = pending.filter((p) => !confirmedIds.has(p.client_id))
  const access = q.data?.access

  // Mark read when new messages arrive while open.
  const lastId = messages[messages.length - 1]?.id
  React.useEffect(() => {
    if (lastId && q.data?.unread) rpc('chat_mark_read', { _order_id: orderId }).then(() => qc.invalidateQueries({ queryKey: ['notifications'] })).catch(() => undefined)
  }, [lastId, q.data?.unread, orderId, qc])
  React.useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [lastId, visiblePending.length])

  const quick = access?.role ? QUICK[access.role] : []
  return (
    <section className={cn('flex flex-col rounded-[var(--radius-card)] border border-line bg-surface', className)} aria-label={title}>
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><MessageCircle className="size-4" />{title}</h3>
        {q.isFetching && !q.isLoading && <span className="text-2xs text-ink-4">Syncing…</span>}
      </header>
      <div ref={listRef} className="max-h-80 min-h-32 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        {q.isLoading && <p className="text-sm text-ink-3">Loading messages…</p>}
        {q.error && <ErrorState error={q.error} retry={() => q.refetch()} />}
        {!q.isLoading && !messages.length && !visiblePending.length && (
          <p className="py-4 text-center text-sm text-ink-3">No messages yet.</p>
        )}
        {messages.map((m) => {
          const mine = m.sender_id === uid
          return (
            <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', mine ? 'rounded-br-md bg-ink text-white' : 'rounded-bl-md bg-sunken text-ink')}>
                {!mine && <p className="mb-0.5 text-2xs font-semibold uppercase tracking-wide text-ink-3">{m.sender_kind === 'admin' ? 'Support' : m.sender_kind === 'driver' ? 'Courier' : 'Barber'}</p>}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={cn('mt-0.5 text-right text-2xs', mine ? 'text-white/60' : 'text-ink-4')}>{time(m.created_at)}</p>
              </div>
            </div>
          )
        })}
        {visiblePending.map((p) => (
          <div key={p.client_id} className="flex justify-end">
            <div className={cn('max-w-[80%] rounded-2xl rounded-br-md px-3.5 py-2 text-sm', p.failed ? 'border border-crimson/40 bg-crimson-soft text-ink' : 'bg-ink/70 text-white')}>
              <p className="whitespace-pre-wrap break-words">{p.body}</p>
              {p.failed
                ? <button onClick={() => retry(p)} className="mt-1 flex items-center gap-1 text-2xs font-semibold text-crimson"><AlertCircle className="size-3" />Not sent · <RotateCw className="size-3" />Retry</button>
                : <p className="mt-0.5 text-right text-2xs text-white/60">Sending…</p>}
            </div>
          </div>
        ))}
      </div>
      {access?.reason && (
        <p className={cn('flex items-start gap-2 border-t border-line px-4 py-2.5 text-xs', access.can_send ? 'text-gold-strong' : 'text-ink-3')}>
          {!access.can_send && <Lock className="mt-px size-3.5 shrink-0" />}{access.reason}
        </p>
      )}
      {access?.can_send && (
        <div className="border-t border-line p-3">
          <div className="scrollbar-none -mx-3 mb-2 flex gap-2 overflow-x-auto px-3">
            {quick.map((qm) => (
              <button key={qm} type="button" onClick={() => submit(qm)} className="h-8 shrink-0 rounded-full border border-line bg-paper px-3 text-xs font-medium text-ink-2 hover:border-ink">{qm}</button>
            ))}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(text) }}>
            <label htmlFor={`chat-${orderId}`} className="sr-only">Message</label>
            <input id={`chat-${orderId}`} value={text} onChange={(e) => setText(e.target.value.slice(0, 1000))} placeholder="Type a message…" autoComplete="off"
              className="h-11 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-sm focus:border-ink focus:outline-none" />
            <Button type="submit" size="icon" className="rounded-full" disabled={!text.trim()} aria-label="Send message"><Send /></Button>
          </form>
          {send.error && <p className="mt-1.5 text-xs text-crimson">{errorMessage(send.error)}</p>}
        </div>
      )}
    </section>
  )
}
