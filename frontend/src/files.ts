/** Reads an uploaded file inside the browser. The file itself is never sent, only the text and facts found here. */
import { strFromU8, unzipSync, unzlibSync, type UnzipFileInfo } from 'fflate'
import { RejectedFile } from './api'

export const ACCEPT = '.pdf,.docx,.txt,.eml,.png,.jpg,.jpeg'
const MAX = 10 * 1048576, MAX_TEXT = 120_000, MAX_PAGES = 40, MAX_OCR_PAGES = 6, MAX_UNZIPPED = 60 * 1048576, TIMEOUT = 120_000
const MAGIC: Record<string, number[]> = { pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], docx: [0x50, 0x4b, 3, 4], png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], jpg: [0xff, 0xd8, 0xff] }
const READER = '/reader'

interface Read { text: string; pages?: number; metadata?: Record<string, string>; flags?: string[]; ocr_used?: boolean }
export interface ReadFile extends Read { filename: string; file_type: string; sha256: string; size: number; error?: string }

export function checkName(name: string, size: number) {
  if (!ACCEPT.split(',').some(x => name.toLowerCase().endsWith(x))) throw new RejectedFile('Use a PDF, DOCX, TXT, EML, PNG or JPG file.')
  if (!size) throw new RejectedFile('The file is empty.')
  if (size > MAX) throw new RejectedFile('The file is larger than 10 MB.')
}

export function checkContent(name: string, data: Uint8Array): string {
  checkName(name, data.length)
  const ext = name.toLowerCase().split('.').pop()!.replace('jpeg', 'jpg')
  if (MAGIC[ext]?.some((b, i) => data[i] !== b)) throw new RejectedFile(`The content is not a real ${ext.toUpperCase()} file.`)
  if ((ext === 'txt' || ext === 'eml') && data.subarray(0, 4096).includes(0)) throw new RejectedFile('The file is not plain text.')
  return ext
}

export function readDocx(data: Uint8Array): Read {
  let size = 0, count = 0
  const names: string[] = []
  const want = (f: UnzipFileInfo) => {
    size += f.originalSize; count++
    if (size > MAX_UNZIPPED || count > 5000) throw new RejectedFile('The DOCX file expands to an unsafe size.')
    names.push(f.name)
    return /^word\/(?:document|header\d*|footer\d*)\.xml$|settings\.xml\.rels$|^docProps\/core\.xml$/.test(f.name)
  }
  let parts: Record<string, Uint8Array>
  try { parts = unzipSync(data, { filter: want }) } catch (e) { throw e instanceof RejectedFile ? e : new RejectedFile('The DOCX file is damaged.') }
  if (!parts['word/document.xml']) throw new RejectedFile('The content is not a real DOCX file.')
  const xml = (n: string) => { const s = strFromU8(parts[n]); if (s.includes('<!DOCTYPE')) throw new RejectedFile('The DOCX file is damaged.'); return new DOMParser().parseFromString(s, 'application/xml') }
  const text = Object.keys(parts).filter(n => n.startsWith('word/') && n.endsWith('.xml')).sort((a, b) => Number(b.includes('header')) - Number(a.includes('header')))
    .flatMap(n => [...xml(n).getElementsByTagName('w:p')].map(p => [...p.getElementsByTagName('*')].map(e => (e.nodeName === 'w:t' ? e.textContent : e.nodeName === 'w:tab' ? '\t' : e.nodeName === 'w:br' ? '\n' : '')).join(''))).join('\n')
  const flags = names.some(n => n.includes('vbaProject')) ? ['macro'] : []
  if (Object.entries(parts).some(([n, b]) => n.endsWith('.rels') && /attachedTemplate/.test(strFromU8(b)) && /TargetMode="External"/.test(strFromU8(b)))) flags.push('external_template')
  const core = parts['docProps/core.xml'] ? xml('docProps/core.xml') : null, meta = (tag: string) => core?.getElementsByTagName(tag)[0]?.textContent ?? ''
  return { text, flags, metadata: Object.fromEntries([['author', meta('dc:creator')], ['creationdate', meta('dcterms:created')], ['moddate', meta('dcterms:modified')]].filter(x => x[1])) }
}

