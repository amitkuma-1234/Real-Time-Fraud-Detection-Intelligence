// Cloudflare serves only the web pages. The Python API is not connected here yet, so say so clearly.
export default {
  fetch() {
    return Response.json({ detail: 'The checking service is not online yet, so accounts and checks do not work here.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  },
}
