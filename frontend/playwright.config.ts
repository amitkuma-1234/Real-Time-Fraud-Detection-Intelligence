import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig } from '@playwright/test'

// Runs the built app on its own port with a throwaway database. Needs `npm run build` first.
const backend = resolve(import.meta.dirname, '../backend')
const py = join(backend, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
process.env.E2E_DB ??= `sqlite:///${join(mkdtempSync(join(tmpdir(), 'vouchline-e2e-')), 'e2e.db').replaceAll('\\', '/')}`

export default defineConfig({
  testDir: 'e2e', timeout: 45_000, expect: { timeout: 15_000 }, workers: 3, fullyParallel: true, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:8099', channel: 'chrome', trace: 'retain-on-failure' },
  webServer: [{ command: 'node e2e/groq-stub.mjs', url: 'http://127.0.0.1:8098', reuseExistingServer: false }, {
    command: `"${py}" -m alembic upgrade head && "${py}" -m uvicorn app.main:app --port 8099`, cwd: backend, url: 'http://127.0.0.1:8099/api/health', timeout: 60_000, reuseExistingServer: false,
    env: { VOUCHLINE_ENV: 'test', VOUCHLINE_SECRET_KEY: 'e2e-only', VOUCHLINE_DATABASE_URL: process.env.E2E_DB, VOUCHLINE_LIVE_CHECKS: 'false', VOUCHLINE_LLM_PROVIDER: 'groq', VOUCHLINE_LLM_MODEL: '', VOUCHLINE_GROQ_API_KEY: 'stub', VOUCHLINE_GROQ_BASE_URL: 'http://127.0.0.1:8098', VOUCHLINE_ALLOWED_ORIGINS: 'http://127.0.0.1:8099' },
  }],
})
