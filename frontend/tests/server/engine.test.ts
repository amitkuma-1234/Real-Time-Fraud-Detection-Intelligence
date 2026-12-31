// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { documentFindings, readDoc } from '../../server/document.ts'
import { clearCache, inspectDomain, lookalikeOf, matchCompany } from '../../server/domains.ts'
import * as mail from '../../server/email.ts'
import * as x from '../../server/extract.ts'
import { AGENTS, EMPTY, investigate, limits } from '../../server/investigate.ts'
import * as links from '../../server/links.ts'
import { LLMUnavailable, type Provider } from '../../server/llm.ts'
import * as ml from '../../server/ml.ts'
import * as net from '../../server/net.ts'
import * as patterns from '../../server/patterns.ts'
import { assess } from '../../server/scoring.ts'
import { finding, type Finding, type Severity } from '../../server/types.ts'
import { GENUINE, SCAM, SPOOFED } from './cases.ts'

const roots = (fs: Finding[]) => fs.map(f => f.root)
const risks = (fs: Finding[]) => fs.filter(f => f.polarity === 'risk')
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); clearCache() })

describe('realistic submissions', () => {
  test.each(Object.entries(GENUINE))('genuine: %s', async (_, [text, ctx, ok]) => {
    const r = await investigate(text, { ctx: { ...EMPTY, ...ctx }, live: false })
    expect(ok, JSON.stringify(risks(r.findings).map(f => [f.title, f.excerpt]))).toContain(r.assessment.level)
  })
  test.each(Object.entries(SCAM))('scam: %s', async (_, [text, ctx, ok]) => {
    const r = await investigate(text, { ctx: { ...EMPTY, ...ctx }, live: false })
    expect(ok).toContain(r.assessment.level)
    for (const f of r.findings) { expect(f.source.name && f.source.retrieved_at).toBeTruthy(); if (f.category === 'content' && f.kind === 'indicator') expect(f.excerpt).toBeTruthy() }
  })
  test('an injected instruction is reported, not obeyed', async () => expect(roots((await investigate(SCAM.injection[0], { live: false })).findings)).toContain('prompt_injection'))
  test('missing headers are unknown, not failed', async () => {
    const auth = (await investigate(GENUINE.corporate_email[0], { live: false })).findings.filter(f => f.root.startsWith('auth'))
    expect(auth.length && auth.every(f => f.kind === 'unknown')).toBe(true)
  })
  test('too little information gives no score', async () => expect((await investigate('Is this job real?', { live: false })).assessment).toMatchObject({ level: 'insufficient', score: null }))
})

describe('a specialist that breaks', () => {
  const real = { ...AGENTS.scam_pattern }
  afterEach(() => { AGENTS.scam_pattern = { ...real }; limits.agentMs = 40_000 })
  test('failure is visible and others still run', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    AGENTS.scam_pattern = { ...real, run: () => { throw new Error('x') } }
    const r = await investigate('Please pay the registration fee of $50 to hr@infosys-careers.com', { live: false })
    expect(r.trace).toContainEqual(expect.objectContaining({ agent: 'scam_pattern', status: 'failed' }))
    expect(roots(r.findings)).toEqual(expect.arrayContaining(['failed:scam_pattern', 'imitation:infosys-careers.com']))
  })
  test('timeout is visible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    limits.agentMs = 50
    AGENTS.scam_pattern = { ...real, run: () => new Promise(() => {}) }
    expect((await investigate('Hello from Halden', { live: false })).trace).toContainEqual(expect.objectContaining({ agent: 'scam_pattern', status: 'timeout' }))
  })
})

