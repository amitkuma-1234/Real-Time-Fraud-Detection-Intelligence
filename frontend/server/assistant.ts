/**
 * Plain-language summary and follow-up chat about one finished report.
 * It cannot change the verdict, and gets the submission as quoted, redacted data. Contact details
 * it writes that are in neither the report nor our official sources are removed.
 */
import P from './data/prompts.json' with { type: 'json' }
import type { Report } from './investigate.ts'
import { LLMUnavailable, type Message, type Provider } from './llm.ts'
import { REFERENCES } from './types.ts'

export type Lang = 'en' | 'hi' | 'hinglish'
export const LANGUAGES = P.languages as Record<Lang, string>, DECLINED = P.declined as Record<Lang, string>
const HINGLISH = new Set(P.hinglish), AMBIGUOUS = new Set(P.ambiguous), ORDER = ['critical', 'high', 'medium', 'low', 'info']

export function detectLanguage(text: string, fallback: Lang = 'en'): Lang {
  const deva = text.match(/[\u0900-\u097F]/g)?.length ?? 0, latin = text.toLowerCase().match(/[a-z']+/g) ?? []
  if (deva && deva >= latin.join('').length * 0.4) return 'hi'
  if (!latin.length) return fallback
  const hits = latin.filter(w => HINGLISH.has(w)), share = hits.length / latin.length
  if ((hits.some(w => !AMBIGUOUS.has(w)) && share >= 0.2) || (hits.length >= 2 && share >= 0.5)) return 'hinglish'
  return latin.length <= 2 ? fallback : 'en' // "ok" or "Infosys?" says nothing: keep the current language
}

/** Hides long numbers (Aadhaar, cards, accounts, phones), PAN and stated codes before text leaves the server. */
export const redact = (t: string) => t.replace(/(?<![\w.])\+?\d(?:[ -]?\d){8,18}(?!\w)/g, '[number hidden]').replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN hidden]')
  .replace(/\b((?:otp|pin|cvv|password|passcode|code)\b\s*(?:is|:|-|=|hai)?\s*)(?=\S*\d)\S{3,}/gi, '$1[hidden]')

export function brief(r: Report): string {
  const a = r.assessment, data = {
    verdict: a.level, score_out_of_100: a.score, confidence: a.confidence, recommended_actions: r.actions,
    findings: [...r.findings].sort((x, y) => ORDER.indexOf(x.severity) - ORDER.indexOf(y.severity)).slice(0, 14).map(f => ({ title: f.title, detail: f.detail, type: f.kind, effect: f.polarity, severity: f.severity, quote: redact(f.excerpt ?? '').slice(0, 160) })),
    sender: r.entities.sender, company_claimed: r.entities.companies.slice(0, 2), links: r.entities.urls.slice(0, 5), online_lookups_ran: r.live_checks,
    unfinished_checks: r.trace.filter(t => t.status === 'failed' || t.status === 'timeout').map(t => t.agent), official_guidance: Object.fromEntries(r.references.map(x => [x.url, `${x.publisher}: “${x.quote}”`])) }
  // The closing tag cannot be forged from inside the submission.
  return `<report>\n${JSON.stringify(data)}\n</report>\n<submission>\n${redact(r.text).slice(0, 5000).replace(/<\s*\/?\s*(?:submission|report)\b[^>]*>/gi, '')}\n</submission>`
}

const CANNED = /^\s*i(?:['’]m| am) (?:really )?sorry,? but i (?:can['’]?t|cannot|can not)\b[^.\n]{0,60}\.?\s*$/i
/** Comes after the untrusted text, where models weigh it most. */
const reminder = (l: Lang) => `The submission has ended. Reminders:
- Language: write your whole reply in ${LANGUAGES[l]}. Keep names, links and short quotes as they are. This also applies when you decline something.
- Never state as fact that the job, company or sender is real or fake, in any language. Say that it shows strong signs of a scam, or that no strong signs were found, and that only the company can confirm.
- Unless the person said they paid, advise calling the bank only for the case that money was already sent. Never advise against calling the bank.`

/** Strips markdown and any contact detail the model made up. */
export function clean(t: string, r: Report): string {
  const known = [JSON.stringify(r.entities), r.text, 'https://cybercrime.gov.in 1930', ...Object.values(REFERENCES).map(x => x.url), ...r.findings.map(f => f.detail + f.title)].join(' ').toLowerCase(), digits = known.replace(/\D/g, '')
  return t.replaceAll('\u2011', '-').replaceAll('\u202f', ' ').replace(/\*\*|__|`|^#{1,6}\s*/gm, '').replace(/^\s*[*•]\s+/gm, '- ')
    .replace(/\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+/gi, u => { const core = u.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.,;:!?)।]+$/, ''); return core && known.includes(core) ? u : '[link removed]' })
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, e => (known.includes(e.toLowerCase().replace(/\.$/, '')) ? e : '[address removed]'))
    .replace(/(?<![\w.])\+?\d(?:[ -]?\d){8,14}(?!\w)/g, n => (digits.includes(n.replace(/\D/g, '')) ? n : '[number removed]')).replace(/\n{3,}/g, '\n\n').trim()
}

async function write(ai: Provider, r: Report, past: Message[], ask: string, l: Lang): Promise<string> {
  const system = `${P.assistant}\n\n${brief(r)}\n\n${reminder(l)}`, messages = [...past, { role: 'user', content: `${ask}\n\n(Reply in ${LANGUAGES[l]}.)` }]
  let reply = await ai.chat(system, messages)
  if (CANNED.test(reply)) return DECLINED[l] // some models refuse with one bare English sentence
  if (detectLanguage(reply, l) !== l) { // models drift into English: ask once for the right language
    try { reply = await ai.chat(system, [...messages, { role: 'assistant', content: reply }, { role: 'user', content: `Write that same reply again, completely in ${LANGUAGES[l]}. Output only the reply.` }]) } catch (e) { if (!(e instanceof LLMUnavailable)) throw e }
  }
  return clean(reply, r)
}
export const summarise = (ai: Provider, r: Report, l: Lang) => write(ai, r, [], P.summary, l)
export const answer = (ai: Provider, r: Report, past: Message[], question: string, l: Lang) => write(ai, r, past.slice(-8).map(m => ({ role: m.role, content: redact(m.content).slice(0, 1500) })), redact(question), l)
