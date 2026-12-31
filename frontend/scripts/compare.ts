/** Compares this engine with the Python one: node --experimental-strip-types scripts/compare.ts CASES.json (made by backend/ml/dump_cases.py) */
import { readFileSync } from 'node:fs'
import { EMPTY, investigate } from '../server/investigate.ts'

const cases = JSON.parse(readFileSync(process.argv[2], 'utf8')), tally: Record<string, number> = {}, shown: Record<string, number> = {}
let slowest = 0
for (const c of cases) {
  const t0 = performance.now(), r = await investigate(c.text, { ctx: { ...EMPTY, ...c.ctx }, live: false })
  slowest = Math.max(slowest, performance.now() - t0)
  const mine = { kind: r.kind, level: r.assessment.level, score: r.assessment.score, entities: r.entities, actions: r.actions, findings: r.findings.map(f => [f.root, f.polarity, f.severity, f.title, f.detail, f.excerpt]) }
  for (const k of Object.keys(mine) as (keyof typeof mine)[]) {
    const canon = (v: unknown) => JSON.stringify(k === 'findings' ? [...v as unknown[][]].map(x => JSON.stringify(x)).sort() : k === 'entities' ? Object.fromEntries(Object.entries(v as object).sort()) : v), a = canon(c[k]), b = canon(mine[k])
    if (a === b) continue
    tally[k] = (tally[k] ?? 0) + 1
    if ((shown[k] = (shown[k] ?? 0) + 1) > 4) continue
    if (k === 'findings') { const A: string[] = JSON.parse(a), B: string[] = JSON.parse(b); console.log(`findings: ${JSON.stringify(c.text.slice(0, 50))}\n  python only: ${A.filter(x => !B.includes(x)).join('\n    ')}\n  ts only:     ${B.filter(x => !A.includes(x)).join('\n    ')}`) }
    else console.log(`${k}: ${JSON.stringify(c.text.slice(0, 50))}\n  python ${a}\n  ts     ${b}`)
  }
}
console.log(`${cases.length} cases, slowest ${slowest.toFixed(0)} ms, differences:`, tally)
