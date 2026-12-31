/** Lookups and page reads for untrusted links. Cloudflare's network cannot reach private addresses; we refuse them here as well. */
import ip from 'ipaddr.js'

export const MAX_BYTES = 512 * 1024
const MAX_REDIRECTS = 4, UA = 'Mozilla/5.0 (compatible; VouchlineCheck/0.1)'
export class UnsafeURL extends Error {}
export class FetchFailed extends Error {}

export function isPublicIp(raw: string): boolean {
  try { return ip.process(raw).range() === 'unicast' } catch { return false }
}

export type Dns = { status: 'ok' | 'none' | 'nxdomain' | 'unavailable'; values: string[] }
export async function dns(name: string, type: 'A' | 'AAAA' | 'MX' | 'TXT'): Promise<Dns> {
  for (const base of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
    try {
      const r = await fetch(`${base}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) })
      if (!r.ok) continue
      const j = await r.json() as { Status: number; Answer?: { type: number; data: string }[] }
      if (j.Status === 3) return { status: 'nxdomain', values: [] }
      if (j.Status !== 0) continue
      const want = { A: 1, AAAA: 28, MX: 15, TXT: 16 }[type]
      // TXT data arrives as one or more quoted strings that belong together.
      const values = (j.Answer ?? []).filter(a => a.type === want).map(a => (type === 'TXT' && a.data.startsWith('"') ? [...a.data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]).join('') : a.data))
      return { status: values.length ? 'ok' : 'none', values }
    } catch { /* try the next resolver */ }
  }
  return { status: 'unavailable', values: [] }
}

export async function checkUrl(url: string): Promise<URL> {
  let u: URL
  try { u = new URL(url) } catch { throw new UnsafeURL('Malformed URL') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UnsafeURL('Only http and https links are checked')
  if (u.username || u.password) throw new UnsafeURL('Links with embedded credentials are not opened')
  if (u.port) throw new UnsafeURL('Only ports 80 and 443 are checked')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  let addresses = [host]
  if (!ip.isValid(host)) {
    if (!host.includes('.') || /\.(local|internal|localhost|home\.arpa|lan)\.?$/.test(host)) throw new UnsafeURL('Host name is not public')
    const [a, b] = await Promise.all([dns(host, 'A'), dns(host, 'AAAA')])
    if (a.status === 'nxdomain') throw new FetchFailed('The domain does not exist')
    addresses = [...a.values, ...b.values]
    if (!addresses.length) throw new FetchFailed('The host name did not resolve')
  }
  if (!addresses.every(isPublicIp)) throw new UnsafeURL('Host resolves to a private or reserved address')
  return u
}

export interface Page { chain: string[]; url: string; status: number; body: string }
export async function read(url: string, accept = 'text/html,text/plain;q=0.8'): Promise<Page> {
  const chain: string[] = [], signal = AbortSignal.timeout(12_000)
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const u = await checkUrl(url)
    chain.push(url)
    try {
      const r = await fetch(u.href, { redirect: 'manual', signal, headers: { 'User-Agent': UA, Accept: accept } })
      const to = r.headers.get('Location')
      if (r.status >= 300 && r.status < 400 && to) { await r.body?.cancel(); url = new URL(to, u).href; continue }
      if (r.status === 526 || r.status === 525) throw new FetchFailed('The site\'s security certificate is not valid')
      if (r.status >= 520 && r.status <= 530) throw new FetchFailed('The site did not answer')
      const type = (r.headers.get('Content-Type') ?? '').toLowerCase()
      if (type && !/^text\/|html|json/.test(type)) { await r.body?.cancel(); return { chain, url, status: r.status, body: '' } }
      const dec = new TextDecoder(), reader = r.body?.getReader()
      let body = '', size = 0
      while (reader) {
        const { done, value } = await reader.read()
        if (done) break
        const room = MAX_BYTES - size
        body += dec.decode(value.subarray(0, room), { stream: true }); size += value.length
        if (size >= MAX_BYTES) { await reader.cancel(); break }
      }
      return { chain, url, status: r.status, body }
    } catch (e) {
      if (e instanceof FetchFailed) throw e
      if ((e as Error).name === 'TimeoutError') throw new FetchFailed('The site took too long to respond')
      throw new FetchFailed(/cert/i.test(String((e as { cause?: unknown }).cause ?? e)) ? 'The site\'s security certificate is not valid' : 'The site could not be read')
    }
  }
  throw new FetchFailed('Too many redirects')
}
