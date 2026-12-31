/** One investigation: read, run the specialists together, reconcile, score, recommend. */
import { matchCompany } from './domains.ts'
import { documentFindings } from './document.ts'
import * as mail from './email.ts'
import type { Env } from './env.ts'
import * as x from './extract.ts'
import * as links from './links.ts'
import { LLMUnavailable, reviewFindings, type Provider } from './llm.ts'
import * as ml from './ml.ts'
import * as patterns from './patterns.ts'
import { assess, dedupe, type Assessment } from './scoring.ts'
import { DISPOSABLE, FREE_MAIL, REFERENCES, finding, now, source, uniq, words, type Context, type Doc, type Finding, type Part } from './types.ts'

export const KINDS = ['email', 'job_posting', 'document', 'url', 'conversation', 'recruiter']
export const EMPTY: Context = { company: '', company_website: '', recruiter_name: '', recruiter_email: '', linkedin_url: '' }
export interface Entities { sender: string; emails: string[]; urls: string[]; phones: string[]; money: string[]; companies: string[]; recruiter: string | null; words: number }
interface Trace { agent: string; status: 'done' | 'failed' | 'timeout' | 'skipped'; ms: number; note: string }
export interface Report {
  kind: string; generated_at: string; assessment: Assessment; entities: Entities; email: Omit<mail.Email, 'body'> | null; document: Omit<Doc, 'text'> | null; text: string
  findings: (Finding & { id: string })[]; actions: string[]; questions: string[]; references: (typeof REFERENCES)[string][]; trace: Trace[]; live_checks: boolean; model_version: string; limitations: string[]
}
interface State { ctx: Context; doc: Doc | null; live: boolean; kind: string; email: mail.Email | null; ent: Entities; body: string; community: Finding[]; env: Env }

function classify(text: string, hint: string, doc: boolean, raw: boolean): string {
  if (KINDS.includes(hint)) return hint
  if (raw) return 'email'
  if (doc) return 'document'
  const t = text.trim()
  if (/^\S+$/.test(t)) return x.isEmail(t) ? 'recruiter' : x.urls(t).length ? 'url' : 'conversation'
  if (/^(?:from|subject|to)\s*:/im.test(t)) return 'email'
  if (/^\s*\[?\d{1,2}[/:.]\d{1,2}.{0,24}?(?:-|\])\s*[^:\n]{1,40}:/m.test(t)) return 'conversation'
  const hits = t.match(/\b(?:responsibilities|requirements|qualifications|job description|job title|experience required|key skills|we are looking for|about the role|benefits)\b/gi)?.length ?? 0
  if (hits >= 2) return 'job_posting'
  return /\b(?:dear|regards|sincerely|hi|hello)\b/i.test(t) ? 'email' : hits ? 'job_posting' : 'conversation'
}

