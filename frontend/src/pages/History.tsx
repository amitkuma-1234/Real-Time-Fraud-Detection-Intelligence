import { Bookmark } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { KINDS, LEVELS, when, type Summary } from '../api'
import { Empty, ErrorNote, LevelTag, Page, Spinner, useLoad } from '../ui'

export const ReportList = ({ items }: { items: Summary[] }) => (
  <ul className="divide-y divide-rule border-y border-rule">{items.map(i => (
    <li key={i.id}><Link to={`/reports/${i.id}`} className="grid gap-x-6 gap-y-1 py-4 text-ink no-underline hover:bg-wash sm:grid-cols-[1fr_auto] sm:px-2">
      <span className="min-w-0 truncate font-semibold">{i.saved && <Bookmark className="mr-1.5 inline size-4 fill-marker" aria-label="Saved" />}{i.title}</span><LevelTag level={i.level} score={i.score} />
      <span className="text-sm text-soft">{KINDS[i.kind]}, {when(i.created_at)}</span>
    </Link></li>))}</ul>
)

const SIZE = 25
export default function History() {
  const [q, setQ] = useSearchParams()
  const level = q.get('level') ?? '', kind = q.get('kind') ?? '', saved = q.get('saved') === '1', page = Math.max(0, Number(q.get('page') ?? 0) || 0)
  const { data, error, reload } = useLoad<{ total: number; items: Summary[] }>(`/investigations?${new URLSearchParams({ level, kind, saved: String(saved), limit: String(SIZE), offset: String(page * SIZE) })}`)
  const set = (k: string, v: string) => { const n = new URLSearchParams(q); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setQ(n) }
  const filtered = level || kind || saved
  return (
    <Page title="Reports" actions={<Link to="/check" className="btn">Check something</Link>}>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <select className="field !w-auto" aria-label="Risk level" value={level} onChange={e => set('level', e.target.value)}><option value="">All risk levels</option>{Object.entries(LEVELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <select className="field !w-auto" aria-label="Type" value={kind} onChange={e => set('kind', e.target.value)}><option value="">All types</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-petrol" checked={saved} onChange={e => set('saved', e.target.checked ? '1' : '')} />Saved only</label>
      </div>
      {error ? <ErrorNote retry={reload}>{error}</ErrorNote> : !data ? <Spinner /> : !data.items.length ? <Empty title={filtered ? 'No reports match' : 'No reports yet'}>{filtered ? <button className="link" onClick={() => setQ({})}>Clear the filters</button> : <p>Reports appear here after your first check.</p>}</Empty> : <>
        <ReportList items={data.items} />
        {data.total > SIZE && <div className="mt-6 flex items-center gap-3"><button className="btn-quiet" disabled={!page} onClick={() => set('page', String(page - 1))}>Newer</button><span className="text-soft tabular-nums">{page * SIZE + 1}–{Math.min(data.total, (page + 1) * SIZE)} of {data.total}</span><button className="btn-quiet" disabled={(page + 1) * SIZE >= data.total} onClick={() => set('page', String(page + 1))}>Older</button></div>}
      </>}
    </Page>
  )
}
