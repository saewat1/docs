#!/usr/bin/env node
// End-to-end: barber orders → courier accepts and delivers → barber tips → admin sees it.
// Runs against the local lite stack (Postgres + dev/server.ts + Vite) with simulated payments.
//
//   npm run local:db && npm run local:demo-users   # once
//   npm run test:e2e
//
// Uses the globally installed Playwright + Chromium. Screenshots land in tests/e2e/screenshots/.
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SHOTS = path.join(ROOT, 'tests/e2e/screenshots')
// Isolated stack: its own database, ports and credentials, so it never touches the demo data
// or collides with a running `npm run local`.
const E2E_DB = 'clipdrop_e2e', API_PORT = 54331, WEB_PORT = 5174
const APP = `http://127.0.0.1:${WEB_PORT}`
const API = `http://127.0.0.1:${API_PORT}`
const CREDS_FILE = path.join(ROOT, '.local/e2e-credentials.json')
const STACK_ENV = { LOCAL_DB_NAME: E2E_DB, LOCAL_API_PORT: String(API_PORT), APP_URL: APP, SKIP_VITE_ENV: '1' }
fs.mkdirSync(SHOTS, { recursive: true })
let creds = {}
const BARBER = 'barber_demo@example.com', DRIVER = 'driver_demo@example.com', ADMIN = 'admin_demo@example.com'
const BARBER_GEO = { latitude: 33.7543, longitude: -84.3712 }
const DRIVER_GEO = { latitude: 33.7621, longitude: -84.3902 }

const procs = []
async function up(url) { try { const r = await fetch(url); return r.status < 500 } catch { return false } }
async function ensure(name, url, cmd, args, env = {}) {
  if (await up(url)) { console.log(`· ${name} already running`); return }
  const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  p.stdout.on('data', () => {}); p.stderr.on('data', (d) => process.env.E2E_VERBOSE && process.stderr.write(`[${name}] ${d}`))
  procs.push(p)
  for (let i = 0; i < 60; i++) { if (await up(url)) { console.log(`· started ${name}`); return } await new Promise((r) => setTimeout(r, 500)) }
  throw new Error(`${name} did not start`)
}
// Kill whole process groups: npx → tsx/vite children would otherwise outlive us.
const cleanup = () => { for (const p of procs) { try { process.kill(-p.pid, 'SIGTERM') } catch {} } procs.length = 0 }
process.on('exit', cleanup)

const consoleErrors = []
const pages = {}
function watch(page, who) {
  pages[who] = page
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${who}] ${m.text()}`) })
  page.on('pageerror', (e) => consoleErrors.push(`[${who}] pageerror: ${e.message}`))
}
const step = (s) => console.log(`\n▶ ${s}`)
const ok = (s) => console.log(`  ✓ ${s}`)
async function shot(page, name) { await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); ok(`screenshot ${name}.png`) }
async function noHorizontalOverflow(page, label) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (over > 1) throw new Error(`${label}: horizontal overflow of ${over}px`)
  ok(`${label}: no horizontal overflow`)
}
async function login(page, email) {
  await page.goto(`${APP}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(creds[email])
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 })
  ok(`${email} logged in → ${new URL(page.url()).pathname}`)
}

