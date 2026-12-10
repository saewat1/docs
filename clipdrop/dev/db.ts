/**
 * Local "lite stack" database manager (no Docker needed).
 *
 *   npm run local:db         start Postgres (creating + migrating + seeding on first run)
 *   npm run local:db:reset   drop the local database and rebuild it from migrations + seed
 *   npm run local:db:stop    stop the local Postgres server
 *
 * Uses a private cluster in .local/pgdata on port 54329 (override LOCAL_PG_PORT).
 * If you have Docker, `supabase start` is the closer-to-production alternative.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs'
import { createECDH, randomBytes } from 'node:crypto'
import path from 'node:path'
import pg from 'pg'
import { SignJWT } from 'jose'

export const ROOT = path.resolve(import.meta.dirname, '..')
export const LOCAL_DIR = path.join(ROOT, '.local')
export const PG_PORT = Number(process.env.LOCAL_PG_PORT ?? 54329)
export const API_PORT = Number(process.env.LOCAL_API_PORT ?? 54321)
export const DB_NAME = process.env.LOCAL_DB_NAME ?? 'clipdrop'
const DATA_DIR = path.join(LOCAL_DIR, 'pgdata')
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0

export const adminUrl = (db = 'postgres') => `postgres://postgres@127.0.0.1:${PG_PORT}/${db}`

function pgBin(name: string): string {
  if (process.env.LOCAL_PG_BIN) return path.join(process.env.LOCAL_PG_BIN, name)
  try {
    const dir = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim()
    if (existsSync(path.join(dir, name))) return path.join(dir, name)
  } catch { /* fall through */ }
  for (const v of ['17', '16', '15']) {
    const p = `/usr/lib/postgresql/${v}/bin/${name}`
    if (existsSync(p)) return p
  }
  return name
}

