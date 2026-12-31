import type { Finding } from './api'

export interface Piece { text: string; finding?: Finding }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Split the submitted text so each risk quote can be highlighted. Quotes have collapsed whitespace, the text does not. */
export function markUp(text: string, findings: Finding[]): Piece[] {
  const spans: { start: number; end: number; finding: Finding }[] = []
  for (const f of findings) {
    if (f.polarity !== 'risk' || !f.excerpt || f.excerpt.length < 3) continue
    const m = new RegExp(f.excerpt.trim().split(/\s+/).map(esc).join('\\s+'), 'i').exec(text)
    if (!m) continue
    const start = m.index, end = m.index + m[0].length
    if (!spans.some(s => start < s.end && end > s.start)) spans.push({ start, end, finding: f })
  }
  spans.sort((a, b) => a.start - b.start)
  const out: Piece[] = []
  let at = 0
  for (const s of spans) {
    if (s.start > at) out.push({ text: text.slice(at, s.start) })
    out.push({ text: text.slice(s.start, s.end), finding: s.finding })
    at = s.end
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