/** Names of risky PDF features, also inside compressed object streams. */
export function pdfFlags(data: Uint8Array): string[] {
  const raw = new TextDecoder('latin1').decode(data), hidden: string[] = []
  let budget = MAX_UNZIPPED
  for (const m of raw.matchAll(/\/ObjStm\b[^]{0,400}?stream\r?\n/g)) {
    const from = m.index + m[0].length, to = raw.indexOf('endstream', from)
    if (to < 0 || budget <= 0) break
    try { const out = unzlibSync(data.subarray(from, to), { out: new Uint8Array(Math.min(budget, (to - from) * 40 + 1024)) }); budget -= out.length; hidden.push(new TextDecoder('latin1').decode(out)) } catch { /* encrypted or damaged */ }
  }
  const all = [raw, ...hidden], has = (rx: RegExp) => all.some(s => rx.test(s))
  return ([['javascript', /\/JavaScript\b|\/JS\s*[(<\d]/], ['launch', /\/Launch\b/], ['embedded', /\/EmbeddedFiles?\b/], ['autoaction', /\/OpenAction\b|\/AA\s*<</]] as [string, RegExp][]).filter(([, rx]) => has(rx)).map(f => f[0])
}

/** Draws at a size that suits text recognition. Dark screenshots are inverted, since it expects dark text on white. */
function prepare(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const k = Math.min(2, 2400 / Math.max(w, h)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height)
  const px = g.getImageData(0, 0, c.width, c.height)
  let sum = 0, n = 0
  for (let i = 0; i < px.data.length; i += 400) { sum += px.data[i] + px.data[i + 1] + px.data[i + 2]; n += 3 }
  if (sum / n < 100) { for (let i = 0; i < px.data.length; i++) if (i % 4 !== 3) px.data[i] = 255 - px.data[i]; g.putImageData(px, 0, 0) }
  return c
}

async function ocr(images: HTMLCanvasElement[], signal: AbortSignal): Promise<string> {
  const { createWorker, OEM } = await import('tesseract.js')
  const w = await createWorker('eng', OEM.LSTM_ONLY, { workerPath: `${READER}/worker.min.js`, corePath: READER, langPath: READER, workerBlobURL: false, errorHandler: () => {} })
  signal.addEventListener('abort', () => void w.terminate())
  try {
    const out: string[] = []
    for (const im of images) out.push((await w.recognize(im)).data.text)
    return out.join('\n\n')
  } finally { await w.terminate() }
}

async function readImage(file: Blob, signal: AbortSignal): Promise<Read> {
  const im = await createImageBitmap(file)
  return { text: await ocr([prepare(im, im.width, im.height)], signal), ocr_used: true }
}

async function readPdf(data: Uint8Array, signal: AbortSignal): Promise<Read> {
  const flags = pdfFlags(data)
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data, wasmUrl: `${READER}/pdf/`, enableXfa: false, verbosity: 0 })
  signal.addEventListener('abort', () => void task.destroy())
  try {
    const doc = await task.promise, text: string[] = [], blank: number[] = []
    if ((await doc.getJSActions())?.size && !flags.includes('javascript')) flags.push('javascript')
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const t = (await (await doc.getPage(n)).getTextContent()).items.map(i => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('')
      text.push(t)
      if (t.trim().length < 20 && blank.length < MAX_OCR_PAGES) blank.push(n)
    }
    let joined = text.join('\n'), used = false
    if (joined.trim().length < 80 && blank.length) {
      const shots: HTMLCanvasElement[] = []
      for (const n of blank) {
        const page = await doc.getPage(n), one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(4, 2400 / Math.max(one.width, one.height)) }), canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
        await page.render({ canvas, viewport }).promise
        shots.push(prepare(canvas, canvas.width, canvas.height))
      }
      joined += `\n${await ocr(shots, signal)}`; used = true
    }
    const { info } = await doc.getMetadata() as { info: Record<string, unknown> }
    const metadata = Object.fromEntries(['Producer', 'Creator', 'Author', 'Title', 'CreationDate', 'ModDate'].filter(k => typeof info[k] === 'string' && info[k]).map(k => [k.toLowerCase(), String(info[k]).slice(0, 200)]))
    return { text: joined, pages: doc.numPages, metadata, flags, ocr_used: used }
  } finally { await task.destroy() }
}

/** Fields for POST /investigations. Throws RejectedFile with a message for the user. */
export async function readFile(file: File): Promise<{ eml: string } | { document: ReadFile }> {
  checkName(file.name, file.size)
  const data = new Uint8Array(await file.arrayBuffer()), ext = checkContent(file.name, data)
  if (ext === 'eml') return { eml: new TextDecoder().decode(data).slice(0, 400_000) }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const base = { filename: file.name.slice(-200), file_type: ext, sha256: [...hash].map(b => b.toString(16).padStart(2, '0')).join(''), size: data.length }
  const stop = new AbortController()
  let timer = 0
  const late = new Promise<never>((_, no) => { timer = window.setTimeout(() => { stop.abort(); no(new Error('late')) }, TIMEOUT) })
  try {
    const got = await Promise.race([late, ext === 'txt' ? { text: new TextDecoder().decode(data) } : ext === 'docx' ? readDocx(data) : ext === 'pdf' ? readPdf(data, stop.signal) : readImage(file, stop.signal)])
    return { document: { ...base, ...got, text: got.text.slice(0, MAX_TEXT) } }
  } catch (e) {
    if (e instanceof RejectedFile) throw e
    console.warn('file not read:', e)
    return { document: { ...base, text: '', error: stop.signal.aborted ? 'The file took too long to read.' : 'The file could not be read. It may be damaged or password-protected.' } }
  } finally { clearTimeout(timer) }
}
