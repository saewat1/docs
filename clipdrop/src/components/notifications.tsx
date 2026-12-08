import * as React from 'react'
import { Bell, BellOff } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Dialog, DialogContent, DialogTrigger } from './ui/dialog'
import { Button } from './ui/button'
import { EmptyState, ErrorState, LoadingList } from './states'
import { rpc } from '@/lib/api'
import { relative } from '@/lib/format'
import { useAuth } from '@/lib/auth'
import { useLiveInvalidate } from '@/lib/realtime'
import { browserNotify, requestBrowserNotifications } from '@/lib/notify'
import { LIVE_POLL_MS } from '@/lib/config'
import type { Notification } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

export function NotificationBell() {
  const { session } = useAuth()
  const uid = session?.user.id
  const [open, setOpen] = React.useState(false)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const q = useQuery({
    queryKey: ['notifications', uid],
    queryFn: () => rpc<{ items: Notification[]; unread: number }>('list_notifications', { _limit: 30 }),
    enabled: Boolean(uid),
    refetchInterval: LIVE_POLL_MS * 2,
  })
  useLiveInvalidate(uid ? `notifications:${uid}` : null, [{ table: 'notifications', filter: `user_id=eq.${uid}` }], [['notifications', uid]])

  // Surface new notifications as toasts (and browser notifications when the tab is hidden).
  const seen = React.useRef<Set<string> | null>(null)
  React.useEffect(() => {
    const items = q.data?.items
    if (!items) return
    if (seen.current === null) { seen.current = new Set(items.map((n) => n.id)); return }
    for (const n of items) {
      if (seen.current.has(n.id)) continue
      seen.current.add(n.id)
      if (!n.read_at) {
        toast(n.title, { description: n.body, action: n.link ? { label: 'View', onClick: () => navigate(n.link!) } : undefined })
        browserNotify(n.title, n.body)
        qc.invalidateQueries({ queryKey: ['order'] })
      }
    }
  }, [q.data, navigate, qc])

  const markAll = useMutation({
    mutationFn: () => rpc('mark_notifications_read', { _ids: null }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', uid] }),
  })
  const unread = q.data?.unread ?? 0

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) void requestBrowserNotifications() }}>
      <DialogTrigger asChild>
        <button className="relative grid size-11 place-items-center rounded-full text-ink hover:bg-sunken" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
          <Bell className="size-5" />
          {unread > 0 && <span className="absolute right-1.5 top-1.5 grid min-w-5 place-items-center rounded-full bg-crimson px-1 text-2xs font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
        </button>
      </DialogTrigger>
      <DialogContent title="Notifications">
        {q.isLoading ? <LoadingList rows={3} /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} />
          : !q.data?.items.length ? <EmptyState icon={BellOff} title="You're all caught up" body="Order updates and messages will show up here." />
          : (
            <div className="space-y-1">
              {unread > 0 && <div className="mb-2 flex justify-end"><Button size="sm" variant="ghost" onClick={() => markAll.mutate()}>Mark all read</Button></div>}
              {q.data.items.map((n) => (
                <button key={n.id} onClick={() => { setOpen(false); if (n.link) navigate(n.link); rpc('mark_notifications_read', { _ids: [n.id] }).then(() => q.refetch()) }}
                  className={cn('flex w-full gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sunken', !n.read_at && 'bg-crimson-soft/50')}>
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-crimson')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{n.title}</span>
                    {n.body && <span className="block text-sm text-ink-2">{n.body}</span>}
                    <span className="mt-0.5 block text-xs text-ink-3">{relative(n.created_at)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
      </DialogContent>
    </Dialog>
  )
}
