import { defineConfig } from '@playwright/test'

// Runs the built app and API on their own port with a throwaway database. Needs `npm run build` first.
export default defineConfig({
  testDir: 'e2e', timeout: 60_000, expect: { timeout: 15_000 }, workers: 3, fullyParallel: true, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:8099', channel: 'chrome', trace: 'retain-on-failure' },
  webServer: [{ command: 'node e2e/groq-stub.mjs', url: 'http://127.0.0.1:8098', reuseExistingServer: false }, {
    command: 'npm start', url: 'http://127.0.0.1:8099/api/health', timeout: 60_000, reuseExistingServer: false,
    env: { PORT: '8099', DB_FILE: ':memory:', SECRET_KEY: 'e2e-only', ADMIN_KEY: 'e2e-admin', LIVE_CHECKS: 'off', GROQ_API_KEY: 'stub', GROQ_BASE_URL: 'http://127.0.0.1:8098' },
  }],
})
