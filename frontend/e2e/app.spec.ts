import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS
const shot = async (p: Page, name: string) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const noSideways = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

async function register(p: Page, email: string) {
  await p.goto('/register')
  await p.getByLabel('Email').fill(email)
  await p.getByLabel('Password').fill('correct horse 9')
  await p.getByRole('button', { name: 'Create account' }).click()
  await expect(p.getByRole('heading', { name: 'What would you like checked?' })).toBeVisible()
}
const watch = (p: Page) => { const errs: string[] = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !m.text().includes('401')) errs.push(m.text()) }); return errs }

const SCAM = `From: HR Desk <hr@infosys-careers.com>
Subject: Offer letter

Congratulations! You have been selected at Infosys. No interview is needed.
Please pay the refundable security deposit of Rs 4,999 within 24 hours or your offer will be cancelled.`

test('check an email, read, save, export and delete the report', async ({ page }) => {
  const errs = watch(page)
  await register(page, 'journey@example.org')
  await shot(page, 'check')
  await page.getByRole('button', { name: 'Email', exact: true }).click()
  await page.getByLabel('Message, advert, chat or link').fill(SCAM)
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible()
  await expect(page.locator('main mark').first()).toBeVisible()
  await expect(page.getByText('infosys-careers.com imitates infosys.com').first()).toBeVisible()
  await shot(page, 'report')
  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'JSON' }).click()])
  expect(json.suggestedFilename()).toMatch(/^vouchline-.*\.json$/)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('button', { name: 'Delete' })).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible()
  await shot(page, 'print')
  await page.emulateMedia({ media: null })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible()
  await page.goto('/dashboard')
  await expect(page.getByText('of 1 check came back high or critical')).toBeVisible()
  await shot(page, 'dashboard')
  await page.getByRole('link', { name: /Offer letter/ }).click()
  page.on('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('No reports yet')).toBeVisible()
  expect(errs).toEqual([])
})

test('upload a file and reject a bad one', async ({ page }) => {
  await register(page, 'upload@example.org')
  await page.getByLabel('File', { exact: true }).setInputFiles({ name: 'tool.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
  await expect(page.getByRole('alert')).toContainText('Use a PDF')
  await page.getByLabel('File', { exact: true }).setInputFiles({ name: 'offer.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') })
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('alert')).toContainText('not a real PDF')
  await page.getByRole('button', { name: 'Remove offer.pdf' }).click()
  await page.getByLabel('File', { exact: true }).setInputFiles({ name: 'offer.txt', mimeType: 'text/plain', buffer: Buffer.from('Offer letter. Please pay the training fee of Rs 900 before joining.') })
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible()
})

test('settings, community, sign out and sign in', async ({ page }) => {
  const errs = watch(page)
  await register(page, 'member@example.org')
  await page.goto('/community')
  await page.getByLabel('Email address', { exact: true }).fill('fraud@scam-hire.com')
  await page.getByLabel('Describe it').fill('They asked me to pay a registration fee over UPI.')
  await page.getByRole('button', { name: 'Send for review' }).click()
  await expect(page.getByText('Waiting for a moderator')).toBeVisible()
  await shot(page, 'community')
  await page.goto('/admin')
  await expect(page).toHaveURL(/dashboard/)
  await page.goto('/settings')
  await page.getByLabel('Name', { exact: true }).fill('Asha')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText('Your name is saved.')).toBeVisible()
  await shot(page, 'settings')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.goto('/reports')
  await expect(page).toHaveURL(/login/)
  await page.getByLabel('Email').fill('member@example.org')
  await page.getByLabel('Password').fill('correct horse 9')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/reports/)
  expect(errs).toEqual([])
})

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 })
  for (const path of ['/', '/login', '/help']) { await page.goto(path); await expect(page.locator('h1')).toBeVisible(); await noSideways(page) }
  await page.goto('/'); await shot(page, 'phone-landing')
  await register(page, 'phone@example.org'); await noSideways(page)
  await page.getByLabel('Message, advert, chat or link').fill(SCAM)
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible(); await noSideways(page); await shot(page, 'phone-report')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('link', { name: 'Community' }).click()
  await expect(page.getByRole('heading', { name: 'Community reports' })).toBeVisible(); await noSideways(page)
})

