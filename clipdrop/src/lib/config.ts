const env = import.meta.env

export const config = {
  supabaseUrl: env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY as string | undefined,
  stripePublishableKey: (env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined) || undefined,
  realtime: (env.VITE_REALTIME ?? 'on') !== 'off',
  localStack: env.VITE_LOCAL_STACK === 'true',
  /** Public half of the Web Push (VAPID) key pair. Safe to expose; the private half is a server secret. */
  vapidPublicKey: (env.VITE_VAPID_PUBLIC_KEY as string | undefined) || undefined,
  mapTileUrl: (env.VITE_MAP_TILE_URL as string | undefined) ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  mapAttribution: (env.VITE_MAP_ATTRIBUTION as string | undefined) ?? '&copy; OpenStreetMap contributors',
}

export const isConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey)
/** How often to poll live views. Realtime pushes updates instantly; polling is the safety net. */
export const LIVE_POLL_MS = config.realtime ? 15_000 : 4_000
