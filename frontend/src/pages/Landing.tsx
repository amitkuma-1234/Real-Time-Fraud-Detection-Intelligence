import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { Footer } from '../App'
import { Logo, useTitle } from '../ui'

const NOTES = [
  { n: 1, t: 'Not the company’s domain', d: 'infosys.com belongs to Infosys. This one only borrows the name.' },
  { n: 2, t: 'Chosen without an interview', d: 'An offer that skips selection is there to rush you.' },
  { n: 3, t: 'Asks you to pay', d: 'Employers pay you. “Refundable” does not change that.' },
  { n: 4, t: 'A deadline to stop you checking', d: 'Real offers survive a phone call to the company.' },
]
const M = ({ n, children }: { n: number; children: string }) => <mark>{children}<sup className="ml-0.5 font-sans text-[0.7em] font-bold">{n}</sup></mark>

const CHECKS = [
  ['The sender', 'Who owns the address, how old the domain is, whether replies go somewhere else, and what the mail headers say about spoofing.'],
  ['The words', 'Requests for fees, codes or ID, fake cheques, task schemes, and chats that build up to a payment. A genuine “we never charge fees” notice is read as exactly that.'],
  ['The links', 'Look-alike names, hidden destinations, redirects and sign-in pages. We open them in isolation, so you do not have to.'],
  ['The documents', 'Offer letters in PDF, Word or photo: payment clauses, leftover template text, hidden scripts and mismatched contacts.'],
]

export default function Landing() {
  useTitle('Check a job offer before you trust it')
  return (
    <>
      <header className="on-petrol bg-petrol text-white">
        <div className="wrap flex items-center justify-between gap-4 py-3">
          <Logo light />
          <nav aria-label="Main" className="flex items-center gap-1 sm:gap-4"><Link to="/help" className="hidden min-h-11 items-center px-2 font-medium text-white no-underline hover:underline sm:flex">How it works</Link><Link to="/login" className="flex min-h-11 items-center px-2 font-medium text-white no-underline hover:underline">Sign in</Link></nav>
        </div>
        <div className="wrap grid items-center gap-10 pt-8 pb-14 lg:grid-cols-[5fr_7fr] lg:pt-14 lg:pb-20">
          <div>
            <h1 className="!text-[clamp(2.4rem,5.4vw,4rem)] !leading-[1.02]">Check the job before it costs you</h1>
            <p className="mt-5 max-w-[46ch] text-lg text-petrol-light">Paste a recruiter’s email, a job advert, a link or an offer letter. Vouchline marks what does not add up and shows the evidence for each point.</p>
            <div className="mt-8 flex flex-wrap gap-3"><Link to="/register" className="btn-marker">Check something now <ArrowRight className="size-5" aria-hidden /></Link></div>
          </div>
          <figure className="min-w-0">
            <div className="grid overflow-hidden rounded-lg bg-white text-ink shadow-[0_24px_60px_-20px_rgb(0_0_0/0.6)] md:grid-cols-[3fr_2fr]">
              <div className="p-5 sm:p-7">
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 border-b border-rule pb-4 text-sm"><dt className="text-soft">From</dt><dd className="min-w-0 break-words">HR Desk &lt;hr@<M n={1}>infosys-careers.example</M>&gt;</dd><dt className="text-soft">Subject</dt><dd className="font-semibold">Offer letter: Software Trainee</dd></dl>
                <div className="space-y-3 pt-4 leading-relaxed"><p>Dear candidate,</p><p>Congratulations! Your profile is <M n={2}>selected without interview</M>.</p><p>To release your laptop, <M n={3}>pay a refundable deposit of ₹4,999</M> <M n={4}>within 24 hours</M> or your seat goes to the next candidate.</p><p>HR Desk</p></div>
              </div>
              <ol className="space-y-4 bg-wash p-5 text-sm sm:p-7">{NOTES.map(x => <li key={x.n} className="grid grid-cols-[1.25rem_1fr] gap-2"><b className="flex size-5 items-center justify-center rounded-sm bg-marker text-xs">{x.n}</b><span><b className="block">{x.t}</b>{x.d}</span></li>)}</ol>
            </div>
            <figcaption className="mt-3 text-sm text-petrol-light">An invented example message.</figcaption>
          </figure>
        </div>
      </header>
      <main>
        <section className="wrap py-14 sm:py-20">
          <h2 className="!text-3xl">What gets checked</h2>
          <dl className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">{CHECKS.map(([t, d]) => <div key={t} className="border-t-3 border-petrol pt-3"><dt className="text-lg font-bold">{t}</dt><dd className="mt-1 max-w-prose text-soft">{d}</dd></div>)}</dl>
        </section>
        <section className="bg-marker"><div className="wrap grid gap-6 py-14 sm:py-16 md:grid-cols-[2fr_3fr] md:gap-12">
          <h2 className="!text-3xl">It tells you what it does not know</h2>
          <div className="max-w-prose space-y-4 text-lg"><p>Every report keeps confirmed facts, warning signs, model opinions and open questions apart. If a check could not run, the report says so.</p><p>A low score is never called “verified”, and a Gmail address or a small company is not treated as proof of fraud.</p></div>
        </div></section>
        <section className="wrap flex flex-wrap items-center justify-between gap-6 py-14 sm:py-20"><div><h2 className="!text-3xl">Your messages stay yours</h2><p className="mt-3 max-w-prose text-soft">Reports are encrypted in storage and visible only to you. Files are read on your own device and never uploaded. You can delete everything at any time.</p></div><Link to="/register" className="btn">Create an account</Link></section>
      </main>
      <Footer />
    </>
  )
}
