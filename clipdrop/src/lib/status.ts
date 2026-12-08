import type { OrderStatus, PaymentStatus } from './types'

export const DELIVERY_STEPS: { status: OrderStatus; label: string; short: string }[] = [
  { status: 'searching', label: 'Finding a courier', short: 'Finding' },
  { status: 'accepted', label: 'Courier assigned', short: 'Assigned' },
  { status: 'at_store', label: 'Courier at the store', short: 'At store' },
  { status: 'picked_up', label: 'Supplies picked up', short: 'Picked up' },
  { status: 'en_route', label: 'On the way', short: 'On the way' },
  { status: 'delivered', label: 'Delivered', short: 'Delivered' },
]
const ORDER: OrderStatus[] = ['pending', 'searching', 'accepted', 'at_store', 'picked_up', 'en_route', 'delivered']
export const stepIndex = (s: OrderStatus) => ORDER.indexOf(s)
export const isActive = (s: OrderStatus) => ['accepted', 'at_store', 'picked_up', 'en_route'].includes(s)
export const isLive = (s: OrderStatus) => ['pending', 'searching', 'accepted', 'at_store', 'picked_up', 'en_route'].includes(s)

export const statusTone = (s: OrderStatus) =>
  s === 'delivered' ? 'success' : s === 'cancelled' ? 'danger' : s === 'pending' ? 'warning' : s === 'searching' ? 'info' : 'ink'

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  unpaid: 'Not paid', processing: 'Awaiting payment', authorized: 'Card authorized (held)',
  capture_pending: 'Charging…', captured: 'Paid', release_pending: 'Releasing hold…', released: 'Not charged (hold released)',
  failed: 'Payment failed', refunded: 'Refunded',
}

/** What the courier does next, by current status. */
export const DRIVER_NEXT: Partial<Record<OrderStatus, { to: OrderStatus; cta: string; hint: string }>> = {
  accepted: { to: 'at_store', cta: "I'm at the store", hint: 'Head to the store to pick up the order.' },
  at_store: { to: 'picked_up', cta: 'Picked up — all items', hint: 'Check every item and substitution note.' },
  picked_up: { to: 'en_route', cta: 'Start delivery', hint: 'Let the customer know you are on the way.' },
  en_route: { to: 'delivered', cta: 'Mark delivered', hint: 'Hand the supplies to the barber.' },
}
