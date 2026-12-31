import { expect, test } from 'vitest'
import type { Finding } from '../src/api'
import { markUp } from '../src/marks'

const f = (id: string, excerpt: string, polarity: Finding['polarity'] = 'risk') => ({ id, excerpt, polarity }) as Finding
const join = (t: string, fs: Finding[]) => markUp(t, fs).map(p => (p.finding ? `[${p.text}]` : p.text)).join('')

test('marks quotes across line breaks and special characters', () => {
  expect(join('Please pay\n the fee (Rs. 500) now', [f('1', 'pay the fee (Rs. 500)')])).toBe('Please [pay\n the fee (Rs. 500)] now')
})
test('never loses or repeats text when quotes overlap', () => {
  const t = 'pay a refundable deposit today'
  const p = markUp(t, [f('1', 'a refundable deposit'), f('2', 'deposit today')])
  expect(p.map(x => x.text).join('')).toBe(t)
  expect(p.filter(x => x.finding)).toHaveLength(1)
})
test('ignores missing quotes and neutral findings', () => {
  expect(markUp('hello world', [f('1', 'absent'), f('2', 'hello', 'neutral')])).toEqual([{ text: 'hello world' }])
})
