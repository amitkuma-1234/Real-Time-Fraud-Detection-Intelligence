/** The few Cloudflare types we use. The full package clashes with the browser types. */
interface DurableObjectNamespace { idFromName(name: string): unknown; get(id: unknown, options?: { locationHint?: string }): { fetch(req: Request): Promise<Response> } }
declare module 'cloudflare:workers' {
  export class DurableObject<E> { constructor(ctx: unknown, env: E); protected env: E; protected ctx: { storage: { sql: { exec(query: string, ...args: unknown[]): { toArray(): unknown[] } } } } }
}
