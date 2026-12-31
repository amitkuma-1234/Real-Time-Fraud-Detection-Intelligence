/** Raw message parsing, header authentication and sender identity. */
import PostalMime, { addressParser } from 'postal-mime'
import { imitates, inspectDomain, matchCompany } from './domains.ts'
import { htmlToText, registrable } from './extract.ts'
import { DISPOSABLE, FREE_MAIL, finding, source, type Context, type Finding, type Part } from './types.ts'

export const AGENT = 'email_fraud'
const RUNS = /\.(exe|scr|js|vbs|bat|cmd|msi|apk|iso|img|lnk|hta|jar|ps1|docm|xlsm|html?|svg)$/i
const HEADER = /^(?:Return-Path|Received|Delivered-To|From|Date|Subject|To|Message-ID|MIME-Version|Authentication-Results|DKIM-Signature|ARC-[\w-]+|X-[\w-]+|Reply-To)\s*:/i

export interface Email { from_name: string; from_addr: string; reply_to: string; return_path: string; subject: string; date: string; message_id: string; received: string[]; auth_results: string[]; dkim_domains: string[]; attachments: string[]; body: string }

/** True when the text opens with a real header block, not just a pasted 'From:' line. */
export function looksRaw(text: string): boolean {
  let n = 0
  for (const ln of text.trimStart().split(/\r?\n/, 80)) {
    if (!ln.trim()) break
    if (HEADER.test(ln)) n++
    else if (!/^\s/.test(ln) && !/^[\w-]+:\s/.test(ln)) break
  }
  return n >= 2
}

const address = (v: string) => { const a = addressParser(v)[0]; return { name: a?.name ?? '', addr: (a && 'address' in a ? a.address ?? '' : '').toLowerCase() } }

export async function parse(raw: string): Promise<Email> {
  const src = raw.trimStart(), m = await PostalMime.parse(src)
  // Read the headers ourselves: their order matters, and the top one is the only one we can trust.
  const block = src.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  const all = (name: string) => block.filter(l => l.toLowerCase().startsWith(`${name}:`)).map(l => l.slice(name.length + 1).replace(/\s+/g, ' ').trim())
  const from = address(all('from')[0] ?? '')
  return {
    from_name: m.from?.name || from.name, from_addr: from.addr, reply_to: address(all('reply-to')[0] ?? '').addr, return_path: address(all('return-path')[0] ?? '').addr,
    subject: m.subject ?? '', date: all('date')[0] ?? '', message_id: all('message-id')[0] ?? '', received: all('received').slice(0, 20), auth_results: all('authentication-results').slice(0, 5),
    dkim_domains: all('dkim-signature').flatMap(h => /\bd=([^;\s]+)/.exec(h)?.[1].toLowerCase() ?? []),
    attachments: m.attachments.flatMap(a => a.filename ?? []).slice(0, 30), body: (m.text?.trim() || htmlToText(m.html ?? '')).trim(),
  }
}

/** Results written by the receiving server. Lower headers could have been added by the sender. */
export function authVerdicts(p: Email): Record<'spf' | 'dkim' | 'dmarc', string | null> {
  const get = (m: string) => new RegExp(String.raw`\b${m}\s*=\s*(\w+)`, 'i').exec(p.auth_results[0] ?? '')?.[1].toLowerCase() ?? null
  return { spf: get('spf'), dkim: get('dkim'), dmarc: get('dmarc') }
}

export function headerFindings(p: Email): Finding[] {
  const out: Finding[] = [], src = source('Message headers (as pasted)'), dom = registrable(p.from_addr)
  const add = (f: Part) => out.push(finding(AGENT, 'email', { source: src, ...f }))
  if (!p.auth_results.length) add({ kind: 'unknown', polarity: 'neutral', root: 'auth', title: 'SPF, DKIM and DMARC results are not available', detail: 'The pasted message has no Authentication-Results header, so nothing can be said about whether it passed.' })
  else for (const [name, res] of Object.entries(authVerdicts(p))) {
    const label = name.toUpperCase(), dmarc = name === 'dmarc', excerpt = `${name}=${res}`
    if (res === null) add({ kind: 'unknown', polarity: 'neutral', root: `auth:${name}`, title: `No ${label} result was recorded`, detail: 'The receiving server did not report it.' })
    else if (res === 'pass') add({ kind: 'confirmed_fact', polarity: dmarc ? 'reassuring' : 'neutral', root: `auth:${name}`, excerpt, title: `${label} passed, according to the receiving server`, detail: `The message was authorised by ${dom || 'the sending domain'}. That shows where it came from, not that the sender is honest.` })
    else if (['fail', 'softfail', 'permerror', 'quarantine', 'reject'].includes(res)) add({ kind: 'confirmed_fact', severity: dmarc ? 'critical' : 'medium', confidence: dmarc ? 0.88 : 0.7, root: 'auth_fail', excerpt, title: `${label} check: ${res}`,
      detail: dmarc ? 'The From address could not be authenticated, which is what a spoofed sender looks like.' : 'One authentication check failed. Forwarding can cause this too.' })
    else add({ kind: 'confirmed_fact', polarity: 'neutral', root: `auth:${name}`, excerpt, title: `${label} result: ${res}`, detail: 'Neither a pass nor a failure.' })
  }
  if (p.reply_to && registrable(p.reply_to) !== dom) {
    const free = FREE_MAIL.has(registrable(p.reply_to)) && !FREE_MAIL.has(dom)
    add({ kind: 'confirmed_fact', severity: free ? 'high' : 'medium', confidence: free ? 0.85 : 0.7, root: 'reply_to', excerpt: `Reply-To: ${p.reply_to}`, title: 'Replies go to a different domain', detail: `The message says it is from ${p.from_addr || 'an unknown address'}, but your answer would go to ${p.reply_to}.` })
  }
  if (p.return_path && dom && !['', dom].includes(registrable(p.return_path))) add({ kind: 'confirmed_fact', severity: 'low', confidence: 0.4, root: 'return_path', excerpt: `Return-Path: ${p.return_path}`, title: 'Bounce address uses another domain', detail: 'Normal for bulk mail services, so this is a weak sign.' })
  const shown = /[\w.+-]+@[\w.-]+\.\w+/.exec(p.from_name)
  if (shown && registrable(shown[0]) !== dom) add({ kind: 'confirmed_fact', severity: 'high', confidence: 0.9, root: 'display_name', excerpt: `${p.from_name} <${p.from_addr}>`, title: 'The display name shows a different email address', detail: 'The visible name contains one address while the message was sent from another.' })
  if (p.received.length) add({ kind: 'confirmed_fact', polarity: 'neutral', root: 'received', excerpt: p.received.at(-1)!.slice(0, 240), title: `${p.received.length} mail hops recorded`, detail: 'The earliest hop is quoted. Senders can forge the lower entries.' })
  return out
}

