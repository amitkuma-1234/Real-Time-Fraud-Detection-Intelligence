import K from './data/knowledge.json' with { type: 'json' }

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical'
export interface Source { name: string; url: string | null; retrieved_at: string }
export interface Finding {
  agent: string; category: string; title: string; detail: string
  kind: 'confirmed_fact' | 'indicator' | 'inference' | 'claim' | 'unknown'
  polarity: 'risk' | 'reassuring' | 'neutral'; severity: Severity; confidence: number
  /** Findings with the same root describe one underlying fact and are scored once. */
  root: string; excerpt: string | null; source: Source; reference: string | null
}
export interface Context { company: string; company_website: string; recruiter_name: string; recruiter_email: string; linkedin_url: string }
/** What the browser read from a file. The file itself never reaches the server. */
export interface Doc { filename: string; file_type: string; sha256: string; size: number; text: string; pages: number | null; metadata: Record<string, string>; flags: string[]; ocr_used: boolean; error: string | null }

export const now = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00')
export const source = (name: string, url: string | null = null): Source => ({ name, url, retrieved_at: now() })
export type Part = Partial<Finding> & { title: string; detail: string }
export const finding = (agent: string, category: string, f: Part): Finding => ({
  agent, category, kind: 'indicator', polarity: 'risk', severity: 'info', confidence: 0.8, root: '', excerpt: null, source: source('Submitted content'), reference: null, ...f,
})

export const REFERENCES = K.references as Record<string, { title: string; publisher: string; published: string; url: string; quote: string }>
export const BRANDS = Object.entries(K.brands) as [string, string[]][]
export const FREE_MAIL = new Set(K.freeMail), DISPOSABLE = new Set(K.disposable), SHORTENERS = new Set(K.shorteners), OPEN_HOSTS = new Set(K.openHosts)
export const JOB_PLATFORMS = new Set(K.jobPlatforms), RISKY_TLDS = new Set(K.riskyTlds), LEGAL = new Set(K.legal), NOT_ORG = new Set(K.notOrg)
export const FORM_HOSTS = K.formHosts, RECRUIT_WORDS = K.recruitWords
export const uniq = <T>(xs: T[]) => [...new Set(xs)]
export const words = (s: string) => s.split(/\s+/).filter(Boolean)
export const titleCase = (s: string) => s.replace(/[a-z]+/gi, w => w[0].toUpperCase() + w.slice(1).toLowerCase())
