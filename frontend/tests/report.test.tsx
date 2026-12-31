import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import ReportPage from '../src/pages/Report'

vi.mock('../src/App', () => ({ useAuth: () => ({ user: null }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const show = (status: number, body: unknown) => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }))
  render(<MemoryRouter initialEntries={['/reports/x']}><Routes><Route path="/reports/:id" element={<ReportPage />} /></Routes></MemoryRouter>)
}
const finding = { id: 'F1', agent: 'scam_pattern', category: 'content', title: 'Asks for money', detail: 'd', kind: 'indicator', polarity: 'risk', severity: 'critical', confidence: 0.9, root: 'payment', excerpt: '<img src=x onerror=alert(1)>', source: { name: 'Submitted content', url: null, retrieved_at: '2026-01-01T00:00:00Z' } }
const report = {
  kind: 'email', text: 'Hi <img src=x onerror=alert(1)> bye', findings: [finding], actions: ['Do not pay.'], questions: [], limitations: [], live_checks: false, references: [], document: null, email: null, generated_at: '2026-01-01T00:00:00Z',
  assessment: { level: 'critical', score: 81, confidence: 'medium', summary: 'Strong signs.', contributions: [{ root: 'payment', title: 'Asks for money', strength: 0.81 }] },
  entities: { sender: '', emails: [], urls: [], phones: [], money: [], companies: [], recruiter: null }, trace: [{ agent: 'url_security', status: 'timeout', ms: 1, note: 'This part of the check did not finish' }],
}

test('shows hostile text as text and names unfinished checks', async () => {
  show(200, { id: 'x'.repeat(32), title: 'T', kind: 'email', level: 'critical', score: 81, saved: false, created_at: '2026-01-01T00:00:00Z', report })
  expect(await screen.findByRole('heading', { level: 1 })).toHaveProperty('textContent', 'Critical risk')
  expect(document.querySelector('img')).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('Links')
})
test('explains a missing report', async () => {
  show(404, { detail: 'This report does not exist.' })
  expect((await screen.findByRole('alert')).textContent).toContain('does not exist')
})
