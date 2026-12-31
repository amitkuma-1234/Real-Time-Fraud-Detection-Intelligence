import { Bookmark, Download, ExternalLink, Printer, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { KINDS, LEVELS, api, when, type Finding, type Investigation } from '../api'
import Assistant from '../Assistant'
import { markUp } from '../marks'
import { ErrorNote, Spinner, useAction, useLoad, useTitle } from '../ui'

const GROUPS: { title: string; note: string; pick: (f: Finding) => boolean }[] = [
  { title: 'Warning signs', note: 'Things in the submission that fit known scam behaviour.', pick: f => f.polarity === 'risk' && (f.kind === 'indicator' || f.kind === 'claim') },
  { title: 'Confirmed facts', note: 'Read directly from the submission or a public record.', pick: f => f.kind === 'confirmed_fact' },
  { title: 'Opinions', note: 'Conclusions drawn by a model or by comparing findings. They can be wrong.', pick: f => f.kind === 'inference' },
  { title: 'Unverified claims', note: 'What the sender says about themselves.', pick: f => f.kind === 'claim' && f.polarity !== 'risk' },
  { title: 'Still unknown', note: 'We could not determine these.', pick: f => f.kind === 'unknown' },
]
const SEV: Record<Finding['severity'], string> = { critical: 'text-critical', high: 'text-high', medium: 'text-moderate', low: 'text-soft', info: 'text-soft' }
const AGENTS: Record<string, string> = { intake: 'Reading the submission', scam_pattern: 'Scam patterns', email_fraud: 'Email and sender', url_security: 'Links', document: 'Document', job_posting: 'Job advert', recruiter_identity: 'Recruiter identity', company_intelligence: 'Company', context_review: 'AI review' }

function Item({ f }: { f: Finding }) {
  return (
    <li id={f.id} className="scroll-mt-4 py-4 target:bg-[#fffbe0]">
      <h3>{f.title}{f.polarity === 'risk' && <span className={`ml-2 text-sm font-semibold ${SEV[f.severity]}`}>{f.severity}</span>}{f.polarity === 'reassuring' && <span className="ml-2 text-sm font-semibold text-low">reassuring</span>}</h3>
      <p className="mt-1 max-w-prose">{f.detail}</p>
      {f.excerpt && <p className="mt-2 font-mono text-sm break-words"><mark>{f.excerpt}</mark></p>}
      <p className="mt-2 text-sm text-soft">{f.source.name}, {when(f.source.retrieved_at)}{f.polarity === 'risk' && `. Confidence ${Math.round(f.confidence * 100)}%`}</p>
    </li>
  )
}

export default function ReportPage() {
  const { id } = useParams()
  const { data, error, reload, setData } = useLoad<Investigation>(`/investigations/${id}`)
  const a = useAction(), nav = useNavigate()
  useTitle(data ? data.title : 'Report')
  if (error) return <div className="wrap py-12"><ErrorNote retry={reload}>{error}</ErrorNote><p className="mt-6"><Link className="link" to="/reports">All reports</Link></p></div>
  if (!data) return <div className="wrap"><Spinner /></div>
  const r = data.report, l = LEVELS[r.assessment.level], risks = r.findings.filter(f => f.polarity === 'risk')
  const pieces = markUp(r.text, risks), nums = new Map(pieces.filter(p => p.finding).map((p, i) => [p.finding!.id, i + 1]))
  const facts: [string, string][] = ([['Sender', r.entities.sender], ['Reply address', r.email?.reply_to ?? ''], ['Recruiter', r.entities.recruiter ?? ''], ['Company', r.entities.companies.join(', ')], ['Links', r.entities.urls.join('\n')], ['Phone', r.entities.phones.join(', ')], ['Amounts', r.entities.money.join(', ')], ['File', r.document ? `${r.document.filename}${r.document.pages ? `, ${r.document.pages} pages` : ''}` : '']] as [string, string][]).filter(x => x[1])
  const incomplete = r.trace.filter(t => t.status === 'failed' || t.status === 'timeout')
  return (
    <article>
      <header className={`${l.bg} on-petrol text-white`}><div className="wrap grid gap-6 py-8 sm:py-10 md:grid-cols-[1fr_auto] md:items-end">
        <div className="min-w-0"><p className="truncate opacity-90">{KINDS[r.kind]}: {data.title}</p><h1 className="mt-2">{l.label}</h1><p className="mt-3 max-w-[62ch] text-lg">{r.assessment.summary}</p></div>
        {r.assessment.score != null && <p className="leading-none"><span className="text-7xl font-bold tabular-nums" style={{ fontStretch: '80%' }}>{r.assessment.score}</span><span className="text-xl"> / 100</span><span className="mt-2 block text-sm">{r.assessment.confidence} confidence</span></p>}
      </div></header>
      <div className="wrap flex flex-wrap gap-2 border-b border-rule py-3 print:hidden">
        <button className="btn-quiet" aria-pressed={data.saved} disabled={a.busy} onClick={() => a.run(async () => { const s = await api<Investigation>(`/investigations/${id}`, { method: 'PATCH', json: { saved: !data.saved } }); setData({ ...data, saved: s.saved }) })}><Bookmark className={`size-4 ${data.saved ? 'fill-marker' : ''}`} aria-hidden />{data.saved ? 'Saved' : 'Save'}</button>
        <button className="btn-quiet" onClick={() => window.print()}><Printer className="size-4" aria-hidden />Print or save as PDF</button><a className="btn-quiet" href={`/api/investigations/${id}/export?format=json`} download><Download className="size-4" aria-hidden />JSON</a>
        <button className="btn-danger sm:ml-auto" disabled={a.busy} onClick={() => { if (confirm('Delete this report? This cannot be undone.')) void a.run(async () => { await api(`/investigations/${id}`, { method: 'DELETE' }); nav('/reports') }) }}><Trash2 className="size-4" aria-hidden />Delete</button>
      </div>
      <div className="wrap space-y-12 py-10">
        {a.error && <ErrorNote>{a.error}</ErrorNote>}
        {incomplete.length > 0 && <ErrorNote>This report is incomplete. These checks did not finish: {incomplete.map(t => AGENTS[t.agent] ?? t.agent).join(', ')}.</ErrorNote>}
        <section><h2>What to do now</h2><ol className="mt-4 max-w-[72ch] list-decimal space-y-2 pl-6 text-lg marker:font-bold">{r.actions.map(x => <li key={x}>{x}</li>)}</ol></section>
        <Assistant id={data.id} level={r.assessment.level} />
        {r.text.trim() && <section className="grid gap-8 lg:grid-cols-[3fr_2fr]">
          <div className="min-w-0"><h2>The message, marked up</h2><div className="mt-4 max-h-[36rem] overflow-auto print:max-h-none print:overflow-visible rounded-lg border border-rule p-5 break-words whitespace-pre-wrap" tabIndex={0} role="region" aria-label="Submitted text">{pieces.map((p, i) => p.finding ? <mark key={i}><a href={`#${p.finding.id}`} className="text-ink no-underline" title={p.finding.title}>{p.text}<sup className="ml-0.5 text-[0.7em] font-bold">{nums.get(p.finding.id)}</sup></a></mark> : p.text)}</div></div>
          <div>{nums.size > 0 ? <ol className="space-y-3 lg:pt-11">{risks.filter(f => nums.has(f.id)).sort((x, y) => nums.get(x.id)! - nums.get(y.id)!).map(f => <li key={f.id} className="grid grid-cols-[1.5rem_1fr] gap-2"><b className="flex size-6 items-center justify-center rounded-sm bg-marker text-sm">{nums.get(f.id)}</b><a href={`#${f.id}`} className="font-medium text-ink">{f.title}</a></li>)}</ol> : <p className="text-soft lg:pt-11">No passage was marked.</p>}</div>
        </section>}
        <div className="grid gap-12 lg:grid-cols-[3fr_2fr]">
          <div className="min-w-0 space-y-10">{GROUPS.map(g => { const fs = r.findings.filter(g.pick); return fs.length ? <section key={g.title}><h2>{g.title}</h2><p className="mt-1 text-soft">{g.note}</p><ul className="mt-3 divide-y divide-rule border-y border-rule">{fs.map(f => <Item key={f.id} f={f} />)}</ul></section> : null })}</div>
          <aside className="space-y-10">
            {facts.length > 0 && <section><h2>Details we read</h2><dl className="mt-3 space-y-3">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-soft">{k}</dt><dd className="break-words whitespace-pre-line">{v}</dd></div>)}</dl></section>}
            {r.assessment.contributions.length > 0 && <section><h2>How the score adds up</h2><ul className="mt-3 space-y-3">{r.assessment.contributions.map(c => <li key={c.root} className="text-sm"><span>{c.title}</span><span className="mt-1 block h-2 rounded-sm bg-wash"><span className="block h-2 rounded-sm bg-petrol" style={{ width: `${c.strength * 100}%` }} /></span></li>)}</ul><p className="mt-3 text-sm text-soft">Each cause counts once. <Link className="link" to="/help#score">How scoring works</Link></p></section>}
            {r.questions.length > 0 && <section><h2>Questions to ask them</h2><ul className="mt-3 list-disc space-y-2 pl-5">{r.questions.map(x => <li key={x}>{x}</li>)}</ul></section>}
            {r.references.length > 0 && <section><h2>Official guidance</h2><ul className="mt-3 space-y-4">{r.references.map(x => <li key={x.url}><blockquote className="border-l-3 border-petrol pl-3">“{x.quote}”</blockquote><a className="link mt-1 inline-flex items-center gap-1 text-sm" href={x.url} target="_blank" rel="noreferrer">{x.publisher}, {x.published}<ExternalLink className="size-3.5" aria-hidden /></a></li>)}</ul></section>}
            <section><h2>Checks that ran</h2><ul className="mt-3 space-y-2 text-sm">{r.trace.map(t => <li key={t.agent} className="flex flex-wrap justify-between gap-x-4"><span>{AGENTS[t.agent] ?? t.agent}</span><span className={t.status === 'failed' || t.status === 'timeout' ? 'text-critical' : 'text-soft'}>{t.note}</span></li>)}</ul>{!r.live_checks && <p className="mt-3 text-sm text-soft">Online lookups were off for this report.</p>}</section>
            <section className="text-sm text-soft"><h2 className="text-ink">Limits</h2>{r.limitations.map(x => <p className="mt-2" key={x}>{x}</p>)}<p className="mt-2">Report {data.id.slice(0, 8)}, {when(data.created_at)}</p></section>
          </aside>
        </div>
      </div>
    </article>
  )
}
