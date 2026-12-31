# Deployment

The site runs on Cloudflare's free plan as the worker `job-scam-tracker`. Pages are static files. `/api` goes to one Durable Object, which holds the SQLite database. Nothing runs on your own computer.

## Publish a change

```
cd frontend
npx wrangler deploy
node scripts/live-check.mjs
```

`deploy` builds first. Do not upload the `frontend` folder by hand: browsers cannot run the source files, so the page stays white.

## First setup

1. `npx wrangler login`
2. `npx wrangler deploy`
3. Set the secrets with `npx wrangler secret put NAME`: `SECRET_KEY` and `ADMIN_KEY` (long random texts), and `GROQ_API_KEY` for the AI assistant.
4. Save `SECRET_KEY` and `ADMIN_KEY` in `frontend/server/.env.production`, which Git ignores, and keep a second copy somewhere safe. **Without `SECRET_KEY`, stored reports cannot be read. Never change it.**

## Administrators and forgotten passwords

Register on the site first. Then, in `frontend`:

```
node scripts/admin.mjs set-role you@example.com admin
node scripts/admin.mjs reset-link someone@example.com
```

There is no email service, so send the reset link yourself, after making sure the person owns the account. It works once, for an hour.

## Data

- Never rename the `Vouchline` class or add a delete migration in `wrangler.jsonc`. That destroys the database.
- Add a new entry to `VERSIONS` in `server/store.ts` for every table change.
- Cloudflare keeps 30 days of history for this kind of database. There is no other backup.

## Free plan

Cloudflare sets daily limits on requests and database use. When they run out, the site shows an error until the next day. Current numbers: https://developers.cloudflare.com/durable-objects/platform/pricing/. Groq's free plan has its own limits. When they run out, only the AI assistant stops.

One Durable Object answers one request at a time while it computes, so a very busy site needs the data split across several.

## The Python version

`docker compose up -d --build` still runs the first version with PostgreSQL. Settings are in [.env.example](../.env.example). The live site does not use it.
