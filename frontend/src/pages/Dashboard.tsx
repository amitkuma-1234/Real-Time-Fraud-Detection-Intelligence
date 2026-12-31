import { Link } from 'react-router'
import { LEVELS, type Level, type Summary } from '../api'
import { Empty, ErrorNote, Page, Spinner, useLoad } from '../ui'
import { ReportList } from './History'

const ORDER: Level[] = ['critical', 'high', 'moderate', 'low', 'insufficient']

export default function Dashboard() {
  const stats = useLoad<{ total: number; levels: Partial<Record<Level, number>>; saved: number }>('/investigations/stats')
  const recent = useLoad<{ total: number; items: Summary[] }>('/investigations?limit=6')
  const err = stats.error || recent.error
  const s = stats.data
  const serious = (s?.levels.critical ?? 0) + (s?.levels.high ?? 0)
  return (
    <Page title="Your checks" actions={<Link to="/check" className="btn">Check something</Link>}>
      {err ? <ErrorNote retry={() => { stats.reload(); recent.reload() }}>{err}</ErrorNote> : !s || !recent.data ? <Spinner /> : s.total === 0 ? (
        <Empty title="Nothing checked yet"><p>Got a message from a recruiter that feels off? Paste it in and see what stands out.</p><Link to="/check" className="btn mt-5">Start a check</Link></Empty>
      ) : (
        <div className="grid gap-10 lg:grid-cols-[2fr_3fr]">
          <section aria-label="Overview" className="self-start rounded-lg bg-petrol p-6 text-white">
            <p className="text-6xl font-bold tabular-nums" style={{ fontStretch: '88%' }}>{serious}</p>
            <p className="mt-1 text-lg">of {s.total} {s.total === 1 ? 'check' : 'checks'} came back high or critical</p>
            <ul className="mt-6 space-y-3">{ORDER.filter(l => s.levels[l]).map(l => <li key={l}><Link to={`/reports?level=${l}`} className="block text-white no-underline hover:underline"><span className="flex justify-between"><span>{LEVELS[l].label}</span><span className="tabular-nums">{s.levels[l]}</span></span><span className="mt-1 block h-2 rounded-sm bg-white/15"><span className={`block h-2 rounded-sm ${l === 'critical' || l === 'high' ? 'bg-marker' : 'bg-petrol-light'}`} style={{ width: `${(100 * s.levels[l]!) / s.total}%` }} /></span></Link></li>)}</ul>
            <p className="mt-6"><Link className="text-white" to="/reports?saved=1">{s.saved} saved</Link></p>
          </section>
          <section><h2 className="mb-3">Most recent</h2><ReportList items={recent.data.items} />{s.total > 6 && <p className="mt-4"><Link className="link" to="/reports">All {s.total} reports</Link></p>}</section>
        </div>
      )}
    </Page>
  )
}