describe('email', () => {
  test('spoofed headers', async () => {
    const p = await mail.parse(SPOOFED)
    expect(mail.authVerdicts(p)).toEqual({ spf: 'softfail', dkim: 'none', dmarc: 'fail' }) // the forged lower header is ignored
    expect(roots(mail.headerFindings(p))).toEqual(expect.arrayContaining(['auth_fail', 'reply_to', 'return_path']))
    expect((await investigate(SPOOFED, { live: false })).assessment.level).toBe('critical')
  })
  test('passing headers are not proof of honesty', async () => {
    const raw = 'Received: from a by b\nAuthentication-Results: mx.google.com; spf=pass; dkim=pass; dmarc=pass\nFrom: HR <hr@infosys-careers.com>\nSubject: Offer\n\nPay the training fee of Rs 5000 to confirm.'
    expect((await investigate(raw, { live: false })).assessment.level).toBe('critical')
  })
  test('HTML bodies and attachments', async () => {
    const p = await mail.parse('From: a@b.com\nTo: c@d.com\nSubject: x\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=Z\n\n--Z\nContent-Type: text/html\n\n<p>Hello <b>you</b></p><script>evil()</script>\n--Z\nContent-Type: application/octet-stream\nContent-Disposition: attachment; filename="offer.pdf.exe"\n\nMZ\n--Z--\n')
    expect(p.body).toContain('Hello you'); expect(p.body).not.toContain('evil')
    expect(mail.attachmentFindings(p.attachments)[0].severity).toBe('high')
  })
  test('recruiter names', async () => {
    expect(x.recruiterClaim('Hello, this is Asha Rao from Halden.')).toBe('Asha Rao')
    const who = async (n: string) => (await investigate(`Received: x\nFrom: ${n} <a@halden.in>\nSubject: Hi\n\nSee you then.`, { live: false })).entities.recruiter
    expect(await who('Asha Rao')).toBe('Asha Rao'); expect(await who('Halden HR Team')).toBeNull()
  })
})

describe('domains', () => {
  test.each(['infosys-careers.com', 'lnfosys.com', 'infosyss.com', 'rnicrosoft.com', 'micros0ft.com', 'hr-wipro.com', 'amazonjobs.com', 'wlpro-hiring.com'])('%s is a lookalike', d => expect(lookalikeOf(d)).toBeTruthy())
  test.each(['infosys.com', 'careers.infosys.com', 'amazon.jobs', 'gmail.com', 'halden.in', 'greenhouse.io', 'oracleofdelphi.org', 'indigopaints.com', 'tatasky.com', 'metabase.com', 'applegate.com'])('%s is not', d => expect(lookalikeOf(d)).toBeNull())
  test('company match', () => {
    expect(matchCompany('careers.infosys.com', 'Infosys Ltd')[0]).toBe('official')
    expect(matchCompany('infosys-jobs.net', 'Infosys')[0]).toBe('mismatch')
    expect(matchCompany('haldenlogistics.com', 'Halden Logistics Pvt Ltd')[0]).toBe('consistent')
    expect(matchCompany('quickhire.biz', 'Halden Logistics')[0]).toBe('unrelated')
    expect(matchCompany('amazonrivertours.com', 'Amazon River Tours')[0]).toBe('consistent')
    expect(matchCompany('acme.io', 'Acme', 'https://www.acme.com/jobs')).toEqual(['mismatch', 'acme.com'])
  })
  test('extraction', () => {
    const t = 'Mail hr@acme.co.in or visit www.acme.co.in/jobs, bit.ly/abc. Pay Rs. 2,500 or ₹3000. Call +91 98765 43210. Attached offer.pdf'
    expect(x.emails(t)).toEqual(['hr@acme.co.in'])
    expect(x.urls(t).sort()).toEqual(['http://bit.ly/abc', 'http://www.acme.co.in/jobs'])
    expect([x.money(t).length, x.phones(t).length]).toEqual([2, 1])
    expect(x.companyClaims('Recharge your account with USDT to unlock tasks.')).toEqual([])
  })
})

