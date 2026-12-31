import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { Page } from '../ui'

export default function Help() {
  const { hash } = useLocation()
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView() }, [hash])
  return (
    <Page title="How it works">
      <div className="max-w-[70ch] space-y-12 [&_h2]:mb-3 [&_li]:mb-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6">
        <section><h2>What to send</h2><p>Paste or upload whatever you received. The more complete it is, the more can be checked.</p><ul><li>For email, include the original headers. In Gmail, open the message menu and choose “Show original”. Without headers, nobody can say whether the sender was spoofed.</li><li>For chats, start with the first message. Many scams build trust first and ask for money later.</li><li>Add the company’s real website if you know it. That turns a guess about the sender into a direct comparison.</li></ul></section>
        <section id="score"><h2>How scoring works</h2><p>Each warning sign has a severity and a confidence. Signs combine so that several moderate ones add up, and signs with the same cause count once.</p><ul><li>75 and above is critical, 50 is high, 25 is moderate. Below that is low.</li><li>The text model and language model together can never lift a report above moderate. High and critical ratings need concrete evidence.</li><li>A good sign, such as a passed authentication check, takes off a few points at most, and nothing if there is a critical sign.</li><li>With too little to go on, the report says so and gives no score.</li></ul><p>The score orders the evidence. It is not the probability that something is a scam.</p></section>
        <section><h2>What it cannot do</h2><ul><li>It cannot confirm that a person works for a company. Only the company can.</li><li>It does not read LinkedIn profiles or private employee lists.</li><li>It does not check company registers yet.</li><li>It cannot tell a genuine logo, stamp or signature from a copied one.</li><li>Content rules work best in English, with some Hindi in Latin letters.</li></ul></section>
        <section id="privacy"><h2>Privacy</h2><ul><li>We store the text of your submission and its report, encrypted, until you delete them. Uploaded files are not kept, only the text read from them.</li><li>With online lookups on, domain names go to public DNS and registration services, and linked pages are opened from our server. If the operator has enabled them, links without their query part also go to Google Safe Browsing and URLhaus.</li><li>Text goes to an outside AI provider only if you allow it in Settings and tick the box for that check.</li><li>Moderators see what you write in a community report. They cannot open your private reports.</li></ul></section>
        <section><h2>If you have already paid or shared details</h2><ul><li>Call your bank straight away and ask it to stop or dispute the payment.</li><li>Change any password you shared, starting with your email account.</li><li>Keep every message and receipt, and report it to the police or your national cybercrime service.</li><li>Ignore anyone who offers to recover the money for a fee.</li></ul></section>
      </div>
    </Page>
  )
}
