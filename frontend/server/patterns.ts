/** Scam wording. The rules are written and explained in backend/app/engine/patterns.py and exported to data/rules.json. */
import R from './data/rules.json' with { type: 'json' }
import { finding, type Finding, type Severity } from './types.ts'

export const AGENT = 'scam_pattern'
const RULES = R.rules.map(r => ({ ...r, res: r.patterns.map(p => new RegExp(p, 'gi')) }))
const CLAUSE = new RegExp(R.clauseEnd, 'gi'), NEG = new RegExp(R.negation, 'i'), EMPLOYER = new RegExp(R.employerPays, 'i')
const STAGES = (R.stages as [string, string][]).map(([n, p]) => [n, new RegExp(p, 'i')] as const)
const REACH = 1500 // how far back one clause is searched, which keeps hostile input fast
const window = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 240)

/** True when a negated request in the same clause governs text[start:end]: "we never ask candidates to pay". */
export function isNegated(text: string, start: number, end: number): boolean {
  const from = Math.max(0, start - REACH)
  let clause = from
  for (const m of text.slice(from, start).matchAll(CLAUSE)) clause = from + m.index + m[0].length
  const n = NEG.exec(text.slice(clause, end + 1))
  return !!n && clause + n.index < end
}

export function scan(text: string, agent = AGENT, where = ''): Finding[] {
  const out: Finding[] = []
  let refused: string | null = null
  for (const r of RULES) {
    let hit: string | null = null
    for (const rx of r.res) {
      for (const m of text.matchAll(rx)) {
        const end = m.index + m[0].length
        if (r.negatable && isNegated(text, m.index, end)) { if (r.root === 'payment') refused = m[0]; continue }
        if (r.key === 'payment_request' && EMPLOYER.test(text.slice(Math.max(0, m.index - 60), m.index))) continue
        hit = m[0]
        break
      }
      if (hit !== null) break
    }
    if (hit !== null) out.push(finding(agent, 'content', { title: r.title + where, detail: r.detail, severity: r.severity as Severity, confidence: r.confidence, root: r.root, excerpt: window(hit), reference: r.reference }))
  }
  if (refused !== null && !out.some(f => f.root === 'payment')) out.push(finding(agent, 'content', {
    title: 'The text says no payment is needed', detail: 'This is the sender\'s own statement. It lowers nothing in the score, because scammers write it too.', kind: 'claim', polarity: 'neutral', root: 'no_fee_claim', excerpt: window(refused) }))
  return out
}

/** Selection first, money afterwards. Weighted low because the payment request is already scored. */
export function sequence(text: string, found: Finding[]): Finding | null {
  const pay = found.find(f => f.root === 'payment' && f.excerpt)
  if (!pay) return null
  const flat = text.replace(/\s+/g, ' '), at = flat.indexOf(pay.excerpt!)
  const seen = STAGES.filter(([, rx]) => { const m = rx.exec(flat); return m && m.index < at }).map(s => s[0])
  return !seen.includes('selection') ? null : finding(AGENT, 'content', {
    title: 'Selection first, then a payment request', detail: `The messages move through ${seen.join(' → ')} → payment. Building commitment before asking for money is how staged recruitment scams work.`,
    kind: 'inference', severity: 'low', confidence: 0.85, root: 'staged_sequence', reference: 'ftc_job_scams' })
}
