/** Link structure, reputation services and passive page inspection. */
import ip from 'ipaddr.js'
import { imitates, inspectDomain, matchCompany } from './domains.ts'
import type { Env } from './env.ts'
import { parseHtml, registrable } from './extract.ts'
import { FetchFailed, UnsafeURL, read } from './net.ts'
import { scan } from './patterns.ts'
import { BRANDS, FORM_HOSTS, JOB_PLATFORMS, OPEN_HOSTS, RISKY_TLDS, SHORTENERS, finding, source, titleCase, uniq, type Context, type Finding, type Part } from './types.ts'

export const AGENT = 'url_security'
const MAX_URLS = 5

export function structure(url: string, company = '', website = ''): Finding[] {
  const out: Finding[] = [], add = (f: Part) => out.push(finding(AGENT, 'url', { excerpt: url.slice(0, 240), ...f }))
  let u: URL
  try { u = new URL(url) } catch { add({ severity: 'medium', root: 'malformed', title: 'Malformed link', detail: 'The link could not be parsed.' }); return out }
  const host = u.hostname, reg = registrable(host), listed = source(website ? 'Website you supplied' : 'Vouchline domain reference list')
  if (ip.isValid(host.replace(/^\[|\]$/g, ''))) { add({ kind: 'confirmed_fact', severity: 'high', confidence: 0.85, root: `ip:${host}`, title: 'Link points to a bare IP address', detail: 'Employers use named websites.' }); return out }
  if (u.username) add({ kind: 'confirmed_fact', severity: 'high', confidence: 0.9, root: 'userinfo', title: 'The link hides its real destination', detail: `Text before the @ is not the website. This link opens ${host}.` })
  if (SHORTENERS.has(reg)) { add({ kind: 'confirmed_fact', severity: 'medium', confidence: 0.6, root: `short:${reg}`, title: 'Shortened link hides the destination', detail: 'Ask for the full address.' }); return out }
  const copy = imitates(host, website)
  if (copy) add({ category: 'domain', severity: 'critical', confidence: 0.85, root: `imitation:${reg}`, title: `${reg} imitates ${copy.official}`, detail: `The domain ${copy.how}. ${copy.official} belongs to the real company; ${reg} is not on our list of its domains.`, source: source('Vouchline domain reference list') })
  else {
    const sub = reg ? host.slice(0, -reg.length).split(/[.-]/) : []
    const brand = JOB_PLATFORMS.has(reg) ? undefined : BRANDS.find(([b, doms]) => { const k = b.replaceAll(' ', ''); return k.length >= 4 && sub.includes(k) && !doms.includes(reg) })
    if (brand) add({ severity: 'high', confidence: 0.85, root: `subdomain:${reg}`, title: `'${titleCase(brand[0])}' appears only as a subdomain`, detail: `The site is really ${reg}. The part before it can be anything its owner likes.` })
    if (company && reg && !JOB_PLATFORMS.has(reg) && !OPEN_HOSTS.has(reg)) {
      const [rel, official] = matchCompany(host, company, website)
      if (rel === 'official') add({ kind: 'confirmed_fact', polarity: 'reassuring', root: `site:${reg}`, title: `${reg} is a domain of ${company}`, detail: 'The link goes to the company\'s own domain.', source: listed })
      else if (rel === 'mismatch') add({ severity: 'medium', confidence: 0.6, root: `site:${reg}`, title: `${reg} is not ${company}'s known domain`, detail: `Compare it with ${official}.` })
    }
  }
  if (OPEN_HOSTS.has(reg) || OPEN_HOSTS.has(host)) add({ kind: 'confirmed_fact', severity: 'medium', confidence: 0.6, root: `openhost:${reg}`, title: 'Hosted on a free site builder', detail: 'Anyone can publish there under any company\'s name.' })
  if (FORM_HOSTS.some(f => `${host}${u.pathname}`.includes(f))) add({ kind: 'confirmed_fact', severity: 'low', confidence: 0.6, root: 'public_form', title: 'Application goes to a public form service', detail: 'Some small employers do this. Do not enter ID or bank details in it.' })
  if (u.protocol === 'http:') add({ kind: 'confirmed_fact', polarity: 'neutral', root: `http:${reg}`, title: 'Link is not written as https', detail: 'The site may still redirect to a secure address.' })
  const tld = reg.split('.').at(-1)!
  if (RISKY_TLDS.has(tld)) add({ severity: 'low', confidence: 0.5, root: `tld:${reg}`, title: `Uncommon ending .${tld}`, detail: 'Cheap endings are over-represented in abuse, though many honest sites use them.' })
  if (host.includes('xn--')) add({ severity: 'high', confidence: 0.75, root: `idn:${reg}`, title: 'Domain uses non-Latin look-alike letters', detail: `In its technical form: ${host}.` })
  const hidden = [...u.searchParams].find(([, v]) => /^https?:\/\//.test(v))
  if (hidden) add({ severity: 'low', confidence: 0.5, root: 'open_redirect', title: 'Link carries another link inside it', detail: `The '${hidden[0]}' parameter may forward you elsewhere.` })
  if (/\.(apk|exe|scr|msi|js|iso|zip)$/i.test(u.pathname)) add({ kind: 'confirmed_fact', severity: 'high', confidence: 0.85, root: 'download', title: 'Link downloads a file that can run code', detail: 'It was not downloaded here.' })
  return out
}

/** Safe Browsing and URLhaus, when keys are configured. Query strings are removed first. */
export async function reputation(url: string, env: Env): Promise<Finding[]> {
  const clean = url.split(/[?#]/)[0]
  const result = (name: string, link: string, listed: boolean | null, info: string) => finding(AGENT, 'url', listed === null
    ? { kind: 'unknown', polarity: 'neutral', root: `rep:${name}`, title: `${name} was not checked`, detail: info, source: source(name, link) }
    : listed ? { kind: 'confirmed_fact', severity: 'critical', confidence: 0.97, root: `listed:${registrable(url)}`, excerpt: clean.slice(0, 240), title: `Listed as dangerous by ${name}`, detail: info, source: source(name, link) }
      : { kind: 'confirmed_fact', polarity: 'neutral', root: `rep:${name}`, excerpt: clean.slice(0, 240), title: `Not on the ${name} list`, detail: 'New scam sites are often not listed yet.', source: source(name, link) })
  const ask = async (name: string, link: string, key: string | undefined, call: (k: string) => Promise<string | false>) => {
    if (!key) return result(name, link, null, 'No API key is configured on this server.')
    try { const r = await call(key); return result(name, link, !!r, r || '') } catch { return result(name, link, null, 'The service did not answer.') }
  }
  const json = async (r: Response) => { if (!r.ok) throw new Error(String(r.status)); return r.json() }
  return Promise.all([
    ask('Google Safe Browsing', 'https://safebrowsing.google.com/', env.SAFE_BROWSING_KEY, async k => {
      const r = await json(await fetch('https://safebrowsing.googleapis.com/v4/threatMatches:find', { method: 'POST', signal: AbortSignal.timeout(6000), headers: { 'x-goog-api-key': k, 'Content-Type': 'application/json' }, body: JSON.stringify({
        client: { clientId: 'url-check', clientVersion: '0.1' }, threatInfo: { threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'], platformTypes: ['ANY_PLATFORM'], threatEntryTypes: ['URL'], threatEntries: [{ url: clean }] } }) })) as { matches?: { threatType?: string }[] }
      return r.matches?.length ? `Category: ${r.matches[0].threatType ?? 'unspecified'}.` : false
    }),
    ask('URLhaus', 'https://urlhaus.abuse.ch/', env.URLHAUS_KEY, async k => {
      const s = (await json(await fetch('https://urlhaus-api.abuse.ch/v1/url/', { method: 'POST', signal: AbortSignal.timeout(6000), headers: { 'Auth-Key': k }, body: new URLSearchParams({ url: clean }) })) as { query_status?: string }).query_status
      if (s !== 'ok' && s !== 'no_results') throw new Error(s)
      return s === 'ok' && 'Recorded as distributing malware.'
    }),
  ])
}

/** Reads the page as text. No script runs and no form is submitted. */
export async function page(url: string, company: string, website: string): Promise<Finding[]> {
  const out: Finding[] = [], start = registrable(url)
  let res
  try { res = await read(url) } catch (e) {
    const detail = `${(e as Error).message}.`
    if (e instanceof UnsafeURL) return [finding(AGENT, 'url', { severity: 'medium', confidence: 0.7, root: 'unsafe_url', excerpt: url.slice(0, 240), title: 'Link was not opened', detail })]
    if (!(e instanceof FetchFailed)) throw e
    const cert = detail.includes('certificate')
    return [finding(AGENT, 'url', { kind: cert ? 'confirmed_fact' : 'unknown', polarity: cert ? 'risk' : 'neutral', severity: cert ? 'medium' : 'info', confidence: 0.7, root: `fetch:${start}`, excerpt: url.slice(0, 240), title: cert ? 'The site\'s certificate is not valid' : 'The page could not be read', detail })]
  }
  const src = source('Page content', res.url), final = registrable(res.url), moved = start !== final
  if (res.chain.length > 1) {
    out.push(finding(AGENT, 'url', { kind: 'confirmed_fact', polarity: moved ? 'risk' : 'neutral', severity: moved ? 'low' : 'info', confidence: 0.6, root: 'redirect', excerpt: res.chain.join(' → ').slice(0, 240), source: src, title: moved ? `Redirects to ${final}` : 'Redirects within the same site', detail: `${res.chain.length - 1} redirect(s) followed.` }))
    if (moved) out.push(...structure(res.url, company, website))
  }
  if (res.status >= 400) return [...out, finding(AGENT, 'url', { kind: 'unknown', polarity: 'neutral', root: `fetch:${final}`, source: src, title: `The site answered with status ${res.status}`, detail: 'Its content could not be assessed.' })]
  const doc = parseHtml(res.body), brand = doc.passwords && !JOB_PLATFORMS.has(final) ? BRANDS.find(([b, doms]) => new RegExp(String.raw`\b${b}\b`, 'i').test(doc.title) && !doms.includes(final)) : undefined
  if (brand) out.push(finding(AGENT, 'url', { severity: 'critical', confidence: 0.85, root: `imitation:${final}`, excerpt: doc.title.trim().slice(0, 240), source: src, title: `Sign-in page uses the name ${titleCase(brand[0])} on ${final}`, detail: 'A password form under a brand on someone else\'s domain is a phishing pattern.' }))
  for (const f of scan(doc.text.replace(/[ \t]+/g, ' ').slice(0, 40_000), AGENT, ' (on the linked page)')) if (f.polarity === 'risk') out.push({ ...f, source: src, confidence: Math.round(f.confidence * 80) / 100 })
  return out
}

export async function analyse(all: string[], company: string, ctx: Context, live: boolean, env: Env): Promise<Finding[]> {
  const urls = all.slice(0, MAX_URLS), out = urls.flatMap(u => structure(u, company, ctx.company_website))
  if (!live) return out
  const doms = uniq(urls.map(registrable)).filter(d => d && !JOB_PLATFORMS.has(d) && !SHORTENERS.has(d) && !OPEN_HOSTS.has(d)).sort().slice(0, 3)
  return [...out, ...(await Promise.all([...urls.map(u => page(u, company, ctx.company_website)), ...urls.map(u => reputation(u, env)), ...doms.map(d => inspectDomain(d, AGENT, live, false))])).flat()]
}