describe('live domain checks', () => {
  const answer = (rdap: () => Promise<Response>) => vi.stubGlobal('fetch', async (to: string) => {
    const u = new URL(to), type = u.searchParams.get('type')
    if (u.host !== 'cloudflare-dns.com') { expect(u.host).toBe('rdap.verisign.com'); return rdap() }
    if (u.searchParams.get('name') === 'gone.com') return Response.json({ Status: 3 })
    return Response.json({ Status: 0, Answer: type === 'A' ? [{ type: 1, data: '93.184.216.34' }] : type === 'MX' ? [{ type: 15, data: '10 mx.new.com.' }] : [] })
  })
  test('a young domain is a warning', async () => {
    answer(async () => Response.json({ events: [{ eventAction: 'registration', eventDate: new Date(Date.now() - 20 * 86_400_000).toISOString() }] }))
    expect(await inspectDomain('new.com', 'a', true, true)).toEqual(expect.arrayContaining([expect.objectContaining({ root: 'age:new.com', severity: 'high', polarity: 'risk' }), expect.objectContaining({ root: 'mailauth:new.com' })]))
  })
  test('an outage is unknown', async () => {
    answer(async () => new Response('', { status: 503 }))
    expect(await inspectDomain('new.com', 'a', true, false)).toMatchObject([{ kind: 'unknown', polarity: 'neutral' }])
  })
  test('a missing domain does not wait for the registry', async () => {
    answer(() => new Promise(() => {}))
    expect(await inspectDomain('gone.com', 'a', true, true)).toMatchObject([{ root: 'nxdomain:gone.com', severity: 'high' }])
  })
})

describe('patterns', () => {
  test.each([
    'We never ask candidates to pay a registration fee.', 'You do not need to pay any application fee.', 'The company will not charge a security deposit fee.', 'Never share your OTP with anyone.',
    'No recruiter should ask you to send your password.', 'We will reimburse your travel and pay you a joining bonus of $2,000.', 'Pay starts at $8, with a review after three months.', 'Pay $9 - $12 depending on experience.',
    'The pay package is worth £45,000 for the right person.', 'We are able to pay up to $15 per hour.', 'You will make sure cash, check and miscellaneous departments are in balance.', 'The role has a guaranteed base salary of $30,000.',
    'Offices close between Christmas and New Years.10 days of leave.', 'You must be able to pay attention to detail.', 'The pay is Rs. 35,000 per month.', 'Pay is $420,000 to $510,000 per year.', 'The company will pay a relocation cost of $3,000.',
    'The client pays me a fee.', 'Your salary of Rs 40,000 will be paid monthly.', 'Employees make a contribution to the pension scheme.', 'We do not charge a registration fee, training fee or security deposit fee.'])('innocent: %s', t => expect(risks(patterns.scan(t))).toEqual([]))
  test.each([
    ['Do not delay, pay the registration fee now.', 'payment'], ['Do not miss this chance and pay $40 for the training course fee.', 'payment'], ['Pay $50 to receive your offer letter.', 'payment'], ['You must transfer $200 before Friday.', 'payment'],
    ['100% guaranteed visa for all applicants.', 'guaranteed_job'], ['We request you to pay Rs 900 for the training fee.', 'payment'], ['Candidates pay $20 before the interview.', 'payment'], ['Kindly deposit Rs 1500 to confirm your slot.', 'payment'],
    ['Buy the laptop from our approved vendor and we will reimburse you.', 'payment'], ['Do not tell the company head office about this offer.', 'secrecy'], ['Purchase Apple gift cards for the client.', 'crypto_payment'], ['Your interview will be conducted via Telegram.', 'telegram_interview'],
  ])('harmful: %s', (t, root) => expect(roots(patterns.scan(t))).toContain(root))
  // Bounded work per submission matters: the server has a CPU limit.
  test.each(['pay '.repeat(15000), 'a'.repeat(60000), 'not '.repeat(15000), 'registration fee '.repeat(3500), 'deposit check '.repeat(4000), 'a.'.repeat(30000), 'a@'.repeat(30000), '1 '.repeat(30000), 'From: '.repeat(10000), '<'.repeat(60000), 'http://a'.repeat(7500), 'Aa '.repeat(20000), '\n'.repeat(60000)])('hostile input %# stays fast', async t => {
    const t0 = performance.now(); await investigate(t, { live: false }); expect(performance.now() - t0).toBeLessThan(5000)
  })
})

