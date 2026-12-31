// Operator tasks. Needs ADMIN_KEY, from the environment or server/.env.production.
//   node scripts/admin.mjs set-role someone@example.org admin
//   node scripts/admin.mjs reset-link someone@example.org
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const file = join(import.meta.dirname, '../server/.env.production')
if (!process.env.ADMIN_KEY && existsSync(file)) process.loadEnvFile(file)
const [cmd, email, role] = process.argv.slice(2), site = process.env.SITE ?? 'https://job-scam-tracker.amitkumawat96100.workers.dev'
const body = { 'set-role': { action: 'role', email, role }, 'reset-link': { action: 'reset', email } }[cmd]
if (!body || !email || !process.env.ADMIN_KEY) { console.error('Use: node scripts/admin.mjs set-role EMAIL user|moderator|admin   or   reset-link EMAIL. ADMIN_KEY must be set.'); process.exit(2) }
const r = await fetch(`${site}/api/operator`, { method: 'POST', headers: { 'X-Vouchline': '1', 'X-Admin-Key': process.env.ADMIN_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const out = await r.json()
console.log(r.ok ? out.link ?? `${email} is now ${out.role}. Reload the site.` : out.detail)
process.exitCode = r.ok ? 0 : 1
