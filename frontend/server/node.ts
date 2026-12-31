/** Runs the same API on your own machine: node --experimental-strip-types server/node.ts */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'
import { createApi } from './api.ts'
import type { Env } from './env.ts'
import type { Row, Sql } from './store.ts'

export function openDb(file: string): Sql {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  return (q, ...a) => db.prepare(q).all(...a) as Row[]
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/gzip' }
if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const here = import.meta.dirname, dist = join(here, '../dist'), port = Number(process.env.PORT ?? 8000)
  const local = join(here, '.env.local')
  if (existsSync(local) && !process.env.SECRET_KEY) process.loadEnvFile(local)
  const api = createApi(openDb(process.env.DB_FILE ?? join(here, '.data/vouchline.db')), process.env as unknown as Env)
  // The same page headers Cloudflare sends.
  const pageHeaders = Object.fromEntries(readFileSync(join(dist, '_headers'), 'utf8').split('\n').filter(l => l.startsWith('  ')).map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }))
  createServer(async (q, s) => {
    const url = `http://${q.headers.host}${q.url}`
    if (q.url!.startsWith('/api/')) {
      const bodyless = q.method === 'GET' || q.method === 'HEAD'
      const r = await api(new Request(url, { method: q.method, headers: q.headers as Record<string, string>, body: bodyless ? undefined : Readable.toWeb(q) as ReadableStream, duplex: 'half' } as RequestInit))
      s.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()))
      return
    }
    const f = resolve(dist, `.${decodeURIComponent(new URL(url).pathname)}`), file = f.startsWith(dist + sep) && extname(f) && existsSync(f) ? f : join(dist, 'index.html')
    s.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...pageHeaders }).end(readFileSync(file))
  }).listen(port, '127.0.0.1', () => console.log(`Vouchline: http://localhost:${port}`))
}
