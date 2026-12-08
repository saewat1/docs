import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/input'
import { InlineNotice } from '@/components/states'
import { errorMessage } from '@/lib/api'

/** Admin interventions always collect a reason; the server writes it to the audit log. */
export function ReasonDialog({ open, onOpenChange, title, description, cta, danger, minLength = 3, onConfirm, pending, error, label = 'Reason (saved to the audit log)' }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: React.ReactNode; cta: string; danger?: boolean
  minLength?: number; onConfirm: (reason: string) => void; pending?: boolean; error?: unknown; label?: string
}) {
  const [reason, setReason] = React.useState('')
  React.useEffect(() => { if (open) setReason('') }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= minLength) onConfirm(reason.trim()) }}>
          <Field label={label} htmlFor="reason"><Textarea id="reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {error ? <InlineNotice tone="warning">{errorMessage(error)}</InlineNotice> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Back</Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending} disabled={reason.trim().length < minLength}>{cta}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface ${className ?? ''}`}><table className="w-full min-w-[640px] text-left text-sm">{children}</table></div>
}
export const Th = ({ children, className }: { children?: React.ReactNode; className?: string }) => <th className={`border-b border-line bg-sunken/60 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-3 ${className ?? ''}`}>{children}</th>
export const Td = ({ children, className, colSpan }: { children?: React.ReactNode; className?: string; colSpan?: number }) => <td colSpan={colSpan} className={`border-b border-line px-3 py-2.5 align-middle ${className ?? ''}`}>{children}</td>

export const TIER_LABEL: Record<number, string> = { 1: 'Member · Rush', 2: 'Member · Standard', 3: 'Rush', 4: 'Standard' }
