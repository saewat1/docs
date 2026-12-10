const env = import.meta.env

export const config = {
  supabaseUrl: env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY as string | undefined,
  stripePublishableKey: (env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined) || undefined,
  realtime: (env.VITE_REALTIME ?? 'on') !== 'off',
  localStack: env.VITE_LOCAL_STACK === 'true',
  /** Public half of the Web Push (VAPID) key pair. Safe to expose; the private half is a server secret. */
  vapidPublicKey: (env.VITE_VAPID_PUBLIC_KEY as string | undefined) || undefined,
  ...mapTiles(),
}

/**
 * Map tiles. Pick ONE:
 *   VITE_MAPTILER_KEY  → MapTiler streets (free tier available)
 *   VITE_MAPBOX_TOKEN  → Mapbox streets (public "pk." token)
 *   VITE_MAP_TILE_URL (+ VITE_MAP_ATTRIBUTION) → any raster XYZ provider
 * With none set, OpenStreetMap's community tiles are used — fine for development, but their
 * usage policy does not allow an app's production traffic. Browser map keys are public by design:
 * restrict them to your domain in the provider's dashboard.
 */
function mapTiles(): { mapTileUrl: string; mapAttribution: string; mapProvider: 'maptiler' | 'mapbox' | 'custom' | 'osm-dev' } {
  const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  const maptiler = env.VITE_MAPTILER_KEY as string | undefined
  const mapbox = env.VITE_MAPBOX_TOKEN as string | undefined
  const custom = env.VITE_MAP_TILE_URL as string | undefined
  if (maptiler) return { mapProvider: 'maptiler', mapTileUrl: `https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=${encodeURIComponent(maptiler)}`,
    mapAttribution: `&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> ${osm}` }
  if (mapbox) return { mapProvider: 'mapbox', mapTileUrl: `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(mapbox)}`,
    mapAttribution: `&copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> ${osm}` }
  if (custom) return { mapProvider: 'custom', mapTileUrl: custom, mapAttribution: (env.VITE_MAP_ATTRIBUTION as string | undefined) ?? osm }
  return { mapProvider: 'osm-dev', mapTileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', mapAttribution: osm }
}

export const isConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey)
/** How often to poll live views. Realtime pushes updates instantly; polling is the safety net. */
export const LIVE_POLL_MS = config.realtime ? 15_000 : 4_000
