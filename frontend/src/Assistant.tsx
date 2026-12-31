import { Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api, type Level } from './api'
import { useAuth } from './App'
import { ErrorNote, Spinner, useAction, useLoad } from './ui'

type Lang = 'en' | 'hi' | 'hinglish'
interface Message { id: number; role: 'summary' | 'user' | 'assistant'; language: Lang; content: string }
const LANGS: [Lang, string, string][] = [['en', 'English', 'en'], ['hi', 'हिन्दी', 'hi'], ['hinglish', 'Hinglish', 'hi-Latn']]
const tag = (l: Lang) => LANGS.find(x => x[0] === l)![2]
const ideas = (level: Level) => level === 'critical' || level === 'high'
  ? ['Why is this risky?', 'Maine paise bhej diye, ab kya karu?', 'मुझे अब क्या करना चाहिए?']
  : ['What should I check before I reply?', 'Kaise pata karu ki company asli hai?', 'Write a polite reply asking for proof']

const Text = ({ m }: { m: Message }) => <p lang={tag(m.language)} className="break-words whitespace-pre-line">{m.content}</p>

export default function Assistant({ id, level }: { id: string; level: Level }) {
  const { user } = useAuth()
  if (!user?.llm_available) return null
  return (
    <section id="assistant" aria-labelledby="assistant-title" className="scroll-mt-4 rounded-lg bg-petrol-light p-5 sm:p-8">
      <h2 id="assistant-title">Ask about this report</h2>
      {user.llm_consent ? <Panel id={id} level={level} provider={user.llm_name} /> : <Consent provider={user.llm_name} />}
    </section>
  )
}

function Consent({ provider }: { provider: string }) {
  const { refresh } = useAuth(), a = useAction()
  return (
    <div className="mt-3 max-w-prose space-y-4">
      <p>Get a plain summary and ask your own questions in English, हिन्दी or Hinglish.</p>
      <p>To answer, we send this report, the text you submitted and your questions to {provider}, an outside AI company. Long numbers, PANs and codes we recognise are hidden first. Names and email addresses are not. Nothing is sent until you ask for something, and you can turn this off in <Link className="link" to="/settings">Settings</Link>.</p>
      {a.error && <ErrorNote>{a.error}</ErrorNote>}
      <button className="btn" disabled={a.busy} onClick={() => a.run(async () => { await api('/me', { method: 'PATCH', json: { llm_consent: true } }); await refresh() })}>Turn on the AI assistant</button>
    </div>
  )
}

function Panel({ id, level, provider }: { id: string; level: Level; provider: string }) {
  const path = `/investigations/${id}/assistant`
  const { data, error, reload, setData } = useLoad<Message[]>(path)
  const [lang, setLang] = useState<Lang | null>(null), [q, setQ] = useState(''), [pending, setPending] = useState('')
  const s = useAction(), c = useAction(), log = useRef<HTMLDivElement>(null)
  const chat = data?.filter(m => m.role !== 'summary') ?? []
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [chat.length, pending])
  if (error) return <div className="mt-4"><ErrorNote retry={reload}>{error}</ErrorNote></div>
  if (!data) return <Spinner />
  const summaries = data.filter(m => m.role === 'summary'), summary = summaries.find(m => m.language === lang) ?? (lang ? undefined : summaries[0])
  const add = (ms: Message[]) => setData(d => [...(d ?? []), ...ms.filter(m => !d?.some(x => x.id === m.id))])

  const summarise = (l: Lang) => {
    setLang(l)
    if (!summaries.some(m => m.language === l)) void s.run(async () => add([await api<Message>(`${path}/summary`, { json: { language: l } })]))
  }
  const ask = async (text: string) => {
    const question = text.trim()
    if (!question || c.busy) return
    setPending(question); setQ('')
    if (!await c.run(async () => add(await api<Message[]>(`${path}/chat`, { json: { question } })))) setQ(question)
    setPending('')
  }

  return (
    <div className="mt-4 grid gap-8 lg:grid-cols-2">
      <div className="min-w-0">
        <h3>Summary</h3>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Summary language">{LANGS.map(([l, label, code]) => <button key={l} lang={code} className="btn-quiet aria-pressed:border-petrol aria-pressed:bg-petrol aria-pressed:text-white" aria-pressed={(lang ?? summary?.language) === l} disabled={s.busy} onClick={() => summarise(l)}>{label}</button>)}</div>
        <div className="mt-4" aria-live="polite">
          {s.busy ? <Spinner label="Writing your summary" /> : s.error ? <ErrorNote retry={() => summarise(lang ?? 'en')}>{s.error}</ErrorNote> : summary ? <Text m={summary} /> : <p className="text-soft">Pick a language to get a short summary.</p>}
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex min-h-11 items-center justify-between gap-3"><h3>Questions</h3>{chat.length > 0 && <button className="btn-quiet" disabled={c.busy} onClick={() => { if (confirm('Clear this chat?')) void c.run(async () => { await api(path, { method: 'DELETE' }); setData(summaries) }) }}>Clear chat</button>}</div>
        {(chat.length > 0 || pending) && <div ref={log} role="log" aria-label="Chat" tabIndex={0} className="mt-2 max-h-[30rem] space-y-3 overflow-y-auto rounded-md bg-white p-4">
          {chat.map(m => <div key={m.id} className={m.role === 'user' ? 'ml-8 w-fit justify-self-end rounded-md bg-wash px-3 py-2 font-medium' : ''}><span className="sr-only">{m.role === 'user' ? 'You' : 'Assistant'}: </span><Text m={m} /></div>)}
          {pending && <><p className="ml-8 w-fit rounded-md bg-wash px-3 py-2 font-medium break-words">{pending}</p><Spinner label="Thinking" /></>}
        </div>}
        {chat.length === 0 && !pending && <ul className="mt-2 flex flex-wrap gap-2">{ideas(level).map(x => <li key={x}><button className="btn-quiet py-2 text-left" onClick={() => void ask(x)}>{x}</button></li>)}</ul>}
        {c.error && <div className="mt-3"><ErrorNote>{c.error}</ErrorNote></div>}
        <form className="mt-3" onSubmit={e => { e.preventDefault(); void ask(q) }}>
          <label htmlFor="question" className="mb-1 block font-medium">Your question</label>
          <div className="flex items-end gap-2">
            <textarea id="question" rows={2} maxLength={2000} className="field resize-y" placeholder="English, हिन्दी ya Hinglish" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(q) } }} />
            <button className="btn" disabled={c.busy || !q.trim()}><Send className="size-4" aria-hidden />Ask</button>
          </div>
        </form>
      </div>
      <p className="text-sm text-soft lg:col-span-2">Written by AI through {provider}. It can be wrong and cannot look anything up. It never changes the risk level above. Do not type passwords, OTPs or ID numbers here.</p>
    </div>
  )
}
