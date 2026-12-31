/** Every /api route. One instance owns the database. */
import * as assistant from './assistant.ts'
import type { Env } from './env.ts'
import { readDoc } from './document.ts'
import { isEmail, registrable } from './extract.ts'
import { EMPTY, KINDS, investigate, type Report } from './investigate.ts'
import { LLMUnavailable, getProvider } from './llm.ts'
import * as ml from './ml.ts'
import { checkPassword, digest, hashPassword, migrate, same, token, uid, vault, type Row, type Sql, type Value } from './store.ts'
import { finding, now, source, words, type Context, type Finding } from './types.ts'

const COOKIE = 'vouchline_session', DAYS = 14, HOUR = 3600, MAX_BODY = 4 * 1024 * 1024
class Http extends Error {
  status: number
  headers: Record<string, string>
  constructor(status: number, message: string, headers: Record<string, string> = {}) { super(message); this.status = status; this.headers = headers }
}
interface Call { req: Request; url: URL; p: string[]; body: Record<string, unknown>; ip: string }
interface Reply { status?: number; data?: unknown; headers?: Record<string, string> }
type Handler = (c: Call) => Reply | Promise<Reply>

function str(b: Record<string, unknown>, k: string, label: string, max: number, min = 0): string {
  const v = b[k] ?? ''
  if (typeof v !== 'string') throw new Http(422, `${label}: enter text.`)
  if (v.trim().length < min) throw new Http(422, min > 1 ? `${label}: use at least ${min} characters.` : `${label}: this is required.`)
  if (v.length > max) throw new Http(422, `${label}: use at most ${max} characters.`)
  return v
}
function pick<T extends string>(b: Record<string, unknown>, k: string, options: readonly T[]): T {
  if (!options.includes(b[k] as T)) throw new Http(422, `${k.replace('_', ' ')}: choose one of ${options.join(', ')}.`)
  return b[k] as T
}
const int = (v: string | null, fallback: number, min: number, max: number) => { const n = Number(v ?? fallback); return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback }
const none: Reply = { status: 204 }

