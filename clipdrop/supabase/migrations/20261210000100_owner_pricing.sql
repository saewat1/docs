-- Pricing and courier pay chosen by the ClipDrop owner (Dec 2026).
-- Admins can change these later in Admin → Fees & settings (every change is audited).
update public.platform_settings set
  delivery_fee_cents      = 499,   -- $4.99 per order (waived for Priority Members)
  rush_fee_cents          = 699,   -- $6.99 Rush fee (members pay it too)
  tax_rate_bps            = 890,   -- 8.9% (Atlanta, GA combined rate) — confirm with your accountant per location
  driver_base_pay_cents   = 700,   -- $7.00 per delivery to the courier
  driver_rush_bonus_cents = 300,   -- +$3.00 on Rush deliveries
  values_are_demo_defaults = false,
  updated_at = now()
where id;
