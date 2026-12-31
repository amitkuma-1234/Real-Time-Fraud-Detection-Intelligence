/** The job-advert text model from backend/ml (TF-IDF and logistic regression), with its trained weights. */
import M from './data/model.json' with { type: 'json' }
import { finding, source, words, type Finding } from './types.ts'

const AGENT = 'job_posting', MIN_WORDS = 60
export const status = () => M.metrics
const stop = new Set(M.stop)
let index: Map<string, number> | null = null

export function probability(text: string): { p: number; terms: string[] } {
  index ??= new Map((M.terms as string[]).map((t, i) => [t, i]))
  const clean = text.replace(/https?:\/\/\S+|\S+@\S+/g, ' ').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
  const tokens = (clean.match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter(t => !stop.has(t)), tf = new Map<number, number>()
  const add = (t: string) => { const i = index!.get(t); if (i !== undefined) tf.set(i, (tf.get(i) ?? 0) + 1) }
  tokens.forEach((t, i) => { add(t); if (i) add(`${tokens[i - 1]} ${t}`) })
  const x = [...tf].map(([i, n]) => [i, (1 + Math.log(n)) * M.idf[i]] as const), norm = Math.hypot(...x.map(v => v[1])) || 1
  const parts = x.map(([i, v]) => [i, (v / norm) * M.coef[i]] as const)
  const z = parts.reduce((s, [, c]) => s + c, M.intercept)
  return { p: 1 / (1 + Math.exp(M.a * z + M.b)), terms: parts.filter(c => c[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 6).map(c => (M.terms as string[])[c[0]]) }
}

export function assessJobText(text: string): Finding[] {
  if (words(text).length < MIN_WORDS) return [finding(AGENT, 'model', { kind: 'unknown', polarity: 'neutral', root: 'ml', title: 'Too short for the text model', detail: `It was trained on full job ads and needs about ${MIN_WORDS} words.` })]
  const { p, terms } = probability(text), src = source(`Text model ${M.version}`), pct = `${Math.round(p * 100)}%`
  return [p >= M.threshold
    ? finding(AGENT, 'model', { kind: 'inference', severity: 'medium', confidence: 0.7, root: 'ml', source: src, excerpt: terms.join(', ') || null, title: 'Wording resembles known fraudulent job ads', detail: `Estimated probability ${pct}. The quoted terms pushed the estimate up. The training ads date from 2012–2014, so treat this as a hint.` })
    : finding(AGENT, 'model', { kind: 'inference', polarity: 'neutral', root: 'ml', source: src, title: 'Wording does not stand out against known fraudulent ads', detail: `Estimated probability ${pct}. The model misses many scams, so this is not a clearance.` })]
}
