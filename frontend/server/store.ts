/** Database schema, encryption and passwords. SQLite in both places: a Durable Object on Cloudflare, node:sqlite on your machine. */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export type Value = string | number | null
export type Row = Record<string, Value>
export type Sql = (query: string, ...args: Value[]) => Row[]

const VERSIONS = [`
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', disabled INTEGER NOT NULL DEFAULT 0, llm_consent INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE resets (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
  CREATE TABLE investigations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, kind TEXT NOT NULL, level TEXT NOT NULL, score INTEGER, saved INTEGER NOT NULL DEFAULT 0, report TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX investigations_user ON investigations(user_id, created_at);
  CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, investigation_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE, role TEXT NOT NULL, language TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX messages_investigation ON messages(investigation_id);
  CREATE TABLE community (id TEXT PRIMARY KEY, reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL, target_type TEXT NOT NULL, target TEXT NOT NULL, target_key TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', moderator_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
  CREATE INDEX community_key ON community(target_key);
  CREATE INDEX community_status ON community(status);
  CREATE INDEX community_reporter ON community(reporter_id);
  CREATE TABLE disputes (id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES community(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, statement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);
  CREATE INDEX disputes_report ON disputes(report_id);
  CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT, action TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE hits (key TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX hits_key ON hits(key, at)`]

/** Add a new entry to VERSIONS for every schema change. Never edit an old one. */
export function migrate(sql: Sql) {
  sql('CREATE TABLE IF NOT EXISTS schema_version (n INTEGER NOT NULL)')
  const done = Number(sql('SELECT COALESCE(MAX(n), 0) AS n FROM schema_version')[0].n)
  VERSIONS.slice(done).forEach((v, i) => { for (const s of v.split(';')) sql(s); sql('INSERT INTO schema_version VALUES (?)', done + i + 1) })
}

/** AES-256-GCM. Reports, titles and chats are encrypted before they are stored. */
export function vault(secret: string) {
  const key = createHash('sha256').update(`vouchline-at-rest:${secret}`).digest()
  return {
    seal(t: string) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), body = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64') },
    open(s: string) { const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8') },
  }
}

export const token = () => randomBytes(32).toString('base64url')
export const uid = () => randomBytes(16).toString('hex')
export const digest = (t: string) => createHash('sha256').update(t).digest('hex')
export const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

const scrypt = (p: string, salt: Buffer) => scryptSync(p.normalize('NFKC'), salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
export function hashPassword(p: string) { const salt = randomBytes(16); return `${salt.toString('base64')}.${scrypt(p, salt).toString('base64')}` }
const DUMMY = `${Buffer.alloc(16).toString('base64')}.${Buffer.alloc(32).toString('base64')}`
/** Does the same work for unknown accounts, so timing does not reveal them. */
export function checkPassword(p: string, stored: string | null): boolean {
  const [salt, hash] = (stored ?? DUMMY).split('.').map(s => Buffer.from(s, 'base64'))
  return timingSafeEqual(scrypt(p, salt), hash) && stored !== null
}
