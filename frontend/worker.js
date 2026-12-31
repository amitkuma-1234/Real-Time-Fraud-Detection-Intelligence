// Serves /api by passing it to the Python API, so the browser sees one site and cookies stay first-party.
// API_URL and PROXY_SECRET are set with `npx wrangler secret put`.
const down = (detail) => Response.json({ detail }, { status: 503, headers: { 'Cache-Control': 'no-store' } })

export default {
  async fetch(request, env) {
    if (!env.API_URL) return down('The checking service is not online yet, so accounts and checks do not work here.')
    const { pathname, search } = new URL(request.url)
    const headers = new Headers(request.headers)
    headers.set('X-Proxy-Secret', env.PROXY_SECRET ?? '')
    headers.set('X-Visitor-Address', request.headers.get('CF-Connecting-IP') ?? 'unknown')
    try {
      const res = await fetch(env.API_URL.replace(/\/$/, '') + pathname + search, { method: request.method, headers, body: request.body, redirect: 'manual' })
      // The host answers with its own HTML page while the API is starting or broken.
      if (res.status >= 502 && !res.headers.get('Content-Type')?.includes('json')) return down('The checking service is waking up. Try again in a minute.')
      return res
    } catch {
      return down('The checking service cannot be reached. Try again in a minute.')
    }
  },
}
