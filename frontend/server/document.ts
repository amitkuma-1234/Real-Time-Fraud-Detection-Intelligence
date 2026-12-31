/** Judges what the browser read from a file. */
import { finding, source, type Doc, type Finding, type Part, type Severity } from './types.ts'

const FLAGS: Record<string, [string, Severity, string]> = {
  javascript: ['PDF contains JavaScript', 'critical', 'An offer letter has no need for scripts. The script was not run.'], launch: ['PDF tries to start a program', 'critical', 'The action was not run.'],
  embedded: ['PDF has files hidden inside it', 'medium', 'They were not opened.'], autoaction: ['PDF runs an action when opened', 'low', 'Often only a page-view setting.'],
  macro: ['Document contains macros', 'high', 'Macros can run code. They were not run.'], external_template: ['Document loads a remote template', 'high', 'Opening it in Word would contact another server.'],
}
const NEEDED: [string, RegExp][] = [['a job title', /\b(?:position|designation|role|title|as an? )\b/i], ['pay', /\b(?:salary|ctc|compensation|stipend|remuneration|wage|per annum|lpa)\b/i], ['a start date', /\b(?:joining|start(?:ing)?|commence\w*)\b/i], ['a company address or contact', /\b(?:address|road|street|floor|nagar|sector|phone|tel|www|@)/i]]

/** Keeps only the expected fields, at bounded sizes. */
export function readDoc(raw: unknown): Doc {
  const d = raw as Record<string, unknown>, str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')
  const meta = Object.entries((typeof d.metadata === 'object' && d.metadata) || {}).slice(0, 8).map(([k, v]) => [k.slice(0, 40).toLowerCase(), str(v, 200)])
  return { filename: str(d.filename, 200) || 'file', file_type: str(d.file_type, 8), sha256: str(d.sha256, 64), size: Number(d.size) || 0, text: str(d.text, 120_000), pages: Number(d.pages) || null,
    metadata: Object.fromEntries(meta), flags: Array.isArray(d.flags) ? d.flags.filter(f => typeof f === 'string' && Object.hasOwn(FLAGS, f)) : [], ocr_used: d.ocr_used === true, error: str(d.error, 200) || null }
}

export function documentFindings(doc: Doc): Finding[] {
  const out: Finding[] = [], src = source(`File: ${doc.filename}`), add = (f: Part) => out.push(finding('document', 'document', { source: src, ...f }))
  if (doc.error) { add({ kind: 'unknown', polarity: 'neutral', root: 'doc_error', title: 'The document could not be read', detail: doc.error }); return out }
  for (const f of doc.flags) add({ kind: 'confirmed_fact', severity: FLAGS[f][1], confidence: 0.85, root: `doc:${f}`, title: FLAGS[f][0], detail: FLAGS[f][2] })
  if (doc.ocr_used) add({ kind: 'unknown', polarity: 'neutral', root: 'ocr', title: 'Text was read from an image', detail: 'Text recognition makes mistakes. Compare the quotes with your copy.' })
  if (!doc.text.trim()) { add({ kind: 'unknown', polarity: 'neutral', root: 'no_text', title: 'No readable text was found', detail: 'The content could not be analysed.' }); return out }
  const tool = [doc.metadata.producer, doc.metadata.creator].filter(Boolean).join(' ').trim(), editor = /canva|photoshop|ilovepdf|sejda|smallpdf|pdfescape|gimp|illustrator/i.exec(tool)
  if (tool) add({ kind: 'confirmed_fact', polarity: editor ? 'risk' : 'neutral', severity: editor ? 'low' : 'info', confidence: 0.45, root: 'doc_tool', excerpt: tool.slice(0, 240), title: editor ? `Made with ${editor[0]}` : 'Creation software recorded',
    detail: editor ? 'Large employers usually generate letters from an HR system. Small ones may well use design tools.' : 'Metadata can be edited and proves nothing alone.' })
  if (/offer|appointment|employment|internship|joining/i.test(doc.text)) {
    if (/\[(?:candidate|company|name|date|position|your)[^\]]{0,30}\]|<<\w+>>|\{\{\w+\}\}|\bX{4,}\b|lorem ipsum/i.test(doc.text)) add({ severity: 'medium', confidence: 0.75, root: 'template', title: 'Unfilled template text', detail: 'Placeholders were left in, which suggests a copied template.' })
    const lacking = NEEDED.filter(([, rx]) => !rx.test(doc.text)).map(n => n[0])
    if (lacking.length >= 2) add({ severity: 'medium', confidence: 0.55, root: 'doc_incomplete', title: 'Basic offer details are missing', detail: `Not found: ${lacking.join(', ')}.` })
  }
  add({ kind: 'unknown', polarity: 'neutral', root: 'signature', title: 'Signature, stamp and logo were not verified', detail: 'Their appearance cannot show that they are genuine. Confirm the letter with the company through contact details you find yourself.' })
  return out
}