/** The From name, when it looks like a person rather than 'HR Team'. */
function person(p: mail.Email | null): string | null {
  const n = p?.from_name.trim() ?? ''
  return /^\p{L}+(?:[ .'-]+\p{L}+){1,3}\.?$/u.test(n) && !/\b(?:hr|team|desk|careers?|jobs?|recruit\w*|talent|hiring|support|department|no-?reply)\b|@/i.test(n) ? n : null
}

function jobPosting({ ent, body }: State): Finding[] {
  const out = ml.assessJobText(body), add = (f: Part) => out.push(finding('job_posting', 'job', f))
  if (ent.words >= 40) {
    if (!ent.companies.length) add({ severity: 'medium', confidence: 0.6, root: 'no_company', title: 'No employer is named', detail: 'You cannot check an employer the advert does not name. Agencies sometimes withhold it at first.' })
    if (!/\b(?:responsib\w+|you will|duties|role involves|your role|day[- ]to[- ]day|key skills|requirements?)\b/i.test(body)) add({ severity: 'low', confidence: 0.6, root: 'vague_job', title: 'The work itself is not described', detail: 'There are no clear duties or requirements.' })
  }
  return out
}

/** Consistency of the supplied facts. Nothing private is looked up. */
function recruiter({ ent, ctx }: State): Finding[] {
  const out: Finding[] = [], add = (f: Part) => out.push(finding('recruiter_identity', 'recruiter', f)), name = ent.recruiter, home = ent.sender ? x.registrable(ent.sender) : '', local = ent.sender.split('@')[0]
  if (name && local && !FREE_MAIL.has(home)) {
    const parts = (name.toLowerCase().match(/[a-z]+/g) ?? []).filter(p => p.length > 2), flat = local.replace(/[^a-z]/g, '')
    const generic = /\b(?:hr|jobs?|careers?|recruit\w*|talent|hiring|info|contact|noreply|no-reply|team)\b/.test(local.replace(/[._-]/g, ' '))
    if (parts.length && !generic && !parts.some(p => flat.includes(p)) && flat !== words(name.toLowerCase()).map(p => p[0]).join('')) add({ severity: 'low', confidence: 0.5, root: 'name_mismatch', excerpt: ent.sender, title: 'The name and email address do not match', detail: `The sender signs as ${name}, but the address does not contain that name.` })
  }
  const others = uniq(ent.emails.map(x.registrable)).filter(d => d && d !== home).sort()
  if (home && FREE_MAIL.has(home) && others.some(d => !FREE_MAIL.has(d) && !DISPOSABLE.has(d))) add({ severity: 'medium', confidence: 0.6, root: 'mixed_identity', excerpt: others.join(', ').slice(0, 240), title: 'Contact details mix a free mailbox with a company domain', detail: 'Copying a real company\'s address next to a private contact is a way to look genuine. Write to the company address to check.' })
  if (ctx.linkedin_url) {
    const src = source('Address you supplied')
    if (x.registrable(ctx.linkedin_url) === 'linkedin.com' && /linkedin\.com\/in\/[\w%-]+/.test(ctx.linkedin_url)) add({ kind: 'unknown', polarity: 'neutral', root: 'linkedin', excerpt: ctx.linkedin_url, title: 'LinkedIn profile was not opened', detail: 'LinkedIn does not permit automated reading. A profile does not prove identity either: message the person there and ask whether they contacted you.', source: src })
    else add({ severity: 'medium', confidence: 0.7, root: 'linkedin', excerpt: ctx.linkedin_url, title: 'That is not a LinkedIn profile address', detail: 'Personal profiles start with linkedin.com/in/.', source: src })
  }
  add(name ? { kind: 'claim', polarity: 'neutral', root: 'recruiter_claim', title: `The sender presents themselves as ${name}`, detail: 'This is a claim. Nothing public was found or searched that confirms it.' }
    : { kind: 'unknown', polarity: 'neutral', root: 'recruiter_claim', title: 'No recruiter name was found', detail: 'Ask for the person\'s full name and job title.' })
  return out
}

/** Do all the contact points agree about which company this is? */
function company({ ent, ctx, community }: State): Finding[] {
  const out: Finding[] = [], add = (f: Part) => out.push(finding('company_intelligence', 'company', f)), name = ent.companies[0]
  if (!name) add({ kind: 'unknown', polarity: 'neutral', root: 'company_claim', title: 'No company name was found', detail: 'Add it to compare it with the sender and links.' })
  else {
    add({ kind: ctx.company ? 'unknown' : 'claim', polarity: 'neutral', root: 'company_claim', title: `Company named: ${name}`, detail: 'Registration was not checked: no company registry is connected. Look the company up in your country\'s official register.' })
    const official = uniq([...ent.emails, ent.sender, ...ent.urls].map(x.registrable)).filter(d => d && matchCompany(d, name, ctx.company_website)[0] === 'official').sort()[0]
    if (official) add({ kind: 'confirmed_fact', polarity: 'neutral', root: 'official_domain', title: `${official} is mentioned and belongs to ${name}`, detail: 'Mentioning a real address does not link the sender to it.', source: source(ctx.company_website ? 'Website you supplied' : 'Vouchline domain reference list') })
  }
  return [...out, ...community]
}

export const AGENTS: Record<string, { label: string; when: (s: State) => boolean; run: (s: State) => Finding[] | Promise<Finding[]> }> = {
  scam_pattern: { label: 'Scam patterns', when: () => true, run: s => { const f = patterns.scan(s.body), q = patterns.sequence(s.body, f); return q ? [...f, q] : f } },
  recruiter_identity: { label: 'Recruiter identity', when: () => true, run: recruiter },
  company_intelligence: { label: 'Company', when: () => true, run: company },
  email_fraud: { label: 'Email and sender', when: s => !!(s.ent.sender || s.email || s.kind === 'email'), run: async s => [
    ...(s.email ? [...mail.headerFindings(s.email), ...mail.attachmentFindings(s.email.attachments)]
      : s.kind === 'email' ? [finding(mail.AGENT, 'email', { kind: 'unknown', polarity: 'neutral', root: 'auth', title: 'No email headers were supplied', detail: 'SPF, DKIM and DMARC cannot be judged. In Gmail, use \'Show original\' and paste everything.' })] : []),
    ...(s.ent.sender ? await mail.senderFindings(s.ent.sender, s.ent.companies, s.ctx, s.live) : [])] },
  url_security: { label: 'Links', when: s => s.ent.urls.length > 0, run: s => links.analyse(s.ent.urls, s.ent.companies[0] ?? '', s.ctx, s.live, s.env) },
  document: { label: 'Document', when: s => !!s.doc, run: s => documentFindings(s.doc!) },
  job_posting: { label: 'Job advert', when: s => s.kind === 'job_posting', run: jobPosting },
}
export const limits = { agentMs: 40_000 }
const count = (n: number) => `${n} finding${n === 1 ? '' : 's'}`

/** One failing specialist must not lose the report. */
async function specialist(name: string, s: State): Promise<{ found: Finding[]; trace: Trace }> {
  const t0 = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const found = await Promise.race([Promise.resolve().then(() => AGENTS[name].run(s)), new Promise<never>((_, no) => { timer = setTimeout(() => no(new DOMException('', 'TimeoutError')), limits.agentMs) })])
    return { found, trace: { agent: name, status: 'done', ms: Date.now() - t0, note: count(found.length) } }
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError'
    console.error(`agent ${name} failed: ${(e as Error).name}`)
    return { found: [finding(name, name === 'job_posting' ? 'job' : 'content', { kind: 'unknown', polarity: 'neutral', root: `failed:${name}`, title: `${AGENTS[name].label} check did not finish`, detail: 'Its results are missing from this report. Run the check again later.' })],
      trace: { agent: name, status: timeout ? 'timeout' : 'failed', ms: Date.now() - t0, note: 'This part of the check did not finish' } }
  } finally { clearTimeout(timer) }
}

async function aiReview(s: State, found: Finding[], ai: Provider | null, wanted: boolean): Promise<{ found: Finding[]; questions: string[]; trace: Trace }> {
  const t0 = Date.now(), trace = (status: Trace['status'], note: string): Trace => ({ agent: 'context_review', status, ms: Date.now() - t0, note })
  if (!wanted || !ai) return { found: [], questions: [], trace: trace('skipped', wanted ? 'Not used: no provider configured on this server' : 'Not used: you did not opt in') }
  try { const r = await reviewFindings(s.body, found, ai); return { ...r, trace: trace('done', count(r.found.length)) } } catch (e) {
    return { found: [], questions: [], trace: trace('failed', e instanceof LLMUnavailable ? e.message : 'The review did not finish') }
  }
}

function recommend(fs: Finding[], level: string, name: string): string[] {
  const roots = fs.filter(f => f.polarity === 'risk').map(f => f.root), has = (...r: string[]) => r.some(k => roots.includes(k)), starts = (...p: string[]) => roots.some(r => p.some(k => r.startsWith(k))), a: string[] = []
  if (level === 'insufficient') a.push('Add the full message, the sender\'s address or the link, then check again.')
  if (has('payment', 'cheque_return', 'crypto_payment', 'task_scam')) a.push('Do not pay anything, even if they say it is refundable.', 'If you have already paid, call your bank now and ask them to stop or dispute the payment.')
  if (has('otp_password')) a.push('Do not share any code, PIN or password. If you did, change it and tell your bank.')
  if (has('identity_documents', 'bank_details')) a.push('Hold back ID and bank details until you have a contract you have checked with the employer.')
  if (has('remote_access', 'unknown_install', 'download', 'attachment') || starts('doc:')) a.push('Do not open the attachment or install anything they send.')
  if (starts('imitation:', 'listed:', 'subdomain:')) a.push('Do not enter details on that site. Type the company\'s address yourself.')
  a.push(`Contact ${name} through its own website and ask whether this job and this recruiter are real. Do not use contact details from the message.`)
  a.push(level === 'critical' || level === 'high' ? 'Keep the messages and any payment records, then report them to the police or your national cybercrime service. In India, call 1930 or use cybercrime.gov.in.' : 'Look for the same vacancy on the company\'s own careers page.')
  return a
}

/** The text the report marks up: for a raw email, the readable headers and the body. */
const shown = (p: mail.Email) => [p.from_name ? `From: ${p.from_name} <${p.from_addr}>` : `From: ${p.from_addr}`, ...(p.reply_to ? [`Reply-To: ${p.reply_to}`] : []), ...(p.return_path ? [`Return-Path: ${p.return_path}`] : []), `Subject: ${p.subject}`, '', p.body].join('\n')

export interface Options { kind?: string; ctx?: Context; doc?: Doc | null; live?: boolean; ai?: Provider | null; review?: boolean; env?: Env; community?: (targets: string[]) => Finding[] }
export async function investigate(input: string, o: Options = {}): Promise<Report> {
  const ctx = o.ctx ?? EMPTY, doc = o.doc ?? null, live = o.live ?? true, env = o.env ?? { SECRET_KEY: '' }
  const text = doc?.text ? `${input}\n\n${doc.text}`.trim() : input, raw = mail.looksRaw(text), email = raw ? await mail.parse(text) : null
  const kind = classify(text, o.kind ?? '', !!doc, raw), body = email ? `${email.subject}\n${email.body}` : text, mails = x.emails(body)
  const sender = ctx.recruiter_email.trim().toLowerCase() || email?.from_addr || /^from\s*:.*?([\w.+-]+@[\w.-]+\.\w+)/im.exec(body)?.[1].toLowerCase() || mails[0] || ''
  const ent: Entities = { sender, emails: mails, urls: x.urls(body), phones: x.phones(body), money: x.money(body).slice(0, 12), companies: ctx.company ? [ctx.company] : x.companyClaims(body), recruiter: ctx.recruiter_name || x.recruiterClaim(body) || person(email), words: words(body).length }
  const blob = `${text}\n${ctx.recruiter_email}`, seen = x.emails(blob)
  const community = o.community?.(uniq([...seen, ...seen.map(x.registrable).filter(d => !FREE_MAIL.has(d)), ...x.urls(blob).map(x.registrable)]).filter(Boolean)) ?? []
  const s: State = { ctx, doc, live, kind, email, ent, body, community, env }

  const runs = await Promise.all(Object.keys(AGENTS).filter(n => AGENTS[n].when(s)).map(n => specialist(n, s)))
  const first = runs.flatMap(r => r.found), ai = await aiReview(s, first, o.ai ?? null, !!o.review), all = dedupe([...first, ...ai.found])
  const good = all.find(f => f.polarity === 'reassuring'), bad = all.find(f => f.polarity === 'risk' && (f.severity === 'high' || f.severity === 'critical'))
  if (good && bad) all.push(finding('cross_source', 'content', { kind: 'inference', polarity: 'neutral', root: 'contradiction', title: 'The evidence points both ways', detail: `“${good.title}” is reassuring, yet “${bad.title}” is serious. A real domain or a passed check does not cancel out a harmful request.`, source: source('Comparison of findings above') }))
  const assessment = assess(all, ent.words, all.filter(f => f.kind === 'confirmed_fact').length)
  return {
    kind, generated_at: now(), assessment, entities: ent, email: email && (({ body: _, ...rest }) => rest)(email), document: doc && (({ text: _, ...rest }) => rest)(doc),
    text: (email ? shown(email) : body).slice(0, 60_000), findings: all.map((f, i) => ({ id: `F${i + 1}`, ...f })), actions: recommend(all, assessment.level, ent.companies[0] ?? 'the company'), questions: ai.questions,
    references: uniq(all.filter(f => f.polarity === 'risk' && f.reference).map(f => f.reference!)).map(k => REFERENCES[k]),
    trace: [{ agent: 'intake', status: 'done', ms: 0, note: `Read as: ${kind.replace('_', ' ')}` }, ...runs.map(r => r.trace), ai.trace], live_checks: live, model_version: ml.status().version,
    limitations: ['This is an automated assessment, not a legal finding about any person or company.', 'Scam sites and senders change quickly. The checks describe the moment the report was made.'],
  }
}
