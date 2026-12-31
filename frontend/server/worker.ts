/** Cloudflare entry point. Pages come from ./dist; /api goes to one Durable Object, which holds the database. */
import { DurableObject } from 'cloudflare:workers'
import { createApi } from './api.ts'
import type { Env } from './env.ts'
import type { Row } from './store.ts'

const down = (detail: string) => Response.json({ detail }, { status: 503, headers: { 'Cache-Control': 'no-store' } })

export class Vouchline extends DurableObject<Env> {
  private api?: ReturnType<typeof createApi>
  async fetch(req: Request) {
    if (!this.env.SECRET_KEY) return down('This site is not fully set up yet.')
    this.api ??= createApi((q, ...a) => this.ctx.storage.sql.exec(q, ...a).toArray() as Row[], this.env)
    return this.api(req)
  }
}

export default {
  async fetch(req: Request, env: Env & { API: DurableObjectNamespace }) {
    // Keep the site near its users: the object is created where the hint says, and stays there.
    try { return await env.API.get(env.API.idFromName('main'), { locationHint: 'apac' }).fetch(req) } catch (e) {
      console.error(String(e))
      return down('The checking service had a problem. Please try again in a minute.')
    }
  },
}
