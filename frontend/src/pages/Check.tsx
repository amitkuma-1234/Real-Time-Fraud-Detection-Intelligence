import { FileText, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, type Investigation, type Kind } from '../api'
import { useAuth } from '../App'
import { ACCEPT, checkName, readFile } from '../files'
import { ErrorNote, Field, Page, useAction } from '../ui'

const TYPES: { k: Kind | ''; label: string; ph: string; tip?: string }[] = [
  { k: '', label: 'Anything', ph: 'Paste the message, advert, chat or link here' },
  { k: 'email', label: 'Email', ph: 'Paste the whole email, including the From line', tip: 'For the strongest check, open the email in Gmail, choose “Show original”, and paste everything. The headers show whether the sender was spoofed.' },
  { k: 'recruiter', label: 'Recruiter', ph: 'Paste anything they have sent you (optional)', tip: 'Fill in the name, email address and company under “What do they claim?”.' },
  { k: 'job_posting', label: 'Job advert', ph: 'Paste the full job description' },
  { k: 'document', label: 'Offer letter', ph: 'Add the file below, or paste its text' },
  { k: 'conversation', label: 'Chat', ph: 'Paste the messages in order, oldest first', tip: 'Include the early messages. Many scams only show in the sequence.' },
  { k: 'url', label: 'Link', ph: 'https://', tip: 'Do not open it yourself. We read the page without running any of its code.' },
]

export default function Check() {
  const { user } = useAuth()
  const [q, setQ] = useSearchParams()
  const type = TYPES.find(t => t.k === (q.get('type') ?? '')) ?? TYPES[0]
  const [text, setText] = useState(''), [file, setFile] = useState<File | null>(null), [fileError, setFileError] = useState(''), [over, setOver] = useState(false), [reading, setReading] = useState(false)
  const [ctx, setCtx] = useState({ company: '', company_website: '', recruiter_name: '', recruiter_email: '', linkedin_url: '' })
  const [live, setLive] = useState(true), [llm, setLlm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const a = useAction(), nav = useNavigate()
  const pick = (f?: File | null) => {
    if (!f) return
    try { checkName(f.name, f.size) } catch (e) { return setFileError((e as Error).message) }
    setFileError(''); setFile(f)
  }
  const ready = text.trim() || file || ctx.recruiter_email.trim()
  const go = async () => {
    const form = new FormData()
    form.set('text', text); form.set('kind', type.k); form.set('context', JSON.stringify(ctx)); form.set('live_checks', String(live)); form.set('llm', String(llm))
    if (file) {
      setReading(true)
      const got = await readFile(file).finally(() => setReading(false))
      if ('eml' in got) { form.set('text', got.eml); form.set('eml', 'true') } else form.set('document', JSON.stringify(got.document))
    }
    const r = await api<Investigation>('/investigations', { form })
    nav(`/reports/${r.id}`)
  }
  const field = (k: keyof typeof ctx, label: string, extra = {}) => <Field label={label} value={ctx[k]} onChange={e => setCtx({ ...ctx, [k]: e.target.value })} {...extra} />
  return (
    <Page title="What would you like checked?">
      <form onSubmit={a.submit(go)} aria-busy={a.busy}>
        <fieldset disabled={a.busy} className="grid gap-8 lg:grid-cols-[3fr_2fr]">
          <div className="min-w-0">
            <div role="group" aria-label="Type of submission" className="mb-4 flex flex-wrap gap-2">{TYPES.map(t => <button type="button" key={t.k} aria-pressed={t === type} onClick={() => setQ(t.k ? { type: t.k } : {}, { replace: true })} className={`min-h-11 rounded-md px-4 font-medium ${t === type ? 'bg-petrol text-white' : 'bg-wash hover:bg-petrol-light'}`}>{t.label}</button>)}</div>
            {type.tip && <p className="mb-3 max-w-prose text-soft">{type.tip}</p>}
            <label htmlFor="text" className="sr-only">Message, advert, chat or link</label>
            <textarea id="text" className="field min-h-72 resize-y p-4" maxLength={60000} placeholder={type.ph} value={text} onChange={e => setText(e.target.value)} />
            <div onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]) }} className={`mt-3 flex flex-wrap items-center gap-3 rounded-md border-2 border-dashed p-3 ${over ? 'border-petrol bg-petrol-light' : 'border-rule'}`}>
              {file ? <><FileText className="size-5 shrink-0 text-petrol" aria-hidden /><span className="min-w-0 flex-1 truncate font-medium">{file.name}</span><button type="button" className="flex size-11 items-center justify-center" aria-label={`Remove ${file.name}`} onClick={() => { setFile(null); if (input.current) input.current.value = '' }}><X className="size-5" /></button></>
                : <><button type="button" className="btn-quiet" onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />Add a file</button><span className="text-sm text-soft">PDF, Word, text, .eml or a screenshot, up to 10 MB. It is read on your device, and only its text is sent.</span></>}
              <input ref={input} type="file" accept={ACCEPT} className="hidden" aria-label="File" onChange={e => pick(e.target.files?.[0])} />
            </div>
            {fileError && <p role="alert" className="mt-2 text-critical">{fileError}</p>}
            <div className="mt-6 space-y-4">
              {a.error && <ErrorNote>{a.error}</ErrorNote>}
              <div className="flex flex-wrap items-center gap-4"><button className="btn min-w-44 text-lg" disabled={a.busy || !ready}>{a.busy ? 'Checking…' : 'Check it'}</button>
                {a.busy && <p role="status" className="min-w-0 flex-1 text-soft">{reading ? 'Reading the file on your device. A photo or scan can take a minute.' : live ? 'Reading it and looking up the sender and links. This can take up to a minute.' : 'Reading it.'}</p>}</div>
            </div>
          </div>
          <div className="space-y-6">
            <div className="space-y-4 rounded-lg bg-wash p-5"><div><h2 className="!text-lg">What do they claim?</h2><p className="text-sm text-soft">Optional, but it lets us compare the claim with the evidence.</p></div>
              {field('company', 'Company', { maxLength: 200 })}{field('company_website', 'Company’s real website', { maxLength: 300, hint: 'Find it yourself. Do not copy it from the message.' })}{field('recruiter_name', 'Recruiter’s name', { maxLength: 200 })}{field('recruiter_email', 'Recruiter’s email', { maxLength: 320, type: 'email' })}{field('linkedin_url', 'Their LinkedIn profile', { maxLength: 300 })}</div>
            <div className="space-y-3">
              <label className="flex gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-petrol" checked={live} onChange={e => setLive(e.target.checked)} /><span>Look up domains and links<span className="block text-sm text-soft">Sends domain names to public DNS and registration services and opens linked pages from our server.</span></span></label>
              {user?.llm_available && user.llm_consent && <label className="flex gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-petrol" checked={llm} onChange={e => setLlm(e.target.checked)} /><span>Add an AI review<span className="block text-sm text-soft">Sends the text to {user.llm_name}, an outside AI company. Leave this off for confidential messages.</span></span></label>}
            </div>
          </div>
        </fieldset>
      </form>
    </Page>
  )
}
