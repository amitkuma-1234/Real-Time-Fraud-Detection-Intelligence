/** Groq, through its OpenAI-compatible API. Used only for users who opted in. The model has no tools. */
import type { Env } from './env.ts'
import P from './data/prompts.json' with { type: 'json' }
import { finding, source, type Finding, type Severity } from './types.ts'

export class LLMUnavailable extends Error {}
export interface Message { role: string; content: string }
export interface Review { signals: { title: string; explanation: string; exact_quote: string; severity: Severity }[]; questions_to_ask: string[] }
export interface Provider { name: string; chat(system: string, messages: Message[]): Promise<string>; review(text: string, known: string[]): Promise<Review> }

const MODEL = 'openai/gpt-oss-120b', BACKUP = 'openai/gpt-oss-20b' // the backup has its own quota
const text = { type: 'string' }, strict = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const SCHEMA = strict({ signals: { type: 'array', items: strict({ title: text, explanation: text, exact_quote: text, severity: { type: 'string', enum: ['low', 'medium', 'high'] } }) }, questions_to_ask: { type: 'array', items: text } })

export function getProvider(env: Env): Provider | null {
  if (!env.GROQ_API_KEY) return null
  const name = env.LLM_MODEL || MODEL, url = `${(env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '')}/chat/completions`
  async function call(messages: Message[], extra = {}): Promise<string> {
    let problem = 'The AI service could not be reached'
    for (const model of new Set([name, BACKUP])) {
      let r: Response
      try {
        r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(40_000), headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages, max_completion_tokens: 3000, temperature: 0.3, ...(model.includes('gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {}), ...extra }) })
      } catch (e) { console.warn(`groq ${model}: ${(e as Error).name}`); continue }
      if (r.status === 401 || r.status === 403) throw new LLMUnavailable('The AI service rejected its key')
      if (!r.ok) { console.warn(`groq ${model}: status ${r.status}`); await r.body?.cancel(); problem = r.status === 429 ? 'The AI service is busy. Try again in a minute' : 'The AI service had a problem'; continue }
      const c = (await r.json().catch(() => null) as { choices?: { finish_reason: string; message?: { content?: string } }[] } | null)?.choices?.[0], out = c?.message?.content?.trim()
      if (out && c?.finish_reason === 'stop') return out
      problem = 'The AI service sent an incomplete reply'
    }
    throw new LLMUnavailable(problem)
  }
  return {
    name,
    chat: (system, messages) => call([{ role: 'system', content: system }, ...messages]),
    async review(t, known) {
      const out = await call([{ role: 'system', content: P.review }, { role: 'user', content: `<already_found>\n${known.join('\n') || 'nothing'}\n</already_found>\n<submission>\n${t.slice(0, 9000)}\n</submission>` }],
        { response_format: { type: 'json_schema', json_schema: { name: 'review', strict: true, schema: SCHEMA } } })
      try {
        const r = JSON.parse(out) as Review
        if (r.signals.every(s => [s.title, s.explanation, s.exact_quote].every(v => typeof v === 'string') && ['low', 'medium', 'high'].includes(s.severity)) && r.questions_to_ask.every(q => typeof q === 'string')) return r
      } catch { /* handled below */ }
      throw new LLMUnavailable('The reply was not usable')
    },
  }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
/** Drops every signal whose quote is not in the submission. */
export async function reviewFindings(body: string, known: Finding[], ai: Provider): Promise<{ found: Finding[]; questions: string[] }> {
  const r = await ai.review(body, known.filter(f => f.polarity === 'risk').map(f => f.title)), hay = flat(body)
  return {
    found: r.signals.slice(0, 8).filter(s => s.exact_quote.length >= 4 && hay.includes(flat(s.exact_quote))).map((s, i) => finding('context_review', 'model', {
      kind: 'inference', severity: s.severity, confidence: 0.55, root: `llm:${i}`, title: s.title.slice(0, 160), detail: s.explanation.slice(0, 600), excerpt: s.exact_quote.slice(0, 240), source: source(`Language model (${ai.name})`) })),
    questions: r.questions_to_ask.slice(0, 4).map(q => q.slice(0, 240)),
  }
}