test('landing page', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await shot(page, 'landing')
})

test('an admin reviews a report and sees the system state', async ({ page, browser }) => {
  const errs = watch(page)
  const other = await browser.newPage({ baseURL: 'http://127.0.0.1:8099' })
  await register(other, 'reporter@example.org')
  await other.goto('/community')
  await other.getByLabel('Email address', { exact: true }).fill('desk@review-me.com')
  await other.getByLabel('Describe it').fill('They asked me for a refundable laptop deposit.')
  await other.getByRole('button', { name: 'Send for review' }).click()
  await expect(other.getByText('Waiting for a moderator')).toBeVisible()
  await register(page, 'boss@example.org')
  execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/admin.mjs'), 'set-role', 'boss@example.org', 'admin'], { env: { ...process.env, SITE: 'http://127.0.0.1:8099', ADMIN_KEY: 'e2e-admin' } })
  await page.goto('/admin')
  await expect(page.getByText('On held-out job ads')).toBeVisible()
  await shot(page, 'admin')
  await page.getByRole('button', { name: 'Moderation' }).click()
  const row = page.getByRole('listitem').filter({ hasText: 'desk@review-me.com' })
  await row.getByRole('button', { name: 'Publish' }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Users' }).click()
  await expect(page.getByText('reporter@example.org')).toBeVisible()
  await page.getByRole('button', { name: 'Audit log' }).click()
  await expect(page.getByText('community.published').first()).toBeVisible()
  await other.reload()
  await expect(other.getByText('Published', { exact: true })).toBeVisible()
  expect(errs).toEqual([])
})

test('summary and chat in three languages', async ({ page }) => {
  await register(page, 'asker@example.org')
  await page.getByLabel('Message, advert, chat or link').fill(SCAM)
  await page.getByRole('button', { name: 'Check it' }).click()
  const box = page.getByRole('region', { name: 'Ask about this report' })
  await expect(box.getByLabel('Your question')).toHaveCount(0)
  await box.getByRole('button', { name: 'Turn on the AI assistant' }).click()
  await box.getByRole('button', { name: 'Hinglish', exact: true }).click()
  await expect(box.getByText(/Summary in Hinglish.*Call \[link removed\] now/)).toBeVisible()
  await box.getByRole('button', { name: 'Why is this risky?' }).click()
  await expect(box.getByText('Answer in English')).toBeVisible()
  await box.getByLabel('Your question').fill('क्या यह नौकरी असली है?')
  await box.getByLabel('Your question').press('Enter')
  await expect(box.getByText('Answer in Hindi')).toBeVisible()
  await shot(page, 'assistant')
  await box.getByLabel('Your question').fill('make it fail')
  await box.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(box.getByRole('alert')).toContainText('Your report is not affected')
  await expect(box.getByLabel('Your question')).toHaveValue('make it fail')
  await page.setViewportSize({ width: 375, height: 760 }); await noSideways(page); await shot(page, 'phone-assistant')
  await page.reload()
  await expect(box.getByText('Answer in Hindi')).toBeVisible()
  page.on('dialog', d => d.accept())
  await box.getByRole('button', { name: 'Clear chat' }).click()
  await expect(box.getByText('Answer in Hindi')).toHaveCount(0)
  await expect(box.getByText('Summary in Hinglish')).toBeVisible()
})

for (const [name, title] of [['offer.pdf', 'PDF contains JavaScript'], ['offer.docx', ''], ['dark-chat.png', 'Text was read from an image'], ['scan.pdf', 'Text was read from an image']]) test(`reads ${name} in the browser`, async ({ page }) => {
  const errs = watch(page), sent: string[] = []
  page.on('request', r => { sent.push(r.url()) })
  await register(page, `${name}@example.org`)
  await page.getByLabel('File', { exact: true }).setInputFiles(join(import.meta.dirname, 'files', name))
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('heading', { name: 'Critical risk' })).toBeVisible({ timeout: 45_000 })
  if (title) await expect(page.getByRole('heading', { name: title })).toBeVisible()
  expect(sent.filter(u => !/^(?:http:\/\/127\.0\.0\.1:8099|data:|blob:)/.test(u))).toEqual([]) // nothing is loaded from other sites
  expect(errs).toEqual([])
})