/** Postgres refuses to run as root; in containers we run it as the `postgres` OS user. */
function runPg(bin: string, args: string[]) {
  const quoted = [pgBin(bin), ...args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ')
  if (IS_ROOT) execFileSync('su', ['postgres', '-s', '/bin/sh', '-c', quoted], { stdio: 'inherit' })
  else execFileSync('/bin/sh', ['-c', quoted], { stdio: 'inherit' })
}

function isRunning(): boolean {
  try {
    execFileSync(pgBin('pg_isready'), ['-h', '127.0.0.1', '-p', String(PG_PORT)], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export async function ensureServer() {
  mkdirSync(LOCAL_DIR, { recursive: true })
  if (isRunning()) return
  if (!existsSync(path.join(DATA_DIR, 'PG_VERSION'))) {
    mkdirSync(DATA_DIR, { recursive: true })
    if (IS_ROOT) execFileSync('chown', ['-R', 'postgres', DATA_DIR])
    if (IS_ROOT) chmodSync(LOCAL_DIR, 0o755)
    runPg('initdb', ['-D', DATA_DIR, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-instructions'])
  }
  const logFile = path.join(IS_ROOT ? '/tmp' : LOCAL_DIR, `clipdrop-pg-${PG_PORT}.log`)
  runPg('pg_ctl', ['-D', DATA_DIR, '-l', logFile, '-w', '-o',
    `-p ${PG_PORT} -k /tmp -c listen_addresses=127.0.0.1 -c timezone=UTC -c max_connections=200`, 'start'])
}

export async function applySql(client: pg.Client, file: string) {
  const sql = readFileSync(file, 'utf8')
  try {
    await client.query(sql)
  } catch (err) {
    const e = err as Error & { position?: string }
    let where = ''
    if (e.position) {
      const pos = Number(e.position)
      const line = sql.slice(0, pos).split('\n').length
      where = ` (line ${line}: ${sql.split('\n')[line - 1]?.trim()})`
    }
    throw new Error(`${path.relative(ROOT, file)}: ${e.message}${where}`)
  }
}

export function migrationFiles(): string[] {
  const dir = path.join(ROOT, 'supabase', 'migrations')
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => path.join(dir, f))
}

/** Creates `db` from scratch: Supabase-compat bootstrap, every migration, then (optionally) the demo seed. */
export async function buildDatabase(db: string, { seed = true, quiet = false } = {}) {
  const admin = new pg.Client({ connectionString: adminUrl() })
  await admin.connect()
  await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [db])
  await admin.query(`drop database if exists "${db}"`)
  await admin.query(`create database "${db}"`)
  await admin.end()

  const client = new pg.Client({ connectionString: adminUrl(db) })
  await client.connect()
  await client.query('set client_min_messages = warning')
  await applySql(client, path.join(ROOT, 'dev', 'bootstrap.sql'))
  for (const f of migrationFiles()) {
    if (!quiet) console.log(`  applying ${path.basename(f)}`)
    await applySql(client, f)
  }
  if (seed) {
    if (!quiet) console.log('  applying seed.sql (demo data)')
    await applySql(client, path.join(ROOT, 'supabase', 'seed.sql'))
  }
  await client.end()
}

async function databaseExists(db: string) {
  const c = new pg.Client({ connectionString: adminUrl() })
  await c.connect()
  const r = await c.query('select 1 from pg_database where datname = $1', [db])
  await c.end()
  return r.rowCount === 1
}

export function jwtSecret(): string {
  mkdirSync(LOCAL_DIR, { recursive: true })
  const f = path.join(LOCAL_DIR, 'jwt-secret')
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 })
  return readFileSync(f, 'utf8').trim()
}

/** Local-only VAPID key pair for Web Push (production keys live in the Supabase secret store). */
export function vapidKeys(): { publicKey: string; privateKey: string } {
  mkdirSync(LOCAL_DIR, { recursive: true })
  const f = path.join(LOCAL_DIR, 'vapid.json')
  if (!existsSync(f)) {
    const ecdh = createECDH('prime256v1')
    ecdh.generateKeys()
    writeFileSync(f, JSON.stringify({
      publicKey: ecdh.getPublicKey().toString('base64url'),
      privateKey: ecdh.getPrivateKey().toString('base64url'),
    }), { mode: 0o600 })
  }
  return JSON.parse(readFileSync(f, 'utf8'))
}

export async function signKey(role: 'anon' | 'service_role') {
  return new SignJWT({ role, iss: 'clipdrop-local' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime('10y')
    .sign(new TextEncoder().encode(jwtSecret()))
}

/** Writes Vite env for the lite stack unless the developer already has their own. */
async function writeViteEnv() {
  const file = path.join(ROOT, '.env.development.local')
  if (existsSync(file) && !readFileSync(file, 'utf8').includes('# generated by dev/db.ts')) {
    console.log('  .env.development.local exists and was not generated by us — leaving it alone.')
    return
  }
  writeFileSync(file, [
    '# generated by dev/db.ts for the local lite stack — safe to delete',
    `VITE_SUPABASE_URL=http://127.0.0.1:${API_PORT}`,
    `VITE_SUPABASE_ANON_KEY=${await signKey('anon')}`,
    'VITE_REALTIME=off',
    'VITE_LOCAL_STACK=true',
    `VITE_VAPID_PUBLIC_KEY=${vapidKeys().publicKey}`,
    '',
  ].join('\n'))
}

async function main() {
  const cmd = process.argv[2] ?? 'start'
  if (cmd === 'stop') {
    if (isRunning()) runPg('pg_ctl', ['-D', DATA_DIR, '-m', 'fast', 'stop'])
    return
  }
  await ensureServer()
  if (cmd === 'reset' || !(await databaseExists(DB_NAME))) {
    console.log(`Building local database "${DB_NAME}"…`)
    await buildDatabase(DB_NAME)
    console.log('Done. Create demo accounts with: npm run local:demo-users')
  }
  if (!process.env.SKIP_VITE_ENV) await writeViteEnv()
  console.log(`Postgres ready on 127.0.0.1:${PG_PORT} (db ${DB_NAME}).`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
