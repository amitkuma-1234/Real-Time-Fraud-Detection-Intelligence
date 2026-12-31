# Deployment

```
cp .env.example .env
# set POSTGRES_PASSWORD, VOUCHLINE_SECRET_KEY, VOUCHLINE_PUBLIC_URL and VOUCHLINE_ALLOWED_ORIGINS
docker compose up -d --build
docker compose exec app python -m app.cli set-role you@example.com admin
```

The app listens on `127.0.0.1:8000` and migrates the database at start.

Before opening it to the public:

1. Put a TLS reverse proxy in front. Set the public URL and the allowed origins to its https address. The session cookie needs https in production.
2. Pass real client addresses: run uvicorn with `--proxy-headers --forwarded-allow-ips=<proxy address>`. Otherwise every visitor shares one rate limit.
3. Back up the database and `VOUCHLINE_SECRET_KEY` separately. Without the key, reports cannot be read.
4. Block the app container from your internal network at the firewall, as a second layer behind the SSRF checks.
5. Set a memory limit for the app container. Text recognition uses several hundred MB.
6. Configure SMTP, or password resets cannot be delivered.
7. Keep one worker until rate limiting uses a shared store.
8. Read the known gaps in [SECURITY.md](SECURITY.md).

## Web pages on Cloudflare

Run `npx wrangler deploy` in `frontend`. It builds first and publishes `dist` as the `job-scam-tracker` worker. Do not upload the `frontend` folder by hand: browsers cannot run the source files, so the page stays white.

## Python API on Render, database on Neon (free)

Cloudflare Workers cannot run this API: it needs Python packages and a child process for reading files. The worker passes `/api` to it instead.

1. Create a free project on Neon and copy its connection string.
2. On Render choose New, Blueprint, and this repository. Render reads [render.yaml](../render.yaml) and asks for the database address, the Groq key and a proxy secret (any long random text).
3. In `frontend` run `npx wrangler secret put PROXY_SECRET` with the same text, then `npx wrangler secret put API_URL` with the Render address.

Back up `VOUCHLINE_SECRET_KEY` from the Render dashboard. Without it, stored reports cannot be read.

Limits of the free plan: it sleeps after 15 idle minutes and takes about a minute to wake. In a local test with the same 512 MB and 0.1 CPU, a text check took 3 to 8 seconds and a screenshot about a minute. Large scans can hit the 90 second limit.
