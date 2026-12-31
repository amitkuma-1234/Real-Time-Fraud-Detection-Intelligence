# Vouchline

Paste a recruiter's email, a job advert, a chat, a link or an offer letter. Vouchline marks what does not add up, shows the evidence for each point, and says what it could not find out.

It is a working first version. [PROJECT_STATUS.md](PROJECT_STATUS.md) lists exactly what is built, tested and missing.

Live: https://job-scam-tracker.amitkumawat96100.workers.dev

## How it is put together

| Folder | What |
|---|---|
| `frontend/src` | The web app (React) |
| `frontend/server` | The API and the checks (TypeScript). Runs on Cloudflare, or on Node on your computer. |
| `backend` | The first version of the API, in Python. The live site does not use it. It trains the text model and is the reference the TypeScript checks are compared with. |

## Run it on your computer

You need Node 22. In PowerShell:

```powershell
.\start.ps1
```

Open http://localhost:8000 and create an account. If PowerShell blocks the script, run `Set-ExecutionPolicy -Scope Process Bypass` in the same window first. After changing the web app, run `npm run build` in `frontend`.

Settings are in `frontend/server/.env.local`, which the script creates. To make yourself an administrator, register first, then in `frontend`:

```powershell
$env:SITE='http://localhost:8000'; $env:ADMIN_KEY='local'; node scripts/admin.mjs set-role you@example.com admin
```

To develop, keep `start.ps1` running, run `npm run dev` in `frontend` and open http://localhost:5173.

## Put it online

In `frontend` run `npx wrangler deploy`. [Deployment](docs/DEPLOYMENT.md) covers the first setup and administrators.

## Test it

Run these in `frontend`.

| What | Command |
|---|---|
| Checks, API and web app | `npm test` |
| Types | `npm run typecheck` |
| Browser journeys (needs Chrome and a fresh `npm run build`) | `npm run e2e` |
| The live site, with a throwaway account | `node scripts/live-check.mjs` |

After changing rules or the model in `backend`, run `python ml/export_ts.py` there, then compare both versions: `python ml/dump_cases.py cases.json` in `backend` and `node --experimental-strip-types scripts/compare.ts ../backend/cases.json` in `frontend`. The Python tests run with `.venv\Scripts\python.exe -m pytest -n 4` in `backend`.

## Optional services

The app works without any keys. Online, set them with `npx wrangler secret put NAME`. On your computer, add them to `.env.local`.

| Service | Adds | Name |
|---|---|---|
| Groq | Summary, follow-up chat in English, Hindi and Hinglish, and an AI review, only for users who opt in | `GROQ_API_KEY` |
| Google Safe Browsing | Known phishing sites | `SAFE_BROWSING_KEY` |
| URLhaus | Known malware links | `URLHAUS_KEY` |

## More

[Architecture](docs/ARCHITECTURE.md) · [API](docs/API_DOCUMENTATION.md) · [Security](docs/SECURITY.md) · [Privacy](docs/PRIVACY.md) · [Model card](docs/MODEL_CARD.md) · [Dataset](docs/DATASET_DOCUMENTATION.md) · [Deployment](docs/DEPLOYMENT.md) · [Contributing](docs/CONTRIBUTING.md) · [Tasks](TASKS.md)
