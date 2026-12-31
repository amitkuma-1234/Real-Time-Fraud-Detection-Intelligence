/** Domain identity: lookalikes, company match, mail records and age. */
import RDAP from './data/rdap.json' with { type: 'json' }
import { domainToUnicode } from 'node:url'
import { registrable, splitDomain } from './extract.ts'
import { FetchFailed, UnsafeURL, dns, read } from './net.ts'
import { BRANDS, FREE_MAIL, JOB_PLATFORMS, LEGAL, RECRUIT_WORDS, finding, source, type Finding } from './types.ts'

const nameWords = (n: string) => n.toLowerCase().replaceAll('&', ' ').match(/[a-z0-9]+/g) ?? []
const LOOKS: Record<string, string> = { 0: 'o', 1: 'l', 3: 'e', 5: 's', 4: 'a', 7: 't', $: 's', і: 'i', а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', ı: 'i', ł: 'l' }

/** 'Infosys Ltd' matches the brand; 'Amazon River Tours' does not. */
function knownDomains(company: string): string[] | null {
  const w = nameWords(company)
  let best: [string, string[]] | null = null
  for (const [brand, doms] of BRANDS) {
    const b = brand.split(' ')
    if (b.every((x, i) => w[i] === x) && w.slice(b.length).every(x => LEGAL.has(x)) && (!best || brand.length > best[0].length)) best = [brand, doms]
  }
  return best && best[1]
}

/** Folds characters that look alike, so 'rnicros0ft' and 'microsoft' collide. */
function skeleton(label: string): string {
  let s = label.toLowerCase()
  if (s.startsWith('xn--')) s = domainToUnicode(s) || s
  return [...s].map(c => LOOKS[c] ?? c).join('').replaceAll('rn', 'm').replaceAll('vv', 'w').replaceAll('cl', 'd').replaceAll('i', 'l').replaceAll('-', '')
}

/** Damerau-Levenshtein distance is exactly one. */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  if (a.length > b.length) [a, b] = [b, a]
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1)
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

export interface Imitation { official: string; how: string }
export function lookalikeOf(domain: string, brands: [string, string[]][] = BRANDS): Imitation | null {
  const reg = registrable(domain)
  if (!reg || FREE_MAIL.has(reg) || JOB_PLATFORMS.has(reg) || brands.some(b => b[1].includes(reg))) return null
  const label = splitDomain(reg).name, parts = label.split(/[-_]/).filter(Boolean)
  for (const [, doms] of brands) for (const official of doms) {
    const good = splitDomain(official).name
    if (good.length < 3 || label === good) continue // the same name on another ending is judged against the claimed company
    const g = skeleton(good)
    if (good.length >= 4 && (skeleton(label) === g || (!parts.includes(good) && parts.some(p => skeleton(p) === g)))) return { official, how: 'uses look-alike characters' }
    if ((parts.includes(good) && parts.some(p => p !== good && RECRUIT_WORDS.includes(p))) || (good.length >= 5 && label.startsWith(good) && RECRUIT_WORDS.includes(label.slice(good.length)))) return { official, how: 'adds recruitment words to the brand name' }
    if (good.length >= 6 && [label, ...parts].some(p => oneEditApart(p, good))) return { official, how: 'is one letter away from the real name' }
  }
  return null
}
/** Also compares with the real website when the user supplied it. */
export function imitates(domain: string, website: string, company = 'company'): Imitation | null {
  const site = registrable(website)
  return lookalikeOf(domain) ?? (site ? lookalikeOf(domain, [[company, [site]]]) : null)
}

