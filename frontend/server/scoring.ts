/** Explainable risk score. The method is documented in docs/ARCHITECTURE.md. */
import type { Finding } from './types.ts'

const WEIGHT = { info: 0, low: 0.1, medium: 0.28, high: 0.55, critical: 0.88 }
const MODEL_CAP = 0.35 // model opinions alone can never pass Moderate
const NAMES = new Set(['You', 'The', 'A', 'Your', 'Selected', 'Selection', 'Pressure', 'Free', 'Replies'])
export type Level = 'critical' | 'high' | 'moderate' | 'low' | 'insufficient'
export interface Assessment { level: Level; score: number | null; confidence: string; contributions: { root: string; title: string; strength: number }[]; summary: string }

export const strength = (f: Finding) => (f.polarity === 'risk' ? WEIGHT[f.severity] * f.confidence : 0)

export function dedupe(fs: Finding[]): Finding[] {
  const best = new Map<string, Finding>()
  for (const f of fs) { const k = `${f.root || f.title}\n${f.title}`, b = best.get(k); if (!b || strength(f) > strength(b)) best.set(k, f) }
  return [...best.values()].sort((a, b) => strength(b) - strength(a))
}

export function assess(fs: Finding[], words: number, checks: number): Assessment {
  const roots = new Map<string, Finding>()
  for (const f of fs) { const k = f.root || f.title, b = roots.get(k); if (strength(f) > 0 && (!b || strength(f) > strength(b))) roots.set(k, f) }
  let keep = 1, model = 1
  const contributions = [...roots].map(([root, f]) => {
    const s = strength(f)
    if (f.category === 'model') model *= 1 - s; else keep *= 1 - s
    return { root, title: f.title, strength: Math.round(s * 1000) / 1000 }
  }).sort((a, b) => b.strength - a.strength)
  const used = [...roots.values()], good = new Set(fs.filter(f => f.polarity === 'reassuring').map(f => f.root))
  let raw = 1 - keep * Math.max(model, 1 - MODEL_CAP)
  if (!used.some(f => f.severity === 'critical')) raw = Math.max(0, raw - Math.min(0.1, 0.05 * good.size))
  const score = Math.round(raw * 100)
  if (score < 25 && words < 25 && checks < 2 && !good.size) return { level: 'insufficient', score: null, confidence: 'low', contributions, summary: 'There is not enough here to judge. Add the full message, the company name or a link.' }
  const level: Level = score >= 75 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'moderate' : 'low'
  const kinds = new Set(used.map(f => f.category)).size, facts = used.some(f => f.kind === 'confirmed_fact')
  const confidence = kinds >= 3 || (kinds >= 2 && (facts || used.length >= 3)) ? 'high' : used.length >= 2 || words >= 80 ? 'medium' : 'low'
  let summary = { critical: 'Strong signs of a recruitment scam.', high: 'Several serious warning signs.', moderate: 'Some things here need checking before you go on.', low: 'No strong warning signs were found. That is not proof the offer is genuine.' }[level]
  const top = contributions.slice(0, 2).map(c => (NAMES.has(c.title.split(' ')[0]) ? c.title[0].toLowerCase() + c.title.slice(1) : c.title))
  if (top.length && level !== 'low') summary += ` Main reasons: ${top.join('; ')}.`
  return { level, score, confidence, contributions, summary }
}
