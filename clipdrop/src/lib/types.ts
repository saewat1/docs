export type Role = 'barber' | 'driver' | 'admin'
export type OrderStatus = 'pending' | 'searching' | 'accepted' | 'at_store' | 'picked_up' | 'en_route' | 'delivered' | 'cancelled'
export type Speed = 'standard' | 'rush'
export type PaymentStatus = 'unpaid' | 'processing' | 'authorized' | 'capture_pending' | 'captured' | 'release_pending' | 'released' | 'failed' | 'refunded'
export type Category = 'clippers' | 'guards' | 'razors' | 'disinfectant' | 'capes' | 'gloves' | 'enhancements' | 'combs' | 'brushes'

export interface Membership {
  is_active: boolean; price_cents: number; status: string | null; current_period_end: string | null
  cancel_at_period_end: boolean; canceled_at: string | null
}
export interface DriverProfile {
  user_id: string; full_name: string; phone: string; vehicle_type: string; vehicle_description: string | null
  payout_method: 'manual' | 'stripe_connect'; payout_email: string | null; service_area: string
  service_lat: number | null; service_lng: number | null; onboarding_complete: boolean; is_online: boolean
}
export interface Me {
  id: string; email: string; full_name: string | null; phone: string | null; roles: Role[]
  membership: Membership; driver: DriverProfile | null; unread_notifications: number
}
export interface StoreHours { day_of_week: number; open_time: string; close_time: string }
export interface Store {
  id: string; name: string; address_line: string; city: string; state: string; postal_code: string
  lat: number; lng: number; phone: string | null; image_url: string | null; timezone: string; is_active: boolean
  is_open: boolean; distance_km: number | null; hours: StoreHours[]; product_count: number
}
export interface Product {
  id: string; name: string; brand: string; category: Category; description: string; image_url: string | null
  price_cents: number | null; stock_qty: number; carried: boolean; available: boolean
}
export interface ProductDetail extends Product {
  other_stores: { store_id: string; store_name: string; price_cents: number; is_open: boolean }[]
}
export interface Address {
  id: string; label: string; line1: string; line2: string | null; city: string; state: string; postal_code: string
  lat: number; lng: number; instructions: string | null; is_default: boolean
}
export interface QuoteLine {
  product_id: string; name: string; brand: string; image_url: string | null; unit_price_cents: number
  quantity: number; line_total_cents: number; substitution_note: string | null
}
export interface QuoteIssue { product_id: string; name: string; issue: 'not_carried' | 'sold_out' | 'insufficient_stock'; available_qty: number }
export interface Quote {
  lines: QuoteLine[]; issues: QuoteIssue[]; is_priority_member: boolean; speed: Speed
  subtotal_cents: number; delivery_fee_list_cents: number; delivery_fee_cents: number; delivery_fee_waived: boolean
  rush_fee_cents: number; tax_rate_bps: number; tax_cents: number; total_cents: number; priority_tier: number; store_open: boolean
}
export interface OrderSummary {
  id: string; order_number: number; status: OrderStatus; status_label: string; speed: Speed; total_cents: number
  payment_status: PaymentStatus; is_priority_member: boolean; created_at: string; delivered_at: string | null
  store: { id: string; name: string; image_url: string | null }; item_count: number; items_preview: string | null
  customer_email?: string; driver_name?: string | null; priority_tier?: number; flagged?: boolean; flag_reason?: string | null
  dispatch_note?: string | null
}
export interface ChatAccess { can_read: boolean; can_send: boolean; role: 'customer' | 'driver' | 'admin' | null; reason: string | null }
export interface OrderItem {
  id: string; product_id: string | null; name: string; brand: string; image_url: string | null
  unit_price_cents: number; quantity: number; line_total_cents: number; substitution_note: string | null
}
export interface OrderEvent { to_status: OrderStatus; label: string; actor_kind: string; note: string | null; created_at: string }
export interface OrderDetail {
  id: string; order_number: number; viewer: 'customer' | 'driver' | 'admin'; status: OrderStatus; status_label: string
  speed: Speed; is_priority_member: boolean; priority_tier: number | null
  created_at: string; paid_at: string | null; accepted_at: string | null; at_store_at: string | null
  picked_up_at: string | null; en_route_at: string | null; delivered_at: string | null; cancelled_at: string | null
  cancel_reason: string | null; notes: string | null
  store: { id: string; name: string; address_line: string; city: string; state: string; postal_code: string; lat: number; lng: number; phone: string | null; image_url: string | null }
  delivery_address: { label: string; line1: string; line2: string | null; city: string; state: string; postal_code: string; instructions: string | null }
  delivery_lat: number; delivery_lng: number
  items: OrderItem[]
  pricing: null | { subtotal_cents: number; delivery_fee_cents: number; delivery_fee_waived: boolean; rush_fee_cents: number; tax_rate_bps: number; tax_cents: number; total_cents: number }
  payment_status: PaymentStatus | null; payment_error: string | null; stripe_payment_intent_id: string | null
  flagged: boolean | null; flag_reason: string | null
  events: OrderEvent[]
  dispatch: null | { note: string | null; round: number; radius_km: number | null; searching_since: string | null; live_offers: number }
  driver: null | { id?: string; first_name?: string | null; full_name?: string; vehicle_type: string; vehicle_description: string | null; phone: string | null }
  driver_location: null | { lat: number; lng: number; heading: number | null; updated_at: string; stale: boolean }
  eta: null | { minutes: number; estimated: true; location_stale: boolean | null }
  customer: null | { id?: string; full_name?: string | null; first_name?: string | null; email?: string; phone: string | null }
  earnings: null | { base_cents: number; rush_bonus_cents: number; tip_cents: number; recorded: number }
  tip: null | { amount_cents: number; status: 'pending' | 'confirmed' | 'failed'; confirmed_at: string | null }
  can_cancel: boolean; can_tip: boolean; chat: ChatAccess
}
export interface ChatMessage { id: string; order_id: string; sender_id: string; sender_kind: 'customer' | 'driver' | 'admin'; body: string; client_id: string; created_at: string }
export interface ChatList { access: ChatAccess; messages: ChatMessage[]; unread: number }
export interface Notification { id: string; kind: string; title: string; body: string; order_id: string | null; link: string | null; read_at: string | null; created_at: string }
export interface Offer {
  offer_id: string; order_id: string; order_number: number; expires_at: string; seconds_left: number; speed: Speed
  is_priority_member: boolean; payout_estimate_cents: number; pickup_distance_km: number; delivery_distance_km: number
  store: { name: string; address_line: string; city: string; lat: number; lng: number }
  dropoff_area: { city: string; postal_code: string }; item_count: number
}
export interface EarningsSummary {
  today_cents: number; week_cents: number; all_time_cents: number; tips_cents: number; unpaid_cents: number; deliveries: number
  pay_terms: { base_cents: number; rush_bonus_cents: number; demo_defaults: boolean }
  recent: { order_id: string; order_number: number; delivered_at: string | null; speed: Speed; base_cents: number | null; rush_bonus_cents: number | null; tip_cents: number | null; total_cents: number; paid_out: boolean }[]
}
export interface Payout { id: string; amount_cents: number; status: 'pending' | 'paid' | 'void'; method: string; reference: string | null; created_at: string; paid_at: string | null; earning_count: number }
export interface ConnectStatus { has_account: boolean; payouts_enabled: boolean; details_submitted: boolean; requirements_due: number; disabled_reason: string | null; updated_at: string | null }
export interface PublicSettings { delivery_fee_cents: number; rush_fee_cents: number; tax_rate_bps: number; membership_price_cents: number; location_stale_seconds: number; offer_timeout_seconds: number; values_are_demo_defaults: boolean }
export type PaymentInit =
  | { mode: 'demo'; payment_intent_id: string; amount_cents: number }
  | { mode: 'stripe'; payment_intent_id: string; client_secret: string; customer_session_client_secret: string | null; amount_cents: number }