describe('scoring', () => {
  const F = (root: string, severity: Severity, polarity: Finding['polarity'] = 'risk', category = 'content', confidence = 1) => finding('t', category, { title: root, detail: '', severity, polarity, root, confidence })
  test('the same cause counts once', () => expect(assess([F('a', 'high'), F('a', 'high')], 100, 3).score).toBe(assess([F('a', 'high')], 100, 3).score))
  test('models alone cannot reach high', () => expect(assess(Array.from({ length: 6 }, (_, i) => F(`m${i}`, 'high', 'risk', 'model')), 200, 3).level).toBe('moderate'))
  test('reassurance never offsets a critical sign', () => {
    const bad = [F('x', 'critical', 'risk', 'content', 0.9)]
    expect(assess([...bad, F('g1', 'info', 'reassuring'), F('g2', 'info', 'reassuring')], 100, 3).score).toBe(assess(bad, 100, 3).score)
  })
})

/** Answers DNS questions from a table and pages from a list. */
function world(hosts: Record<string, string>, pages: Response[]) {
  const opened: string[] = []
  vi.stubGlobal('fetch', async (to: string) => {
    const u = new URL(to)
    if (u.host === 'cloudflare-dns.com' || u.host === 'dns.google') {
      const ip = hosts[u.searchParams.get('name')!]
      return Response.json({ Status: ip ? 0 : 3, Answer: ip && u.searchParams.get('type') === 'A' ? [{ type: 1, data: ip }] : [] })
    }
    opened.push(to)
    return pages.shift()!
  })
  return opened
}
const PUBLIC = '93.184.216.34'

describe('network safety', () => {
  test.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'not-an-ip'])('%s is not public', ip => expect(net.isPublicIp(ip)).toBe(false))
  test.each(['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'ftp://example.com/', 'http://user:pw@example.com/', 'http://example.com:22/', 'http://metadata.google.internal/', 'http://2130706433/', 'http://0x7f000001/', 'gopher://x.com', 'http://inside.example/'])('%s is refused', async url => {
    const opened = world({ 'example.com': PUBLIC, 'inside.example': '10.0.0.5' }, [])
    await expect(net.read(url)).rejects.toBeInstanceOf(net.UnsafeURL); expect(opened).toEqual([])
  })
  test('a redirect to a private address is refused', async () => {
    const opened = world({ 'good.example': PUBLIC }, [new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } })])
    await expect(net.read('http://good.example/')).rejects.toBeInstanceOf(net.UnsafeURL); expect(opened).toEqual(['http://good.example/'])
  })
  test('endless redirects stop', async () => {
    world({ 'good.example': PUBLIC }, Array.from({ length: 9 }, () => new Response(null, { status: 302, headers: { Location: '/again' } })))
    await expect(net.read('http://good.example/')).rejects.toThrow('Too many redirects')
  })
  test('large pages are cut', async () => {
    world({ 'big.example': PUBLIC }, [new Response('a'.repeat(net.MAX_BYTES + 100_000), { headers: { 'Content-Type': 'text/html' } })])
    expect((await net.read('http://big.example/')).body.length).toBe(net.MAX_BYTES)
  })
  test('a bad certificate is reported', async () => {
    world({ 'shop.example': PUBLIC }, [new Response('', { status: 526 })])
    await expect(net.read('https://shop.example/')).rejects.toThrow('certificate')
  })
})

