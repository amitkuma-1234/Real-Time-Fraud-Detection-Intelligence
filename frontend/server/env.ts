/** Settings. Secrets are set with `npx wrangler secret put NAME`, or in server/.env.local on your own machine. */
export interface Env {
  /** Encrypts stored reports. Losing it makes them unreadable. */
  SECRET_KEY: string
  GROQ_API_KEY?: string; GROQ_BASE_URL?: string; LLM_MODEL?: string
  SAFE_BROWSING_KEY?: string; URLHAUS_KEY?: string
  /** Lets scripts/admin.mjs change roles and create password reset links. */
  ADMIN_KEY?: string
  /** 'off' turns every online lookup off, for tests. */
  LIVE_CHECKS?: string
}