export type Match = 'official' | 'mismatch' | 'consistent' | 'unrelated'
export function matchCompany(domain: string, company: string, website = ''): [Match, string] {
  const reg = registrable(domain), site = website ? registrable(website) : ''
  if (site) return [reg === site ? 'official' : 'mismatch', site]
  const known = knownDomains(company)
  if (known) return [known.includes(reg) ? 'official' : 'mismatch', known[0]]
  const label = splitDomain(reg).name.replaceAll('-', ''), all = nameWords(company), toks = all.filter(w => !LEGAL.has(w)), use = toks.length ? toks : all
  const joined = use.join(''), initials = all.map(w => w[0]).join('')
  if (joined && (label.includes(joined) || (label.length >= 4 && all.join('').includes(label)) || use.some(t => t.length >= 4 && label.includes(t)))) return ['consistent', '']
  return initials.length >= 3 && label.startsWith(initials) ? ['consistent', ''] : ['unrelated', '']
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>()
function hourly<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const c = cache.get(key)
  if (c && Date.now() - c.at < 3_600_000) return c.value as Promise<T>
  if (cache.size > 500) cache.clear()
  const value = fn()
  cache.set(key, { at: Date.now(), value })
  return value
}
const mail = (d: string) => hourly(`mail:${d}`, async () => {
  const [mx, txt, dm] = await Promise.all([dns(d, 'MX'), dns(d, 'TXT'), dns(`_dmarc.${d}`, 'TXT')])
  const policy = dm.values.find(t => /^v=dmarc1/i.test(t))
  return { mx, spf: txt.values.some(t => /^v=spf1/i.test(t)), spfKnown: txt.status !== 'unavailable', dmarc: policy && /\bp\s*=\s*(\w+)/.exec(policy)?.[1].toLowerCase(), dmarcKnown: dm.status !== 'unavailable' }
})
/** Asks the registry itself. rdap.org, which only redirects, often does not answer Cloudflare. */
const rdapUrl = (d: string) => `${(RDAP as Record<string, string>)[d.split('.').at(-1)!] ?? 'https://rdap.org/'}domain/${d}`
const age = (d: string) => hourly(`age:${d}`, async (): Promise<{ created: string; days: number } | { reason: string }> => {
  try {
    const r = await read(rdapUrl(d), 'application/rdap+json,application/json')
    if (r.status !== 200) return { reason: `The lookup service answered with status ${r.status}` }
    const ev = (JSON.parse(r.body) as { events?: { eventAction: string; eventDate: string }[] }).events?.find(e => e.eventAction === 'registration'), t = Date.parse(ev?.eventDate ?? '')
    if (Number.isNaN(t)) return { reason: 'The registry does not publish a registration date' }
    return { created: new Date(t).toISOString().slice(0, 10), days: Math.floor((Date.now() - t) / 86_400_000) }
  } catch (e) { return { reason: e instanceof FetchFailed || e instanceof UnsafeURL ? e.message : 'The registry does not publish a registration date' } }
})
export const clearCache = () => cache.clear()

export async function inspectDomain(d: string, agent: string, live: boolean, forMail: boolean): Promise<Finding[]> {
  if (!live) return [finding(agent, 'domain', { kind: 'unknown', polarity: 'neutral', title: `Live checks were off for ${d}`, detail: 'Domain age and mail records were not looked up.', root: `live_off:${d}` })]
  const later = age(d), m = await mail(d), src = source('Public DNS'), out: Finding[] = []
  if (m.mx.status === 'nxdomain') return [finding(agent, 'domain', { kind: 'confirmed_fact', severity: 'high', confidence: 0.9, root: `nxdomain:${d}`, title: `${d} does not exist in DNS`, detail: 'A company in operation would have a working domain. It may also have been taken down.', source: src })]
  if (m.mx.status === 'unavailable') out.push(finding(agent, 'domain', { kind: 'unknown', polarity: 'neutral', root: `dns:${d}`, title: `DNS lookup for ${d} was unavailable`, detail: 'Mail records could not be checked.', source: src }))
  else if (forMail) {
    if (!m.mx.values.length) out.push(finding(agent, 'email', { kind: 'confirmed_fact', severity: 'medium', confidence: 0.8, root: `mx:${d}`, title: `${d} has no mail servers`, detail: 'The domain cannot receive replies, so mail claiming to come from it is suspect.', source: src }))
    const missing = [m.spfKnown && !m.spf && 'SPF', m.dmarcKnown && !m.dmarc && 'DMARC'].filter(Boolean)
    if (missing.length) out.push(finding(agent, 'email', { kind: 'confirmed_fact', severity: 'low', confidence: 0.7, root: `mailauth:${d}`, title: `${d} publishes no ${missing.join(' or ')} record`, detail: 'Other people can forge this domain more easily. Many small companies also lack these records.', source: src }))
    else if (!m.spfKnown || !m.dmarcKnown) out.push(finding(agent, 'email', { kind: 'unknown', polarity: 'neutral', root: `mailauth:${d}`, title: `SPF or DMARC setup of ${d} could not be read`, detail: 'The DNS lookup did not answer.', source: src }))
    else out.push(finding(agent, 'email', { kind: 'confirmed_fact', polarity: 'neutral', root: `mailauth:${d}`, title: `${d} publishes SPF and DMARC (policy: ${m.dmarc})`, detail: 'This describes the domain\'s setup. It does not show that this particular message passed.', source: src }))
  }
  const a = await later, rsrc = source('RDAP registration data', rdapUrl(d))
  if ('reason' in a) out.push(finding(agent, 'domain', { kind: 'unknown', polarity: 'neutral', root: `age:${d}`, title: `Age of ${d} is unknown`, detail: `${a.reason}.`, source: rsrc }))
  else {
    const young = a.days < 365
    out.push(finding(agent, 'domain', { kind: 'confirmed_fact', severity: a.days < 90 ? 'high' : young ? 'medium' : 'info', polarity: young ? 'risk' : 'neutral', root: `age:${d}`, title: `${d} was registered on ${a.created}`,
      detail: `That is ${a.days.toLocaleString('en-US')} days ago. ${young ? 'Scam domains are usually young. A genuine new business can be young too.' : 'Age alone does not show who controls the domain.'}`, source: rsrc }))
  }
  return out
}
