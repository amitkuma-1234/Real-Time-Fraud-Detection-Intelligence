import { useDeferredValue, useState } from 'react'
import { api, when } from '../api'
import { Empty, ErrorNote, Page, Spinner, useAction, useLoad } from '../ui'

export interface CReport { id: string; target_type: string; target: string; category: string; status: string; created_at: string; description?: string; moderator_note?: string; same_target?: number }
export const CATEGORY: Record<string, string> = { payment: 'Asked for money', impersonation: 'Pretended to be someone', phishing: 'Phishing link', fake_job: 'Fake job', fake_offer: 'Fake offer letter', identity_theft: 'Collected ID documents', other: 'Something else' }
const TARGET: Record<string, string> = { email: 'Email address', domain: 'Website', company: 'Company name used', recruiter: 'Recruiter name used', phone: 'Phone number' }
const STATUS: Record<string, string> = { pending: 'Waiting for a moderator', published: 'Published', rejected: 'Not published' }

function Row({ r }: { r: CReport }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [sent, setSent] = useState('')
  const a = useAction()
  return (
    <li className="py-4"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="font-semibold break-words">{r.target}</p><p className="text-sm text-soft">{TARGET[r.target_type]}. {CATEGORY[r.category]}. {when(r.created_at)}</p></div>{!sent && <button className="btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Dispute</button>}</div>
      {sent && <p role="status" className="mt-2 text-low">{sent}</p>}
      {open && !sent && <form className="mt-3 space-y-3" onSubmit={a.submit(async () => setSent((await api<{ message: string }>(`/community/${r.id}/dispute`, { json: { statement: text } })).message))}><label className="block font-medium" htmlFor={`d${r.id}`}>Why is this report wrong?</label><textarea id={`d${r.id}`} className="field" minLength={30} maxLength={4000} required rows={3} value={text} onChange={e => setText(e.target.value)} />{a.error && <ErrorNote>{a.error}</ErrorNote>}<button className="btn" disabled={a.busy}>Send dispute</button></form>}
    </li>
  )
}

export default function Community() {
  const [q, setQ] = useState(''), dq = useDeferredValue(q)
  const list = useLoad<CReport[]>(`/community?q=${encodeURIComponent(dq)}`), mine = useLoad<CReport[]>('/community/mine')
  const blank = { target_type: 'email', target: '', category: 'payment', description: '' }
  const [f, set] = useState(blank), [ok, setOk] = useState(false)
  const a = useAction()
  return (
    <Page title="Community reports" intro="Members report addresses and sites that tried to scam them. A moderator reviews each one before it appears. A listing is an unproven claim, not a verdict.">
      <div className="grid gap-12 lg:grid-cols-[3fr_2fr]">
        <section className="min-w-0"><label htmlFor="q" className="mb-1 block font-medium">Search an address, website, name or number</label><input id="q" type="search" className="field" maxLength={200} value={q} onChange={e => setQ(e.target.value)} />
          <div className="mt-4">{list.error ? <ErrorNote retry={list.reload}>{list.error}</ErrorNote> : !list.data ? <Spinner /> : !list.data.length ? <Empty title={dq ? 'No published report matches' : 'No published reports yet'}><p>{dq ? 'That does not mean it is safe. It may simply not have been reported.' : 'Reports appear here once a moderator has reviewed them.'}</p></Empty> : <ul className="divide-y divide-rule border-y border-rule">{list.data.map(r => <Row key={r.id} r={r} />)}</ul>}</div>
        </section>
        <aside className="space-y-10">
          <form className="space-y-4 rounded-lg bg-wash p-5" onSubmit={a.submit(async () => { await api('/community', { json: f }); set(blank); setOk(true); mine.reload() })}>
            <h2>Report a scam</h2>{ok && <p role="status" className="text-low">Thank you. A moderator will review it.</p>}{a.error && <ErrorNote>{a.error}</ErrorNote>}
            <div><label htmlFor="tt" className="mb-1 block font-medium">What are you reporting?</label><select id="tt" className="field" value={f.target_type} onChange={e => set({ ...f, target_type: e.target.value })}>{Object.entries(TARGET).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="tg" className="mb-1 block font-medium">{TARGET[f.target_type]}</label><input id="tg" className="field" required minLength={3} maxLength={320} value={f.target} onChange={e => { set({ ...f, target: e.target.value }); setOk(false) }} /></div>
            <div><label htmlFor="ct" className="mb-1 block font-medium">What happened?</label><select id="ct" className="field" value={f.category} onChange={e => set({ ...f, category: e.target.value })}>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label htmlFor="ds" className="mb-1 block font-medium">Describe it</label><textarea id="ds" className="field" rows={5} required minLength={30} maxLength={4000} value={f.description} onChange={e => set({ ...f, description: e.target.value })} /><p className="mt-1 text-sm text-soft">At least 30 characters. Only moderators read this text.</p></div>
            <button className="btn w-full" disabled={a.busy}>Send for review</button>
          </form>
          {!!mine.data?.length && <section><h2>Your reports</h2><ul className="mt-3 divide-y divide-rule border-y border-rule">{mine.data.map(r => <li key={r.id} className="py-3"><p className="font-medium break-words">{r.target}</p><p className="text-sm text-soft">{STATUS[r.status]}</p>{r.moderator_note && <p className="text-sm">Moderator: {r.moderator_note}</p>}</li>)}</ul></section>}
        </aside>
      </div>
    </Page>
  )
}
