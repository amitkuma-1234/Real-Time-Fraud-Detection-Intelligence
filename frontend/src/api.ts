export type Level = 'critical' | 'high' | 'moderate' | 'low' | 'insufficient'
export type Kind = 'email' | 'job_posting' | 'document' | 'url' | 'conversation' | 'recruiter'

export interface User { id: string; email: string; name: string; role: 'user' | 'moderator' | 'admin'; llm_consent: boolean; llm_available: boolean; llm_name: string; retention_days: number }
export interface Finding {
  id: string; agent: string; category: string; title: string; detail: string
  kind: 'confirmed_fact' | 'indicator' | 'inference' | 'claim' | 'unknown'
  polarity: 'risk' | 'reassuring' | 'neutral'; severity: 'info' | 'low' | 'medium' | 'high' | 'critical'
  confidence: number; root: string; excerpt: string | null; source: { name: string; url: string | null; retrieved_at: string }
}
export interface Report {
  kind: Kind; generated_at: string; text: string; findings: Finding[]; actions: string[]; questions: string[]; limitations: string[]; live_checks: boolean
  assessment: { level: Level; score: number | null; confidence: string; summary: string; contributions: { root: string; title: string; strength: number }[] }
  entities: { sender: string; emails: string[]; urls: string[]; phones: string[]; money: string[]; companies: string[]; recruiter: string | null }
  document: { filename: string; file_type: string; sha256: string; pages: number | null; metadata: Record<string, string>; ocr_used: boolean } | null
  email: { from_name: string; from_addr: string; reply_to: string; return_path: string; subject: string; date: string; received: string[] } | null
  references: { title: string; publisher: string; published: string; url: string; quote: string }[]
  trace: { agent: string; status: 'done' | 'failed' | 'timeout' | 'skipped'; ms: number; note: string }[]
}
export interface Summary { id: string; title: string; kind: Kind; level: Level; score: number | null; saved: boolean; created_at: string }
export interface Investigation extends Summary { report: Report }

/** A file we refuse, with a message for the user. */
export class RejectedFile extends Error {}
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

export async function api<T>(path: string, init: { method?: string; json?: unknown; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.json !== undefined || init.form ? 'POST' : 'GET'),
      headers: { 'X-Vouchline': '1', ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      credentials: 'same-origin', signal: init.signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError('The server cannot be reached. Check your connection and try again.', 0)
  }
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(typeof body?.detail === 'string' ? body.detail : 'Something went wrong on the server. Please try again.', res.status)
  return body as T
}

export const LEVELS: Record<Level, { label: string; color: string; bg: string }> = {
  critical: { label: 'Critical risk', color: 'text-critical', bg: 'bg-critical' },
  high: { label: 'High risk', color: 'text-high', bg: 'bg-high' },
  moderate: { label: 'Moderate risk', color: 'text-moderate', bg: 'bg-moderate' },
  low: { label: 'Low risk', color: 'text-low', bg: 'bg-low' },
  insufficient: { label: 'Not enough evidence', color: 'text-soft', bg: 'bg-soft' },
}
export const KINDS: Record<Kind, string> = { email: 'Email', job_posting: 'Job advert', document: 'Document', url: 'Link', conversation: 'Chat', recruiter: 'Recruiter' }
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