async function main() {
  step('Fresh E2E database + demo accounts')
  const run = (args, env = {}) => { const r = spawnSync('npx', args, { cwd: ROOT, env: { ...process.env, ...STACK_ENV, ...env }, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${args.join(' ')} failed:\n${r.stderr || r.stdout}`) }
  run(['tsx', 'dev/db.ts', 'reset'])
  run(['tsx', 'dev/create-demo-users.ts'], { DEMO_CREDENTIALS_FILE: CREDS_FILE, DEMO_PASSWORD: '' })
  creds = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8'))
  ok(`database ${E2E_DB} rebuilt with seed; ${Object.keys(creds).length} demo accounts`)
  await ensure('api', `${API}/auth/v1/settings`, 'npx', ['tsx', 'dev/server.ts'], { ...STACK_ENV, DISPATCH_INTERVAL_MS: '2000', PAYMENTS_INTERVAL_MS: '2000' })
  await ensure('web', APP, 'npx', ['vite', '--port', String(WEB_PORT), '--strictPort'], { VITE_MAP_TILE_URL: 'none', VITE_SUPABASE_URL: API })

  const browser = await chromium.launch()
  const phone = devices['iPhone 13']
  const barberCtx = await browser.newContext({ ...phone, geolocation: BARBER_GEO, permissions: ['geolocation'] })
  const driverCtx = await browser.newContext({ ...devices['Pixel 7'], geolocation: DRIVER_GEO, permissions: ['geolocation'] })
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const barber = await barberCtx.newPage(); watch(barber, 'barber')
  const driver = await driverCtx.newPage(); watch(driver, 'driver')
  const admin = await adminCtx.newPage(); watch(admin, 'admin')

  step('Welcome + auth (mobile)')
  await barber.goto(`${APP}/welcome`)
  await barber.getByRole('img', { name: /courier/i }).waitFor()
  await noHorizontalOverflow(barber, 'welcome')
  await shot(barber, 'mobile-01-welcome')
  await login(barber, BARBER)
  await login(driver, DRIVER)
  await login(admin, ADMIN)

  step('Security: barber cannot open admin, admin RPC refused server-side')
  await barber.goto(`${APP}/admin`)
  await barber.waitForURL((u) => !u.pathname.startsWith('/admin'))
  ok(`barber redirected away from /admin → ${new URL(barber.url()).pathname}`)
  const denied = await barber.evaluate(async (api) => {
    const raw = localStorage.getItem('clipdrop.auth'); const token = JSON.parse(raw).access_token
    const r = await fetch(`${api}/rest/v1/rpc/admin_list_users`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, apikey: 'x' }, body: '{}' })
    return r.status
  }, API)
  if (denied !== 403) throw new Error(`admin RPC as barber returned ${denied}`)
  ok('admin_list_users as barber → 403')

  step('Courier goes online and shares location')
  await driver.goto(`${APP}/driver`)
  const online = driver.getByRole('switch', { name: 'Online' })
  if ((await online.getAttribute('aria-checked')) !== 'true') await online.click()
  await driver.getByText(/Location shared/).waitFor({ timeout: 20_000 })
  ok('courier online, location shared')
  await shot(driver, 'mobile-10-driver-online')

  step('Barber picks nearest store, adds items, checks out with Rush')
  await barber.goto(`${APP}/stores`)
  await barber.getByRole('button', { name: /Use nearest open store/ }).click()
  await barber.waitForURL('**/shop')
  const addButtons = barber.getByRole('button', { name: /^Add .* to cart$/ })
  await addButtons.first().waitFor()
  await addButtons.nth(0).click()
  await addButtons.nth(1).click() // nth(0) became a stepper, so this is the next product
  await noHorizontalOverflow(barber, 'shop')
  await shot(barber, 'mobile-02-shop')
  await barber.goto(`${APP}/cart`)
  await barber.getByPlaceholder('Substitution note (optional)').first().fill('Any 2" blade is fine')
  await shot(barber, 'mobile-03-cart')
  await barber.getByRole('link', { name: 'Checkout' }).click()
  await barber.waitForURL('**/checkout')
  await barber.getByRole('radio', { name: /Rush/ }).click()
  const place = barber.getByRole('button', { name: /^Place order · \$/ })
  await place.waitFor()
  await barber.waitForFunction(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.startsWith('Place order · $'))
    return b && !b.disabled
  }, null, { timeout: 15_000 })
  await shot(barber, 'mobile-04-checkout')
  await place.click()
  await barber.getByRole('dialog', { name: 'Payment' }).waitFor()
  await barber.getByRole('button', { name: /^Pay \$/ }).click()
  await barber.waitForURL(/\/orders\/[0-9a-f-]{36}$/, { timeout: 20_000 })
  const orderId = barber.url().split('/').pop()
  ok(`order placed and paid (demo) → ${orderId}`)

  step('Chat: member-only before acceptance — demo barber is not a member, so chat opens on acceptance')
  await barber.getByText(/Finding|courier/i).first().waitFor()
  await barber.getByRole('heading', { name: /Order #/ }).waitFor()
  await shot(barber, 'mobile-05-order-searching')

  step('Courier receives the offer and accepts')
  await driver.goto(`${APP}/driver`)
  const accept = driver.getByRole('button', { name: 'Accept' })
  await accept.first().waitFor({ timeout: 30_000 })
  await shot(driver, 'mobile-11-driver-offer')
  await accept.first().click()
  await driver.waitForURL('**/driver/active')
  ok('offer accepted')

  step('Chat both ways')
  await barber.reload()
  await barber.getByRole('button', { name: "I'm in chair 2" }).click({ timeout: 20_000 })
  await driver.getByText("I'm in chair 2").waitFor({ timeout: 20_000 })
  ok('courier received barber quick message')
  await driver.getByPlaceholder('Type a message…').fill('Got it — heading to the store now')
  await driver.getByRole('button', { name: 'Send message' }).click()
  await barber.getByText('Got it — heading to the store now').waitFor({ timeout: 20_000 })
  ok('barber received courier message')

  step('Courier walks the delivery steps')
  // Step buttons live in the sticky action bar (the chat has a quick message with the same words).
  const stepBtn = (name) => driver.locator('div.fixed').getByRole('button', { name, exact: true })
  await stepBtn("I'm at the store").click()
  const items = driver.locator('button[aria-pressed]')
  await items.first().waitFor()
  const n = await items.count()
  for (let i = 0; i < n; i++) await items.nth(i).click()
  await shot(driver, 'mobile-12-driver-at-store')
  await stepBtn('Picked up — all items').click()
  await stepBtn('Start delivery').click()
  await barber.reload()
  await barber.getByText(/estimate/i).first().waitFor({ timeout: 20_000 })
  await noHorizontalOverflow(barber, 'order tracking')
  await shot(barber, 'mobile-06-order-en-route')
  await stepBtn('Mark delivered').click()
  await driver.getByText('No active delivery').waitFor({ timeout: 20_000 })
  ok('delivered')

  step('Barber tips $5 (100% to courier), chat becomes read-only for non-members')
  await barber.reload()
  await barber.getByRole('radio', { name: '$5' }).click({ timeout: 20_000 })
  await barber.getByRole('button', { name: /^Tip \$5\.00$/ }).click()
  await barber.getByRole('button', { name: /^Send \$5\.00 tip$/ }).click()
  await barber.getByText(/Thanks! Your tip/).waitFor()
  await barber.waitForTimeout(800)
  if (await barber.getByPlaceholder('Type a message…').count()) throw new Error('chat should be read-only after delivery for non-members')
  ok('chat input hidden after delivery')
  await shot(barber, 'mobile-07-delivered-tipped')
  await barber.goto(`${APP}/orders/${orderId}/receipt`)
  await barber.getByText("Courier tip (charged separately)").waitFor({ timeout: 15_000 })
  await shot(barber, 'mobile-08-receipt')

  step('Courier earnings include base + rush bonus + tip')
  await driver.goto(`${APP}/driver/earnings`)
  await driver.getByText(/tip \$5\.00/).waitFor({ timeout: 20_000 })
  ok('tip credited to courier')
  await shot(driver, 'mobile-13-driver-earnings')

  step('Admin (desktop): overview, order detail, payouts')
  await admin.goto(`${APP}/admin`)
  await admin.getByText('Right now').waitFor()
  await shot(admin, 'desktop-20-admin-overview')
  await admin.goto(`${APP}/admin/orders/${orderId}`)
  await admin.getByText(/Delivered/).first().waitFor()
  await shot(admin, 'desktop-21-admin-order')
  await admin.goto(`${APP}/admin/payouts`)
  await admin.getByRole('button', { name: 'Create payout' }).first().waitFor()
  await shot(admin, 'desktop-22-admin-payouts')
  for (const p of ['orders', 'stores', 'catalog', 'users', 'subscriptions', 'settings']) {
    await admin.goto(`${APP}/admin/${p}`)
    await admin.locator('h1').first().waitFor()
    await noHorizontalOverflow(admin, `admin/${p}`)
  }
  await shot(admin, 'desktop-23-admin-settings')

  step('Desktop barber layout')
  const deskBarber = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, geolocation: BARBER_GEO, permissions: ['geolocation'] })).newPage()
  watch(deskBarber, 'barber-desktop')
  await login(deskBarber, BARBER)
  await deskBarber.goto(`${APP}/shop`)
  await deskBarber.waitForTimeout(500)
  await shot(deskBarber, 'desktop-24-barber-shop')
  await deskBarber.goto(`${APP}/orders/${orderId}`)
  await deskBarber.getByText(/Delivered/).first().waitFor()
  await shot(deskBarber, 'desktop-25-barber-order')

  step('Narrow phone (320px) has no overflow')
  const tiny = await (await browser.newContext({ viewport: { width: 320, height: 640 }, geolocation: BARBER_GEO, permissions: ['geolocation'] })).newPage()
  watch(tiny, 'barber-320')
  await login(tiny, BARBER)
  for (const p of ['/home', '/shop', '/cart', '/orders', `/orders/${orderId}`, '/membership', '/account']) {
    await tiny.goto(`${APP}${p}`); await tiny.waitForTimeout(600); await noHorizontalOverflow(tiny, `320px ${p}`)
  }

  await browser.close()
  const relevant = consoleErrors.filter((e) => !/Failed to load resource: the server responded with a status of 4\d\d/.test(e))
  console.log(`\nConsole errors: ${relevant.length}`)
  relevant.forEach((e) => console.log('  ✗ ' + e))
  if (relevant.length) process.exitCode = 1
  else console.log('\nE2E PASSED')
}

main().catch(async (e) => {
  console.error('\nE2E FAILED:', e.message); console.error(consoleErrors.join('\n')); process.exitCode = 1
  for (const [who, pg] of Object.entries(pages)) { try { await pg.screenshot({ path: path.join(SHOTS, `FAIL-${who}.png`), fullPage: true }) } catch {} }
}).finally(() => { cleanup(); setTimeout(() => process.exit(), 500) })