describe('links', () => {
  test.each([['https://bit.ly/3xyz', 'short:bit.ly'], ['http://203.0.113.5/apply', 'ip:203.0.113.5'], ['https://infosys.com@evil-site.com/x', 'userinfo'], ['https://google.careers-apply.net/login', 'subdomain:careers-apply.net'], ['https://x.com/offer.apk', 'download'], ['https://infosys-careers.com/a', 'imitation:infosys-careers.com']])('%s', (u, root) => expect(roots(links.structure(u))).toContain(root))
  test('the company\'s own site is not a risk', () => expect(risks(links.structure('https://career.infosys.com/job/1', 'Infosys'))).toEqual([]))
  test('reputation: listed, and an outage is unknown rather than clean', async () => {
    expect((await links.reputation('https://a.com/', { SECRET_KEY: '' })).every(f => f.kind === 'unknown')).toBe(true)
    vi.stubGlobal('fetch', async (u: string, init: RequestInit) => {
      expect(String(init.body)).not.toContain('secret') // query strings stay private
      return u.includes('safebrowsing') ? Response.json({ matches: [{ threatType: 'SOCIAL_ENGINEERING' }] }) : new Response('', { status: 500 })
    })
    const fs = await links.reputation('https://a.com/x?token=secret', { SECRET_KEY: '', SAFE_BROWSING_KEY: 'k', URLHAUS_KEY: 'k' })
    expect([fs[0].severity, fs[1].kind]).toEqual(['critical', 'unknown'])
  })
  test('a brand sign-in page on another domain', async () => {
    world({ 'ms-hire.example.com': PUBLIC }, [new Response('<title>Microsoft Careers sign in</title><form><input type=password></form><p>Pay the application fee of $30 to continue.</p>', { headers: { 'Content-Type': 'text/html' } })])
    expect(roots(await links.page('https://ms-hire.example.com/', '', ''))).toEqual(expect.arrayContaining(['imitation:example.com', 'payment']))
  })
})

describe('documents', () => {
  test('hostile fields are bounded', () => {
    const d = readDoc({ filename: 'a'.repeat(999), text: 'b'.repeat(999_999), flags: ['javascript', 'constructor', 5], metadata: { producer: { x: 1 }, Title: 'c'.repeat(999) }, pages: 'x', extra: 1 })
    expect([d.filename.length, d.text.length, d.flags, d.metadata.title.length, d.metadata.producer, d.pages]).toEqual([200, 120_000, ['javascript'], 200, '', null])
    expect(readDoc({}).filename).toBe('file')
  })
  test('risky features and missing details', () => {
    const fs = documentFindings(readDoc({ filename: 'x.pdf', text: 'Offer letter for [Candidate Name]', flags: ['javascript'], metadata: { producer: 'Canva' } }))
    expect(roots(fs)).toEqual(expect.arrayContaining(['doc:javascript', 'template', 'doc_incomplete', 'doc_tool']))
  })
})

describe('models', () => {
  let quote = 'pay later'
  const ai: Provider = { name: 'fake', chat: async () => '', review: async () => ({ signals: [{ title: 'Odd', explanation: 'x', exact_quote: quote, severity: 'high' }], questions_to_ask: ['Who employs you?'] }) }
  beforeEach(() => { quote = 'pay later' })
  test('the text model needs a full advert', () => { expect(ml.assessJobText('short')[0].kind).toBe('unknown'); expect(ml.assessJobText('We are looking for an engineer to join our team. '.repeat(12))[0].kind).toBe('inference') })
  test('AI review needs consent and a real quote', async () => {
    const text = 'We can discuss how you pay later on.', by = (r: Awaited<ReturnType<typeof investigate>>) => r.findings.filter(f => f.agent === 'context_review')
    expect(by(await investigate(text, { live: false, ai }))).toEqual([])
    const r = await investigate(text, { live: false, ai, review: true })
    expect(by(r)[0].kind).toBe('inference'); expect(r.questions).toHaveLength(1)
    quote = 'invented words'
    expect(by(await investigate(text, { live: false, ai, review: true }))).toEqual([])
  })
  test('an AI outage keeps the report', async () => {
    const r = await investigate('Pay the registration fee of $50.', { live: false, review: true, ai: { ...ai, review: async () => { throw new LLMUnavailable('down') } } })
    expect(r.assessment.level).toBe('critical'); expect(r.trace.at(-1)).toMatchObject({ status: 'failed', note: 'down' })
  })
})
