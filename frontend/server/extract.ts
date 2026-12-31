/** Pull entities out of free text. No network. */
import { Parser } from 'htmlparser2'
import { parse as parseHost } from 'tldts'
import { NOT_ORG, uniq } from './types.ts'

const EMAIL = String.raw`(?<![\w.+-])([a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z]{2,24})(?![\w-])`
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'\])}]+/gi
const BARE = /(?<![@\w./-])((?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z]{2,24})(\/[^\s<>"'\])}]*)?(?![\w@])/gi
const PHONE = /(?<![\w.])(\+?\d[\d\s().-]{8,16}\d)(?!\w)/g
const MONEY = /(?:(?:₹|\$|€|£|\brs\.?|\binr|\busd|\beur|\bgbp)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:lakhs?|lacs?|lpa|k|crores?|million)\b)?|\b\d[\d,]*(?:\.\d+)?\s*(?:\/-|rupees|rs\b|inr\b|usd\b|dollars|euros|pounds|lpa\b|lakhs?\b|usdt\b))/gi
const FILES = new Set(['pdf', 'docx', 'doc', 'txt', 'png', 'jpg', 'jpeg', 'zip', 'exe', 'js', 'py', 'html', 'xlsx', 'apk'])

export function splitDomain(host: string) {
  const r = parseHost(host.toLowerCase().replace(/^\.+|\.+$/g, ''), { validateHostname: false })
  const ok = !!r.domain && !!(r.isIcann || r.isPrivate)
  return { sub: ok ? r.subdomain ?? '' : '', name: ok ? r.domainWithoutSuffix ?? '' : '', reg: ok ? r.domain! : '' }
}
/** jobs.mail.acme.co.in -> acme.co.in, or '' when it is not a real domain. */
export function registrable(hostOrEmail: string): string {
  let h = hostOrEmail.trim().toLowerCase()
  if (h.includes('://')) { try { h = new URL(h).hostname } catch { return '' } }
  h = h.slice(h.lastIndexOf('@') + 1).split(/[/?#:]/)[0]
  return h && !/^[\d.]+$/.test(h) ? splitDomain(h).reg : ''
}

export const isEmail = (s: string) => new RegExp(`^${EMAIL}$`, 'i').test(s)
export const emails = (t: string) => uniq([...t.matchAll(new RegExp(EMAIL, 'gi'))].map(m => m[1].toLowerCase()))
export function urls(t: string): string[] {
  const out = [...t.matchAll(URL_RE)].map(m => m[0].replace(/[.,;:!?*_]+$/, '')).map(u => (u.includes('://') ? u : 'http://' + u))
  for (const m of t.replace(new RegExp(EMAIL, 'gi'), ' ').replace(URL_RE, ' ').matchAll(BARE)) {
    const host = m[1].toLowerCase()
    // "done.Please" style typos: demand lower case or a path
    if (registrable(host) && !FILES.has(host.split('.').at(-1)!) && (m[1] === host || m[2])) out.push('http://' + host + (m[2] ?? '').replace(/[.,;:!?]+$/, ''))
  }
  return uniq(out)
}
export const phones = (t: string) => uniq([...t.replace(URL_RE, ' ').matchAll(PHONE)].map(m => m[1]).filter(p => {
  const n = p.replace(/\D/g, '').length
  return n >= 10 && n <= 15 && !/^\d{4}-\d{2}-\d{2}/.test(p)
}).map(p => p.trim()))
export const money = (t: string) => uniq([...t.matchAll(MONEY)].map(m => m[0].trim()))

const ORG = String.raw`([A-Z][\w&'’.-]*(?:[ ](?:[A-Z][\w&'’.-]*|of|and|&)){0,4})`
const COMPANY = [
  /\b(?:company|employer|organi[sz]ation)(?:\s+name)?\s*[:\-–]\s*([^\n,;|]{2,80})/gi,
  new RegExp(String.raw`\b(?:from|at|with|join|joining|behalf of|representing)\s+(?:the\s+)?(?:HR\s+(?:team|department)\s+(?:of|at)\s+)?` + ORG, 'g'),
  new RegExp(ORG + String.raw`\s+(?:is hiring|is looking for|Recruitment Team|HR Team|HR Department|Careers|Talent Acquisition)\b`, 'g'),
]
export function companyClaims(t: string): string[] {
  const out: string[] = []
  for (const rx of COMPANY) for (const m of t.matchAll(rx)) {
    const n = m[1].split('. ')[0].replace(/^[ .,\-:]+|[ .,\-:]+$/g, '')
    if (n.length > 1 && !NOT_ORG.has(n.toLowerCase()) && !NOT_ORG.has(n.split(/\s+/)[0].toLowerCase())) out.push(n)
  }
  return uniq(out).slice(0, 6)
}
const PERSON = [
  /(?:recruiter|contact person|hr manager|hiring manager)(?:\s+name)?\s*[:\-–]\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})/,
  /\b(?:I am|I'm|[Tt]his is|[Mm]y name is)\s+([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})\b/,
  /(?:Regards|Sincerely|Thanks|Thank you),?\s*\n+\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})\s*(?:\n|$)/,
]
export function recruiterClaim(t: string): string | null {
  for (const p of PERSON) { const m = p.exec(t); if (m) return m[1] }
  return null
}

const SKIP = new Set(['script', 'style', 'noscript', 'template']), BLOCK = new Set(['p', 'br', 'div', 'li', 'tr', 'h1', 'h2', 'h3'])
/** Reads markup as text. Nothing in it runs. */
export function parseHtml(raw: string) {
  let text = '', title = '', passwords = 0, skip = 0, inTitle = false
  const p = new Parser({
    onopentag(n, a) { if (SKIP.has(n)) skip++; else if (n === 'title') inTitle = true; else if (n === 'input' && a.type?.toLowerCase() === 'password') passwords++; else if (BLOCK.has(n)) text += '\n' },
    onclosetag(n) { if (SKIP.has(n)) skip = Math.max(0, skip - 1); else if (n === 'title') inTitle = false },
    ontext(d) { if (inTitle) title += d; else if (!skip) text += d },
  }, { decodeEntities: true })
  p.write(raw); p.end()
  return { text, title, passwords }
}
export const htmlToText = (raw: string) => parseHtml(raw).text.replace(/[ \t\r\f]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim()
