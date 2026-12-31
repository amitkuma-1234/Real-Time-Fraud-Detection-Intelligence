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
