import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const built = join(here, '../out/main/index.js')
if (!existsSync(built)) throw Error('Build the desktop app before running the SHDT scenario.')
const args = process.argv.slice(2)
if (args.length !== 0 && (args.length !== 2 || args[0] !== '--out'))
  throw Error('Usage: shdt-motion.mjs [--out NEW_DIRECTORY]')
const out = args.length ? resolve(args[1]) : mkdtempSync(join(tmpdir(), 'pixelsky-shdt-evidence-'))
if (args.length) mkdirSync(out) // Refuse to overwrite other runs.
const scratch = mkdtempSync(join(tmpdir(), 'pixelsky-shdt-profile-'))
const env = { ...process.env, PIXELSKY_SHDT_DIR: scratch, PIXELSKY_SHDT_OUT: out, PIXELSKY_SHDT_NODE: process.execPath }
for (const key of [
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_RENDERER_URL',
  'PIXELSKY_CAPTURE',
  'PIXELSKY_DEBUG_PORT',
  'PIXELSKY_DEMO',
])
  delete env[key]
try {
  const electron = createRequire(import.meta.url)('electron')
  const result = spawnSync(electron, [join(here, 'shdt-motion.cjs')], { env, stdio: 'inherit', timeout: 90_000 })
  console.log('SHDT evidence:', out)
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  // Only remove the exact directory this invocation created; preserve evidence separately.
  rmSync(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
}
