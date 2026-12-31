// Stands in for the Groq API in browser tests, so they need no key and no internet.
import { createServer } from 'node:http'

createServer((req, res) => {
  let raw = ''
  req.on('data', d => { raw += d }).on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'GET') return res.end('{}')
    const { messages } = JSON.parse(raw), system = messages[0].content, last = messages.at(-1).content
    if (last.includes('make it fail')) { res.statusCode = 500; return res.end('{}') }
    const lang = /whole reply in (\w+)/.exec(system)[1]
    const content = `${last.startsWith('Write a summary') ? 'Summary' : 'Answer'} in ${lang}. ${{ Hindi: 'यह पैसे मत भेजिए, पहले कंपनी से पूछिए', Hinglish: 'Paise mat bhejo, yeh sahi nahi hai, pehle company se pata karo aur kisi ko batao' }[lang] ?? 'Do not pay'}. Call https://invented.example now.`
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }))
  })
}).listen(8098, '127.0.0.1')
