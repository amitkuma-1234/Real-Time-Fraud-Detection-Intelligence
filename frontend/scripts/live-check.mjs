// Tries the deployed site like a visitor, then deletes the account it made:  node scripts/live-check.mjs [URL]
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'

const site = process.argv[2] ?? 'https://job-scam-tracker.amitkumawat96100.workers.dev', password = crypto.randomUUID()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ baseURL: site }), errors = []
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !m.text().includes('401')) errors.push(m.text()) })
const step = async (name, fn) => { const t = Date.now(); const out = await fn(); console.log(`ok  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)${out ? `\n      ${out}` : ''}`) }
const slow = { timeout: 60_000 }, api = (path, method = 'GET', body) => page.evaluate(async ([p, m, b]) => { const r = await fetch(`/api${p}`, { method: m, headers: { 'X-Vouchline': '1', 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }); return r.status === 204 ? null : r.json() }, [path, method, body])
let made = false
try {
  await step('register', async () => {
    await page.goto('/register')
    await page.getByLabel('Email').fill(`live-check-${Date.now()}@example.org`); await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('heading', { name: 'What would you like checked?' })).toBeVisible(slow); made = true
  })
  await step('check with online lookups', async () => {
    await page.getByLabel('Message, advert, chat or link').fill('From: HR Desk <hr@infosys-careers.com>\nSubject: Offer letter\n\nCongratulations! You are selected at Infosys. Pay the refundable security deposit of Rs 4,999 within 24 hours.\nApply: https://www.infosys.com/careers.html')
    await page.getByRole('button', { name: 'Check it' }).click()
    await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible(slow)
    const { report } = await api(`/investigations/${page.url().split('/').pop()}`)
    return [...report.trace.map(t => `${t.agent}: ${t.status} ${t.ms} ms`), ...report.findings.filter(f => ['email_fraud', 'url_security'].includes(f.agent)).map(f => `- ${f.title}`)].join('\n      ')
  })
  const box = page.getByRole('region', { name: 'Ask about this report' }), id = page.url().split('/').pop()
  await step('AI summary', async () => { await box.getByRole('button', { name: 'Turn on the AI assistant' }).click(); await box.getByRole('button', { name: 'Hinglish', exact: true }).click(); await expect.poll(async () => (await api(`/investigations/${id}/assistant`)).length, slow).toBe(1); return (await api(`/investigations/${id}/assistant`))[0].content })
  let n = 1
  for (const q of ['Is this job real?', 'kya mujhe paise bhejne chahiye?', 'मैंने पैसे भेज दिए, अब क्या करूँ?']) await step(`chat: ${q}`, async () => {
    await box.getByLabel('Your question').fill(q); await box.getByLabel('Your question').press('Enter'); n += 2
    await expect.poll(async () => (await api(`/investigations/${id}/assistant`)).length, slow).toBe(n)
    const m = (await api(`/investigations/${id}/assistant`)).at(-1); return `[${m.language}] ${m.content}`
  })
  for (const f of ['offer.pdf', 'dark-chat.png']) await step(`file ${f}`, async () => {
    await page.goto('/check'); await page.getByLabel('File', { exact: true }).setInputFiles(join(import.meta.dirname, '../e2e/files', f))
    await page.getByRole('button', { name: 'Check it' }).click(); await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible({ timeout: 90_000 })
  })
} finally {
  if (made) { const r = await api('/me/delete', 'POST', { password }); console.log(r === null ? 'ok  test account deleted' : `test account NOT deleted: ${JSON.stringify(r)}`) }
  await browser.close()
}
if (errors.length) { console.error('Browser errors:', errors); process.exitCode = 1 }
