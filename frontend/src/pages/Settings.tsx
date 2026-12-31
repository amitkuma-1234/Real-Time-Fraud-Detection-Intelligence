import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api'
import { useAuth } from '../App'
import { ErrorNote, Field, Page, useAction } from '../ui'

export default function Settings() {
  const { user, setUser, refresh } = useAuth()
  const [name, setName] = useState(user!.name), [pw, setPw] = useState({ current: '', password: '' }), [del, setDel] = useState(''), [msg, setMsg] = useState('')
  const p = useAction(), w = useAction(), d = useAction(), c = useAction(), nav = useNavigate()
  if (!user) return null
  return (
    <Page title="Settings">
      <p role="status" className={msg ? 'mb-6 rounded-md bg-petrol-light px-4 py-3' : 'sr-only'}>{msg}</p>
      <div className="grid gap-12 lg:grid-cols-2">
        <div className="space-y-12">
          <section><h2>Account</h2><form className="mt-4 space-y-4" onSubmit={p.submit(async () => { await api('/me', { method: 'PATCH', json: { name } }); await refresh(); setMsg('Your name is saved.') })}><p className="text-soft">Signed in as {user.email}</p>{p.error && <ErrorNote>{p.error}</ErrorNote>}<Field label="Name" maxLength={120} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /><button className="btn" disabled={p.busy}>Save name</button></form></section>
          <section><h2>Password</h2><form className="mt-4 space-y-4" onSubmit={w.submit(async () => { await api('/me/password', { json: pw }); setPw({ current: '', password: '' }); setMsg('Your password is changed. Other devices are signed out.') })}>{w.error && <ErrorNote>{w.error}</ErrorNote>}<Field label="Current password" type="password" autoComplete="current-password" required value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} /><Field label="New password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." value={pw.password} onChange={e => setPw({ ...pw, password: e.target.value })} /><button className="btn" disabled={w.busy}>Change password</button></form></section>
        </div>
        <div className="space-y-12">
          <section><h2>Privacy</h2><div className="mt-4 space-y-4">{c.error && <ErrorNote>{c.error}</ErrorNote>}
            <label className="flex gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-petrol" disabled={c.busy || !user.llm_available} checked={user.llm_consent} onChange={e => { const v = e.target.checked; void c.run(async () => { await api('/me', { method: 'PATCH', json: { llm_consent: v } }); await refresh() }) }} /><span>Allow the AI assistant<span className="block text-sm text-soft">{user.llm_available ? `When you ask for a summary, a chat answer or an AI review, the text and report go to ${user.llm_name}, an outside AI company. Otherwise nothing is sent.` : 'No AI provider is set up on this server, so nothing is sent.'}</span></span></label>
            <p className="text-soft">{user.retention_days ? `Reports you have not saved are deleted after ${user.retention_days} days.` : 'Reports are kept until you delete them.'}</p><a className="btn-quiet" href="/api/me/export" download="vouchline-data.json">Download all my data</a></div></section>
          <section><h2>Delete data</h2>{d.error && <div className="mt-3"><ErrorNote>{d.error}</ErrorNote></div>}
            <p className="mt-3 text-soft">Removes every report. Your account stays.</p><button className="btn-danger mt-3" disabled={d.busy} onClick={() => { if (confirm('Delete all your reports? This cannot be undone.')) void d.run(async () => { await api('/investigations', { method: 'DELETE' }); setMsg('All your reports are deleted.') }) }}>Delete all reports</button>
            <form className="mt-8 space-y-3" onSubmit={d.submit(async () => { if (!confirm('Delete your account and all reports for good?')) return; await api('/me/delete', { json: { password: del } }); setUser(null); nav('/') })}><p className="text-soft">Removes your account and every report. Community reports you sent stay, without your name.</p><Field label="Your password" type="password" autoComplete="current-password" required value={del} onChange={e => setDel(e.target.value)} /><button className="btn-danger" disabled={d.busy}>Delete my account</button></form></section>
        </div>
      </div>
    </Page>
  )
}