export function attachmentFindings(names: string[]): Finding[] {
  const bad = names.filter(n => RUNS.test(n) || /\.(?:pdf|docx?|jpe?g|png)\.\w+$/i.test(n))
  return !bad.length ? [] : [finding(AGENT, 'email', { kind: 'confirmed_fact', severity: 'high', confidence: 0.85, root: 'attachment', excerpt: bad.join(', ').slice(0, 240), title: 'Attachment type can run code',
    detail: 'Do not open it. Job documents are normally plain PDF or DOCX files. The attachment was not opened here.', source: source('Message attachments') })]
}

/** Who controls this address, and does that fit the company it claims? */
export async function senderFindings(addr: string, companies: string[], ctx: Context, live: boolean): Promise<Finding[]> {
  const out: Finding[] = [], dom = registrable(addr), company = ctx.company || companies[0] || ''
  const add = (f: Part) => out.push(finding(AGENT, 'email', { excerpt: addr, ...f }))
  const listed = source(ctx.company_website ? 'Website you supplied' : 'Vouchline domain reference list')
  if (!dom) { add({ kind: 'confirmed_fact', severity: 'medium', root: 'bad_sender', title: 'The sender address is not a valid public address', detail: 'No public domain could be read from it.' }); return out }
  if (DISPOSABLE.has(dom)) { add({ kind: 'confirmed_fact', severity: 'high', confidence: 0.9, root: 'sender_domain', title: 'Disposable email service', detail: `${dom} provides throwaway mailboxes. No employer recruits from one.` }); return out }
  if (FREE_MAIL.has(dom)) {
    const [rel, official] = company ? matchCompany(dom, company, ctx.company_website) : ['unrelated', '']
    if (rel === 'mismatch') add({ severity: 'high', confidence: 0.75, root: 'sender_domain', title: `Free mailbox used in the name of ${company}`, detail: `${company} has its own domain (${official}). Its recruiters would normally write from it. Agencies and individuals may not.` })
    else add({ severity: 'low', confidence: 0.5, root: 'sender_domain', title: 'Sent from a free email provider', detail: 'Small businesses and independent recruiters often use these, so on its own this proves nothing.' })
    return out
  }
  const copy = imitates(dom, ctx.company_website, ctx.company || 'company')
  if (copy) add({ category: 'domain', severity: 'critical', confidence: 0.85, root: `imitation:${dom}`, title: `${dom} imitates ${copy.official}`, detail: `The domain ${copy.how}. ${copy.official} belongs to the real company; ${dom} is not on our list of its domains.`, source: source('Vouchline domain reference list') })
  else if (company) {
    const [rel, official] = matchCompany(dom, company, ctx.company_website)
    if (rel === 'official') add({ category: 'company', kind: 'confirmed_fact', polarity: 'reassuring', root: 'sender_domain', title: `${dom} is a domain of ${company}`, detail: 'The address uses the company\'s own domain. From addresses can be forged, so check the authentication results too.', source: listed })
    else if (rel === 'mismatch') add({ category: 'company', severity: 'high', confidence: 0.75, root: 'sender_domain', title: `${dom} is not ${company}'s known domain`, detail: `Expected something like ${official}. A staffing agency would explain this; ask which company employs the sender.`, source: listed })
    else if (rel === 'consistent') add({ category: 'company', kind: 'inference', polarity: 'neutral', root: 'sender_domain', title: `${dom} resembles the name ${company}`, detail: 'The names fit, but anyone can register a fitting domain. Not independently verified.' })
    else add({ category: 'company', severity: 'medium', confidence: 0.55, root: 'sender_domain', title: `${dom} does not resemble ${company}`, detail: 'The sender\'s domain and the claimed company have nothing in common by name.' })
  } else add({ kind: 'unknown', polarity: 'neutral', root: 'sender_domain', title: 'No company name to compare with the sender', detail: 'Add the company name to check the match.' })
  return [...out, ...await inspectDomain(dom, AGENT, live, true)]
}
