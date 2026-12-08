import { buildDatabase, ensureServer } from '../../dev/db'

export const TEMPLATE_DB = 'clipdrop_test_template'

/** Builds a template database from the real migrations (no demo seed) once per test run. */
export default async function setup() {
  await ensureServer()
  await buildDatabase(TEMPLATE_DB, { seed: false, quiet: true })
}
