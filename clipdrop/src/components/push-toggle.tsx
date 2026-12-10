import * as React from 'react'
import { BellRing } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { disablePush, enablePush, getPushState, type PushState } from '@/lib/push'
import { errorMessage } from '@/lib/api'
import { toast } from 'sonner'

const HELP: Record<Exclude<PushState, 'on' | 'off'>, string> = {
  'needs-install': 'On iPhone, tap Share → Add to Home Screen, open ClipDrop from the icon, then turn this on.',
  unsupported: 'This browser can’t show alerts while ClipDrop is closed. Try Chrome, Edge, Firefox or Safari.',
  'not-configured': 'Phone alerts aren’t set up on this server yet.',
  denied: 'Notifications are blocked for ClipDrop. Allow them in your browser or phone settings, then come back.',
}

export function usePushState() {
  const [state, setState] = React.useState<PushState | null>(null)
  React.useEffect(() => { getPushState().then(setState).catch(() => setState('unsupported')) }, [])
  return [state, setState] as const
}

/** "Phone alerts" switch. `purpose` explains what the person will be alerted about. */
export function PushToggle({ purpose, nudge = false }: { purpose: string; nudge?: boolean }) {
  const [state, setState] = usePushState()
  const [busy, setBusy] = React.useState(false)
  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      const next = on ? await enablePush() : await disablePush()
      setState(next)
      if (on && next === 'on') toast.success('Phone alerts are on')
    } catch (e) {
      toast.error(errorMessage(e))
    } finally { setBusy(false) }
  }
  if (state === null) return null
  // As a nudge it disappears once alerts are on, or when nothing can be done about them here.
  if (nudge && (state === 'on' || state === 'unsupported' || state === 'not-configured')) return null
  const usable = state === 'on' || state === 'off'
  return (
    <Card className="flex items-start gap-3 p-4">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-ink-2"><BellRing className="size-5" /></div>
      <div className="min-w-0 flex-1">
        <label htmlFor="push-toggle" className="font-semibold">Phone alerts</label>
        <p className="text-sm text-ink-3">{usable ? purpose : HELP[state]}</p>
      </div>
      {usable && <Switch id="push-toggle" checked={state === 'on'} disabled={busy} onCheckedChange={toggle} aria-label="Phone alerts" />}
    </Card>
  )
}
