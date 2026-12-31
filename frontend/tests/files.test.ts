import { strToU8, zipSync, zlibSync } from 'fflate'
import { expect, test } from 'vitest'
import { checkContent, pdfFlags, readDocx } from '../src/files'

const b = (s: string) => new TextEncoder().encode(s), W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const doc = strToU8(`<w:document ${W}><w:body><w:p><w:r><w:t>Pay the </w:t></w:r><w:r><w:t>fee</w:t></w:r></w:p><w:p><w:r><w:t>now</w:t></w:r></w:p></w:body></w:document>`)

test.each([['a.exe', b('MZ'), 'Use a PDF'], ['a.pdf', b('MZ not a pdf'), 'not a real PDF'], ['a.png', b('%PDF-1.4'), 'not a real PNG'], ['a.txt', new Uint8Array([0, 1]), 'not plain text'], ['a.pdf', b(''), 'empty'], ['a.txt', new Uint8Array(10 * 1048576 + 1), 'larger than 10 MB']] as [string, Uint8Array, string][])('rejects %s: %#', (n, d, msg) => expect(() => checkContent(n, d)).toThrow(msg))
test('reads Word text and risky parts', () => {
  const r = readDocx(zipSync({ 'word/document.xml': doc, 'word/vbaProject.bin': b('x'), 'word/_rels/settings.xml.rels': strToU8('<Relationships><Relationship Type="x/attachedTemplate" TargetMode="External" Target="http://e"/></Relationships>') }))
  expect(r.text).toBe('Pay the fee\nnow'); expect(r.flags).toEqual(['macro', 'external_template'])
})
test('refuses damaged, fake and exploding Word files', () => {
  expect(() => readDocx(b('PK\x03\x04junk'))).toThrow('damaged')
  expect(() => readDocx(zipSync({ 'a.txt': b('x') }))).toThrow('not a real DOCX')
  expect(() => readDocx(zipSync({ 'word/document.xml': new Uint8Array(61 * 1048576) }, { level: 1 }))).toThrow('unsafe size')
  expect(() => readDocx(zipSync({ 'word/document.xml': strToU8('<!DOCTYPE x [<!ENTITY a "b">]><x/>') }))).toThrow('damaged')
})
test('finds PDF scripts, also in compressed streams', () => {
  expect(pdfFlags(b('%PDF-1.4 /OpenAction << /S /JavaScript /JS (x) >>'))).toEqual(['javascript', 'autoaction'])
  const z = zlibSync(b('<< /S /JavaScript /JS (app.alert(1)) >>')), head = b('%PDF-1.5\n1 0 obj << /Type /ObjStm /N 1 >>\nstream\n'), all = new Uint8Array([...head, ...z, ...b('\nendstream')])
  expect(pdfFlags(all)).toEqual(['javascript']); expect(pdfFlags(b('%PDF-1.4 plain'))).toEqual([])
})
