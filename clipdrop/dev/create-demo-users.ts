/**
 * Creates the DEVELOPMENT-ONLY demo accounts:
 *   barber_demo@example.com   (barber, with a saved shop address)
 *   driver_demo@example.com   (driver, onboarded, near the demo stores)
 *   admin_demo@example.com    (admin — role granted server-side, never via signup)
 *
 * Passwords are random per run (or DEMO_PASSWORD if you set it) and are written to
 * .local/demo-credentials.json (gitignored). Nothing is ever committed.
 *
 * Local lite stack:   npm run local:demo-users
 * Hosted DEV project: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *                     npx tsx dev/create-demo-users.ts --hosted --i-understand-this-is-not-production
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { DB_NAME, LOCAL_DIR, adminUrl } from './db'

const DEMO_ADDRESS = {
  label: 'Shop', line1: '455 Edgewood Ave SE', line2: 'Suite 2', city: 'Atlanta', state: 'GA', postal_code: '30312',
  lat: 33.7543, lng: -84.3712, instructions: 'Side door by the barber pole. Ask for chair 2.',
}
const DRIVER_SPOT = { lat: 33.7621, lng: -84.3902 }

const password = () => process.env.DEMO_PASSWORD || `Demo-${randomBytes(9).toString('base64url')}`
const accounts = [
  { email: 'barber_demo@example.com', role: 'barber', full_name: 'Marcus Bell', phone: '(404) 555-0123' },
  { email: 'driver_demo@example.com', role: 'driver', full_name: 'Dana Reyes', phone: '(404) 555-0177' },
  { email: 'admin_demo@example.com', role: 'admin', full_name: 'Avery Admin', phone: '(404) 555-0100' },
] as const

async function local() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? adminUrl(DB_NAME) })
  await client.connect()
  const out: Record<string, string> = {}
  for (const a of accounts) {
    const pw = password()
    out[a.email] = pw
    const existing = await client.query('select id from auth.users where email = $1', [a.email])
    let id: string
    if (existing.rowCount) {
      id = existing.rows[0].id
      await client.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')) where id = $1`, [id, pw])
    } else {
      const r = await client.query(
        `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
         values ($1, extensions.crypt($2, extensions.gen_salt('bf')), $3, now()) returning id`,
        [a.email, pw, JSON.stringify({ signup_role: a.role === 'admin' ? 'barber' : a.role, full_name: a.full_name, phone: a.phone })])
      id = r.rows[0].id
    }
    await client.query('update public.profiles set full_name = $2, phone = $3 where id = $1', [id, a.full_name, a.phone])
    if (a.role === 'admin') {
      await client.query(`insert into public.user_roles (user_id, role) values ($1, 'admin') on conflict do nothing`, [id])
    }
    if (a.role === 'barber') {
      await client.query(`insert into public.addresses (user_id, label, line1, line2, city, state, postal_code, lat, lng, instructions, is_default)
        select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true
        where not exists (select 1 from public.addresses where user_id = $1)`,
        [id, DEMO_ADDRESS.label, DEMO_ADDRESS.line1, DEMO_ADDRESS.line2, DEMO_ADDRESS.city, DEMO_ADDRESS.state,
         DEMO_ADDRESS.postal_code, DEMO_ADDRESS.lat, DEMO_ADDRESS.lng, DEMO_ADDRESS.instructions])
    }
    if (a.role === 'driver') {
      await client.query(`insert into public.driver_profiles (user_id, full_name, phone, vehicle_type, vehicle_description,
          payout_method, payout_email, service_area, service_lat, service_lng, onboarding_complete)
        values ($1, $2, $3, 'car', 'Gray Honda Civic', 'manual', 'driver_demo@example.com', 'Atlanta (in-town)', $4, $5, true)
        on conflict (user_id) do nothing`, [id, a.full_name, a.phone, DRIVER_SPOT.lat, DRIVER_SPOT.lng])
      await client.query(`insert into public.driver_locations (driver_id, lat, lng) values ($1, $2, $3)
        on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now()`,
        [id, DRIVER_SPOT.lat, DRIVER_SPOT.lng])
    }
  }
  await client.end()
  return out
}

async function hosted() {
  if (!process.argv.includes('--i-understand-this-is-not-production')) {
    throw new Error('Refusing: pass --i-understand-this-is-not-production to seed demo users into a hosted DEV project.')
  }
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service role key stays on your machine).')
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(url, key, { auth: { persistSession: false } })
  const out: Record<string, string> = {}
  for (const a of accounts) {
    const pw = password()
    out[a.email] = pw
    const { data: list } = await sb.auth.admin.listUsers({ perPage: 1000 })
    let id = list?.users.find((u) => u.email === a.email)?.id
    if (id) {
      await sb.auth.admin.updateUserById(id, { password: pw })
    } else {
      const { data, error } = await sb.auth.admin.createUser({ email: a.email, password: pw, email_confirm: true,
        user_metadata: { signup_role: a.role === 'admin' ? 'barber' : a.role, full_name: a.full_name, phone: a.phone } })
      if (error) throw error
      id = data.user.id
    }
    if (a.role === 'admin') await sb.from('user_roles').upsert({ user_id: id, role: 'admin' }, { onConflict: 'user_id,role' })
    if (a.role === 'barber') {
      const { count } = await sb.from('addresses').select('id', { count: 'exact', head: true }).eq('user_id', id)
      if (!count) await sb.from('addresses').insert({ user_id: id, ...DEMO_ADDRESS, is_default: true })
    }
    if (a.role === 'driver') {
      await sb.from('driver_profiles').upsert({ user_id: id, full_name: a.full_name, phone: a.phone, vehicle_type: 'car',
        vehicle_description: 'Gray Honda Civic', payout_method: 'manual', payout_email: a.email,
        service_area: 'Atlanta (in-town)', service_lat: DRIVER_SPOT.lat, service_lng: DRIVER_SPOT.lng, onboarding_complete: true })
    }
  }
  return out
}

async function main() {
  const creds = process.argv.includes('--hosted') ? await hosted() : await local()
  mkdirSync(LOCAL_DIR, { recursive: true })
  const file = process.env.DEMO_CREDENTIALS_FILE ?? path.join(LOCAL_DIR, 'demo-credentials.json')
  writeFileSync(file, JSON.stringify(creds, null, 2), { mode: 0o600 })
  console.log('Demo accounts ready (development only). Credentials saved to', path.relative(process.cwd(), file))
  for (const [email, pw] of Object.entries(creds)) console.log(`  ${email.padEnd(26)} ${pw}`)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