export function createApi(sql: Sql, env: Env) {
  if (!env.SECRET_KEY) throw new Error('SECRET_KEY is not set')
  migrate(sql)
  const box = vault(env.SECRET_KEY), ai = getProvider(env), one = (q: string, ...a: Value[]): Row | undefined => sql(q, ...a)[0], num = (q: string, ...a: Value[]) => Number(one(q, ...a)!.n)
  const audit = (actor: Value, action: string, detail = '') => sql('INSERT INTO audit (actor_id, action, detail, created_at) VALUES (?, ?, ?, ?)', actor, action, detail.slice(0, 400), now())

  function limit(key: string, max: number, seconds: number) {
    const at = Date.now(), from = at - seconds * 1000
    const { n, first } = one('SELECT COUNT(*) AS n, MIN(at) AS first FROM hits WHERE key = ? AND at > ?', key, from)!
    if (Number(n) >= max) throw new Http(429, 'Too many attempts. Please wait and try again.', { 'Retry-After': String(Math.ceil((Number(first) - from) / 1000) + 1) })
    if (Math.random() < 0.02) sql('DELETE FROM hits WHERE at < ?', at - 86_400_000)
    sql('INSERT INTO hits VALUES (?, ?)', key, at)
  }

  // --- sessions ---
  const cookieOf = (req: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.get('Cookie') ?? '')?.[1] ?? ''
  const cookie = (c: Call, value: string, age: number) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${c.url.protocol === 'https:' ? '; Secure' : ''}` })
  function start(c: Call, userId: Value) {
    const t = token()
    sql('DELETE FROM sessions WHERE expires < ?', Date.now())
    sql('INSERT INTO sessions VALUES (?, ?, ?)', digest(t), userId, Date.now() + DAYS * 86_400_000)
    return cookie(c, t, DAYS * 86_400)
  }
  function me(c: Call, ...roles: string[]): Row {
    const t = cookieOf(c.req), u = t ? one('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ? AND u.disabled = 0', digest(t), Date.now()) : undefined
    if (!u) throw new Http(401, 'Please sign in.')
    if (roles.length && !roles.includes(String(u.role))) throw new Http(403, 'You do not have access to this.')
    return u
  }
  const userView = (u: Row) => ({ id: u.id, email: u.email, name: u.name, role: u.role, llm_consent: !!u.llm_consent, created_at: u.created_at })
  const emailOf = (b: Record<string, unknown>) => { const e = str(b, 'email', 'Email', 320).trim().toLowerCase(); if (!isEmail(e)) throw new Http(422, 'Email: enter a full email address.'); return e }
  const confirm = (u: Row, password: string, message: string) => { limit(`pw:${u.id}`, 10, 900); if (!checkPassword(password, String(u.password))) throw new Http(400, message) }
  function resetLink(c: Call, u: Row) {
    const t = token()
    sql('DELETE FROM resets WHERE user_id = ? OR expires < ?', u.id, Date.now())
    sql('INSERT INTO resets VALUES (?, ?, ?)', digest(t), u.id, Date.now() + HOUR * 1000)
    return `${c.url.origin}/reset#${t}`
  }

  // --- reports ---
  const item = (i: Row) => ({ id: i.id, title: box.open(String(i.title)), kind: i.kind, level: i.level, score: i.score, saved: !!i.saved, created_at: i.created_at })
  const own = (u: Row, id: string): Row => { const i = one('SELECT * FROM investigations WHERE id = ? AND user_id = ?', id, u.id); if (!i) throw new Http(404, 'This report does not exist.'); return i }
  const reportOf = (i: Row) => JSON.parse(box.open(String(i.report))) as Report
  const talk = (id: Value) => sql('SELECT * FROM messages WHERE investigation_id = ? ORDER BY id', id).map(m => ({ id: Number(m.id), role: String(m.role), language: m.language as assistant.Lang, content: box.open(String(m.content)), created_at: m.created_at }))
  const say = (id: Value, role: string, language: string, content: string) => {
    const r = one('INSERT INTO messages (investigation_id, role, language, content, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id', id, role, language, box.seal(content), now())!
    return { id: Number(r.id), role, language, content }
  }
  const plain = ({ id, role, language, content }: ReturnType<typeof talk>[number]) => ({ id, role, language, content })
  function lookup(targets: string[]): Finding[] {
    if (!targets.length) return []
    const list = targets.slice(0, 90)
    return sql(`SELECT target_key AS k, COUNT(DISTINCT reporter_id) AS n FROM community WHERE status = 'published' AND target_key IN (${list.map(() => '?').join(',')}) GROUP BY target_key`, ...list).map(({ k, n }) =>
      finding('company_intelligence', 'company', { kind: 'claim', severity: Number(n) < 3 ? 'medium' : 'high', confidence: 0.6, root: `community:${k}`, excerpt: String(k), title: `Reported by ${Math.max(Number(n), 1)} Vouchline ${Number(n) < 2 ? 'member' : 'members'}`, detail: 'A moderator reviewed the report for publication. The accusation itself is not proven.', source: source('Vouchline community reports') }))
  }
  function provider(u: Row) {
    if (!u.llm_consent) throw new Http(403, 'Turn on the AI assistant first.')
    limit(`assistant:${u.id}`, 60, HOUR)
    if (!ai) throw new Http(503, 'The AI assistant is not set up on this server.')
    return ai
  }
  async function asking(p: Promise<string>): Promise<string> {
    let t: string
    try { t = await p } catch (e) { if (e instanceof LLMUnavailable) throw new Http(503, `${e.message}. Your report is not affected.`); throw e }
    if (!t) throw new Http(503, 'The AI service sent an empty reply. Please try again.')
    return t
  }

  // --- community ---
  const reportView = (r: Row, full = false) => ({ id: r.id, target_type: r.target_type, target: r.target, category: r.category, status: r.status, created_at: r.created_at, ...(full ? { description: r.description, moderator_note: r.moderator_note } : {}) })
  function keyFor(kind: string, target: string): string {
    const t = target.trim().toLowerCase()
    if (kind === 'email') { if (!isEmail(t)) throw new Http(422, 'Enter a full email address.'); return t }
    if (kind === 'domain') { const d = registrable(t); if (!d) throw new Http(422, 'Enter a domain such as example.com.'); return d }
    if (kind === 'phone') { const d = t.replace(/\D/g, ''); if (d.length < 7 || d.length > 15) throw new Http(422, 'Enter a full phone number.'); return d }
    return words(t).join(' ')
  }
  const counts = (q: string, ...a: Value[]) => Object.fromEntries(sql(q, ...a).map(r => [String(r.k), Number(r.n)]))

  const R = '([0-9a-f]{32})'
  const routes: [string, string, Handler][] = [
    ['GET', '/health', () => { sql('SELECT 1'); return { data: { status: 'ok' } } }],
    ['POST', '/auth/register', c => {
      limit(`register:${c.ip}`, 30, HOUR) // mobile networks put many people behind one address
      const email = emailOf(c.body), password = str(c.body, 'password', 'Password', 200, 10), name = str(c.body, 'name', 'Name', 120).trim()
      if (one('SELECT 1 FROM users WHERE email = ?', email)) throw new Http(409, 'An account with this email already exists. Sign in instead.')
      const id = uid()
      sql('INSERT INTO users (id, email, name, password, created_at) VALUES (?, ?, ?, ?, ?)', id, email, name, hashPassword(password), now())
      audit(id, 'account.registered')
      return { status: 201, data: userView(one('SELECT * FROM users WHERE id = ?', id)!), headers: start(c, id) }
    }],
    ['POST', '/auth/login', c => {
      const email = emailOf(c.body), password = str(c.body, 'password', 'Password', 200)
      limit(`login:${c.ip}`, 30, 900); limit(`login:${email}`, 10, 900)
      const u = one('SELECT * FROM users WHERE email = ?', email)
      if (!checkPassword(password, u ? String(u.password) : null) || !u || u.disabled) { audit(u?.id ?? null, 'login.failed'); throw new Http(401, 'The email or password is wrong.') }
      audit(u.id, 'login.ok')
      return { data: userView(u), headers: start(c, u.id) }
    }],
    ['POST', '/auth/logout', c => { sql('DELETE FROM sessions WHERE token = ?', digest(cookieOf(c.req))); return { status: 204, headers: cookie(c, '', 0) } }],
    ['POST', '/auth/reset', c => {
      limit(`reset:${c.ip}`, 10, HOUR)
      const t = str(c.body, 'token', 'Link', 200), password = str(c.body, 'password', 'Password', 200, 10), row = one('SELECT * FROM resets WHERE token = ? AND expires > ?', digest(t), Date.now())
      if (!row) throw new Http(400, 'This link is invalid or has expired. Ask for a new one.')
      sql('UPDATE users SET password = ? WHERE id = ?', hashPassword(password), row.user_id)
      sql('DELETE FROM resets WHERE user_id = ?', row.user_id); sql('DELETE FROM sessions WHERE user_id = ?', row.user_id)
      audit(row.user_id, 'password.reset')
      return none
    }],
    ['GET', '/me', c => ({ data: { ...userView(me(c)), llm_available: !!ai, llm_name: ai ? 'Groq' : '', retention_days: 0 } })],
    ['PATCH', '/me', c => {
      const u = me(c)
      if (c.body.name !== undefined && c.body.name !== null) sql('UPDATE users SET name = ? WHERE id = ?', str(c.body, 'name', 'Name', 120).trim(), u.id)
      if (typeof c.body.llm_consent === 'boolean') { sql('UPDATE users SET llm_consent = ? WHERE id = ?', +c.body.llm_consent, u.id); audit(u.id, 'consent.llm', String(c.body.llm_consent)) }
      return { data: userView(me(c)) }
    }],
    ['POST', '/me/password', c => {
      const u = me(c), password = str(c.body, 'password', 'Password', 200, 10)
      confirm(u, str(c.body, 'current', 'Current password', 200), 'Your current password is wrong.')
      sql('UPDATE users SET password = ? WHERE id = ?', hashPassword(password), u.id)
      sql('DELETE FROM sessions WHERE user_id = ? AND token <> ?', u.id, digest(cookieOf(c.req)))
      audit(u.id, 'password.changed')
      return none
    }],
    ['GET', '/me/export', c => {
      const u = me(c)
      return { data: { account: userView(u), investigations: sql('SELECT * FROM investigations WHERE user_id = ? ORDER BY created_at', u.id).map(i => ({ id: i.id, created_at: i.created_at, report: reportOf(i), assistant: talk(i.id).map(({ role, content, created_at }) => ({ role, content, created_at })) })),
        community_reports: sql('SELECT target, description, status, created_at FROM community WHERE reporter_id = ?', u.id) } }
    }],
    ['POST', '/me/delete', c => {
      const u = me(c)
      confirm(u, str(c.body, 'password', 'Password', 200), 'Your password is wrong.')
      sql('DELETE FROM users WHERE id = ?', u.id) // everything private goes with it
      audit(null, 'account.deleted')
      return { status: 204, headers: cookie(c, '', 0) }
    }],

    ['POST', '/investigations', async c => {
      const u = me(c), b = c.body
      limit(`investigate:${u.id}`, 30, HOUR)
      const kind = str(b, 'kind', 'Type', 24), eml = b.eml === 'true', text = str(b, 'text', 'Text', eml ? 400_000 : 60_000)
      if (kind && !KINDS.includes(kind)) throw new Http(422, 'Unknown submission type.')
      let ctx: Context, doc
      try {
        const raw = JSON.parse(str(b, 'context', 'Details', 4000) || '{}')
        ctx = Object.fromEntries(Object.keys(EMPTY).map(k => [k, String(raw[k] ?? '').slice(0, 320)])) as unknown as Context
        doc = b.document ? readDoc(JSON.parse(String(b.document))) : null
      } catch (e) { if (e instanceof Http) throw e; throw new Http(422, 'The extra details are not valid.') }
      if (!text.trim() && !doc && !ctx.recruiter_email.trim()) throw new Http(422, 'Paste a message or link, or add a file.')
      const report = await investigate(text || (doc ? '' : ctx.recruiter_email), { kind: eml ? 'email' : kind, ctx, doc, env, live: b.live_checks !== 'false' && env.LIVE_CHECKS !== 'off', review: b.llm === 'true' && !!u.llm_consent, ai, community: lookup })
      const id = uid(), title = (report.email?.subject || doc?.filename || (text || ctx.recruiter_email).split('\n').find(l => l.trim()) || 'Untitled check').replace(/\s+/g, ' ').trim().slice(0, 120)
      me(c) // the account may have been deleted meanwhile
      sql('INSERT INTO investigations (id, user_id, title, kind, level, score, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, u.id, box.seal(title), report.kind, report.assessment.level, report.assessment.score, box.seal(JSON.stringify(report)), now())
      audit(u.id, 'investigation.created', report.kind)
      return { status: 201, data: { ...item(own(u, id)), report } }
    }],
    ['GET', '/investigations', c => {
      const u = me(c), q = c.url.searchParams, w = ['user_id = ?'], a: Value[] = [u.id]
      for (const k of ['level', 'kind']) if (q.get(k)) { w.push(`${k} = ?`); a.push(q.get(k)) }
      if (q.get('saved') === 'true') w.push('saved = 1')
      const where = w.join(' AND ')
      return { data: { total: num(`SELECT COUNT(*) AS n FROM investigations WHERE ${where}`, ...a), items: sql(`SELECT id, title, kind, level, score, saved, created_at FROM investigations WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`, ...a, int(q.get('limit'), 25, 1, 100), int(q.get('offset'), 0, 0, 1e6)).map(item) } }
    }],
    ['DELETE', '/investigations', c => { const u = me(c); sql('DELETE FROM investigations WHERE user_id = ?', u.id); audit(u.id, 'investigation.deleted_all'); return none }],
    ['GET', '/investigations/stats', c => {
      const u = me(c), by = (k: string) => counts(`SELECT ${k} AS k, COUNT(*) AS n FROM investigations WHERE user_id = ? GROUP BY ${k}`, u.id)
      return { data: { total: num('SELECT COUNT(*) AS n FROM investigations WHERE user_id = ?', u.id), levels: by('level'), kinds: by('kind'), saved: num('SELECT COUNT(*) AS n FROM investigations WHERE user_id = ? AND saved = 1', u.id) } }
    }],
    ['GET', `/investigations/${R}`, c => { const i = own(me(c), c.p[0]); return { data: { ...item(i), report: reportOf(i) } } }],
    ['PATCH', `/investigations/${R}`, c => {
      const u = me(c), i = own(u, c.p[0])
      if (typeof c.body.saved !== 'boolean') throw new Http(422, 'saved: choose true or false.')
      sql('UPDATE investigations SET saved = ? WHERE id = ?', +c.body.saved, i.id)
      return { data: item(own(u, c.p[0])) }
    }],
    ['DELETE', `/investigations/${R}`, c => { const u = me(c), i = own(u, c.p[0]); sql('DELETE FROM investigations WHERE id = ?', i.id); audit(u.id, 'investigation.deleted'); return none }],
    ['GET', `/investigations/${R}/export`, c => { const i = own(me(c), c.p[0]); return { data: { id: i.id, created_at: i.created_at, ...reportOf(i) }, headers: { 'Content-Disposition': `attachment; filename="vouchline-${c.p[0].slice(0, 8)}.json"` } } }],

    ['GET', `/investigations/${R}/assistant`, c => ({ data: talk(own(me(c), c.p[0]).id).map(plain) })],
    ['POST', `/investigations/${R}/assistant/summary`, async c => {
      const u = me(c), i = own(u, c.p[0]), r = reportOf(i), lang = c.body.language ? pick(c.body, 'language', ['en', 'hi', 'hinglish'] as const) : assistant.detectLanguage(r.text.slice(0, 4000))
      const old = talk(i.id).find(m => m.role === 'summary' && m.language === lang)
      if (old) return { data: plain(old) }
      const t = await asking(assistant.summarise(provider(u), r, lang))
      own(me(c), c.p[0]) // it may have been deleted meanwhile
      return { data: say(i.id, 'summary', lang, t) }
    }],
    ['POST', `/investigations/${R}/assistant/chat`, async c => {
      const u = me(c), i = own(u, c.p[0]), question = str(c.body, 'question', 'Question', 2000, 1).trim(), past = talk(i.id).filter(m => m.role !== 'summary'), lang = assistant.detectLanguage(question, past.at(-1)?.language)
      const reply = await asking(assistant.answer(provider(u), reportOf(i), past, question, lang))
      own(me(c), c.p[0])
      return { data: [say(i.id, 'user', lang, question), say(i.id, 'assistant', lang, reply)] }
    }],
    ['DELETE', `/investigations/${R}/assistant`, c => { sql('DELETE FROM messages WHERE investigation_id = ? AND role <> \'summary\'', own(me(c), c.p[0]).id); return none }],

    ['POST', '/community', c => {
      const u = me(c), type = pick(c.body, 'target_type', ['email', 'domain', 'company', 'recruiter', 'phone'] as const), category = pick(c.body, 'category', ['payment', 'impersonation', 'phishing', 'fake_job', 'fake_offer', 'identity_theft', 'other'] as const)
      const target = str(c.body, 'target', 'Target', 320, 3).trim(), description = str(c.body, 'description', 'Description', 4000, 30).trim(), key = keyFor(type, target)
      limit(`community:${u.id}`, 10, 86_400)
      if (one('SELECT 1 FROM community WHERE reporter_id = ? AND target_key = ? AND status <> \'rejected\'', u.id, key)) throw new Http(409, 'You have already reported this.')
      const id = uid()
      sql('INSERT INTO community (id, reporter_id, target_type, target, target_key, category, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, u.id, type, target, key, category, description, now())
      audit(u.id, 'community.submitted', type)
      return { status: 201, data: reportView(one('SELECT * FROM community WHERE id = ?', id)!, true) }
    }],
    // The free text may hold personal details, so only the reporter and moderators see it.
    ['GET', '/community', c => { me(c); const q = (c.url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 200); return { data: sql('SELECT * FROM community WHERE status = \'published\' AND instr(target_key, ?) > 0 ORDER BY created_at DESC LIMIT 50', q).map(r => reportView(r)) } }],
    ['GET', '/community/mine', c => ({ data: sql('SELECT * FROM community WHERE reporter_id = ? ORDER BY created_at DESC', me(c).id).map(r => reportView(r, true)) })],
    ['POST', `/community/${R}/dispute`, c => {
      const u = me(c), statement = str(c.body, 'statement', 'Statement', 4000, 30).trim()
      limit(`dispute:${u.id}`, 10, 86_400)
      if (!one('SELECT 1 FROM community WHERE id = ? AND status = \'published\'', c.p[0])) throw new Http(404, 'This report does not exist.')
      if (one('SELECT 1 FROM disputes WHERE report_id = ? AND user_id = ? AND status = \'open\'', c.p[0], u.id)) throw new Http(409, 'Your dispute is already waiting for review.')
      sql('INSERT INTO disputes (id, report_id, user_id, statement, created_at) VALUES (?, ?, ?, ?, ?)', uid(), c.p[0], u.id, statement, now())
      audit(u.id, 'community.disputed', c.p[0])
      return { status: 201, data: { message: 'A moderator will review your dispute.' } }
    }],

    ['GET', '/moderation', c => {
      me(c, 'moderator', 'admin')
      return { data: { pending: sql('SELECT c.*, (SELECT COUNT(*) FROM community o WHERE o.target_key = c.target_key) - 1 AS same_target FROM community c WHERE status = \'pending\' ORDER BY created_at').map(r => ({ ...reportView(r, true), same_target: r.same_target })),
        disputes: sql('SELECT * FROM disputes WHERE status = \'open\' ORDER BY created_at').map(d => ({ id: d.id, statement: d.statement, created_at: d.created_at, report: reportView(one('SELECT * FROM community WHERE id = ?', d.report_id)!, true) })) } }
    }],
    ['POST', `/moderation/reports/${R}`, c => {
      const m = me(c, 'moderator', 'admin'), status = pick(c.body, 'status', ['published', 'rejected'] as const), note = str(c.body, 'note', 'Note', 1000).trim(), r = one('SELECT * FROM community WHERE id = ?', c.p[0])
      if (!r) throw new Http(404, 'This report does not exist.')
      if (r.reporter_id === m.id && status === 'published') throw new Http(403, 'Another moderator must publish your own report.')
      sql('UPDATE community SET status = ?, moderator_note = ? WHERE id = ?', status, note, r.id)
      audit(m.id, `community.${status}`, c.p[0])
      return none
    }],
    ['POST', `/moderation/disputes/${R}`, c => {
      const m = me(c, 'moderator', 'admin'), status = pick(c.body, 'status', ['upheld', 'declined'] as const), d = one('SELECT * FROM disputes WHERE id = ? AND status = \'open\'', c.p[0])
      if (!d) throw new Http(404, 'This dispute does not exist.')
      sql('UPDATE disputes SET status = ? WHERE id = ?', status, d.id)
      if (status === 'upheld') sql('UPDATE community SET status = \'rejected\' WHERE id = ?', d.report_id)
      audit(m.id, `dispute.${status}`, c.p[0])
      return none
    }],

    ['GET', '/admin/overview', c => {
      me(c, 'admin')
      const n = (t: string) => num(`SELECT COUNT(*) AS n FROM ${t}`)
      return { data: { users: n('users'), investigations: n('investigations'), pending_reports: n('community WHERE status = \'pending\''), open_disputes: n('disputes WHERE status = \'open\''), levels: counts('SELECT level AS k, COUNT(*) AS n FROM investigations GROUP BY level'), database: 'ok', model: ml.status(),
        integrations: [['DNS and RDAP lookups', env.LIVE_CHECKS !== 'off', 'Domain age and mail records'], ['Google Safe Browsing', !!env.SAFE_BROWSING_KEY, 'Known phishing sites'], ['URLhaus', !!env.URLHAUS_KEY, 'Known malware links'], ['AI assistant', !!ai, 'Summaries, chat and AI review, with user consent'], ['Outgoing email', false, 'Password reset messages']].map(([name, configured, purpose]) => ({ name, configured, purpose })) } }
    }],
    ['GET', '/admin/users', c => {
      me(c, 'admin')
      const q = (c.url.searchParams.get('q') ?? '').trim().toLowerCase()
      return { data: sql('SELECT id, email, role, disabled, created_at, (SELECT COUNT(*) FROM investigations i WHERE i.user_id = u.id) AS investigations FROM users u WHERE instr(email, ?) > 0 ORDER BY created_at DESC LIMIT 100', q).map(u => ({ ...u, disabled: !!u.disabled })) }
    }],
    ['PATCH', `/admin/users/${R}`, c => {
      const a = me(c, 'admin'), id = c.p[0]
      if (id === a.id) throw new Http(400, 'You cannot change your own access.')
      if (!one('SELECT 1 FROM users WHERE id = ?', id)) throw new Http(404, 'This account does not exist.')
      if (c.body.role) sql('UPDATE users SET role = ? WHERE id = ?', pick(c.body, 'role', ['user', 'moderator', 'admin'] as const), id)
      if (typeof c.body.disabled === 'boolean') { sql('UPDATE users SET disabled = ? WHERE id = ?', +c.body.disabled, id); if (c.body.disabled) sql('DELETE FROM sessions WHERE user_id = ?', id) }
      audit(a.id, 'admin.user_changed', `${id} ${JSON.stringify({ role: c.body.role, disabled: c.body.disabled })}`)
      return none
    }],
    ['GET', '/admin/audit', c => { me(c, 'admin'); return { data: sql('SELECT * FROM audit ORDER BY id DESC LIMIT 100') } }],

    // Used by scripts/admin.mjs. Off unless ADMIN_KEY is set.
    ['POST', '/operator', c => {
      limit(`operator:${c.ip}`, 10, HOUR)
      if (!env.ADMIN_KEY || !same(c.req.headers.get('X-Admin-Key') ?? '', env.ADMIN_KEY)) throw new Http(403, 'The admin key is wrong.')
      const u = one('SELECT * FROM users WHERE email = ?', emailOf(c.body))
      if (!u) throw new Http(404, 'No account has that email. Register in the app first.')
      if (pick(c.body, 'action', ['role', 'reset'] as const) === 'reset') { audit(null, 'operator.reset_link', String(u.id)); return { data: { link: resetLink(c, u) } } }
      const role = pick(c.body, 'role', ['user', 'moderator', 'admin'] as const)
      sql('UPDATE users SET role = ? WHERE id = ?', role, u.id)
      audit(null, 'operator.set_role', `${u.id} ${role}`)
      return { data: { role } }
    }],
  ]
  const table = routes.map(([m, p, h]) => [m, new RegExp(`^/api${p}$`), h] as const)

  async function handle(req: Request): Promise<Reply> {
    const url = new URL(req.url), origin = req.headers.get('Origin')
    const match = table.flatMap(([m, rx, h]) => { const p = m === req.method && rx.exec(url.pathname); return p ? [{ h, p: p.slice(1) }] : [] })[0]
    if (!match) throw new Http(404, 'Not found')
    let body: Record<string, unknown> = {}
    if (req.method !== 'GET') {
      // Another site cannot add this header without a CORS preflight, which is never granted.
      if (req.headers.get('X-Vouchline') !== '1' || (origin && origin !== url.origin)) throw new Http(403, 'The request came from an unknown place.')
      if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) throw new Http(413, 'The request is too large.')
      const type = req.headers.get('Content-Type') ?? ''
      try {
        if (type.includes('json')) body = await req.json()
        else if (type.includes('form-data')) body = Object.fromEntries(await req.formData())
      } catch { throw new Http(422, 'The request could not be read.') }
      if (typeof body !== 'object' || !body || Array.isArray(body)) throw new Http(422, 'The request could not be read.')
    }
    return match.h({ req, url, p: match.p, body, ip: req.headers.get('CF-Connecting-IP') ?? 'local' })
  }

  return async (req: Request): Promise<Response> => {
    let r: Reply
    try { r = await handle(req) } catch (e) {
      if (e instanceof Http) r = { status: e.status, data: { detail: e.message }, headers: e.headers }
      else { console.error((e as Error).stack); r = { status: 500, data: { detail: 'Something went wrong on the server. Please try again.' } } }
    }
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...r.headers }
    return r.data === undefined ? new Response(null, { status: r.status ?? 200, headers }) : Response.json(r.data, { status: r.status ?? 200, headers })
  }
}
