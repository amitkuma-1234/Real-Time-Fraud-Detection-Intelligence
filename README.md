# Vouchline

Paste a recruiter's email, a job advert, a chat, a link or an offer letter. Vouchline marks what does not add up, shows the evidence for each point, and says what it could not find out.

It is a working first version. [PROJECT_STATUS.md](PROJECT_STATUS.md) lists exactly what is built, tested and missing.

## Run it on Windows

You need Python 3.11, [uv](https://docs.astral.sh/uv/) and Node 22.

```powershell
cd backend
uv venv .venv --python 3.11
uv pip install --python .venv\Scripts\python.exe -r requirements-dev.txt
cd ..\frontend
npm ci
cd ..
.\start.ps1
```

Open http://localhost:8000 and create an account. If PowerShell blocks the script, run `Set-ExecutionPolicy -Scope Process Bypass` in the same window first.

`start.ps1` builds the frontend only when `frontend/dist` is missing. After changing frontend code, run `npm run build` in `frontend`.

### Make yourself an administrator

Register first, then:

```powershell
cd backend
.venv\Scripts\python.exe -m app.cli set-role you@example.com admin
```

### Develop

Run the API with `python -m uvicorn app.main:app --reload` in `backend`, and `npm run dev` in `frontend`. Open http://localhost:5173.

## Test it

| What | Where | Command |
|---|---|---|
| Backend, including live DNS lookups | `backend` | `.venv\Scripts\python.exe -m pytest -n 4` |
| Backend without internet | `backend` | `.venv\Scripts\python.exe -m pytest -n 4 -m "not live"` |
| Frontend units | `frontend` | `npm test` |
| Types | `frontend` | `npm run typecheck` |
| Browser journeys (needs Chrome and a fresh `npm run build`) | `frontend` | `npm run e2e` |

## Optional services

The app works without any keys. Copy [.env.example](.env.example) to `backend/.env` to add them.

| Service | Adds | Setting |
|---|---|---|
| Google Safe Browsing | Known phishing sites | `VOUCHLINE_SAFE_BROWSING_KEY` |
| URLhaus | Known malware links | `VOUCHLINE_URLHAUS_KEY` |
| Groq | Summary, follow-up chat in English, Hindi and Hinglish, and an AI review, only for users who opt in | `VOUCHLINE_LLM_PROVIDER=groq` and `VOUCHLINE_GROQ_API_KEY` |
| Claude, instead of Groq | The same | `VOUCHLINE_LLM_PROVIDER=anthropic`, then `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart` |
| SMTP | Password reset emails | `VOUCHLINE_SMTP_*` |

## More

[Architecture](docs/ARCHITECTURE.md) · [API](docs/API_DOCUMENTATION.md) · [Security](docs/SECURITY.md) · [Privacy](docs/PRIVACY.md) · [Model card](docs/MODEL_CARD.md) · [Dataset](docs/DATASET_DOCUMENTATION.md) · [Deployment](docs/DEPLOYMENT.md) · [Contributing](docs/CONTRIBUTING.md) · [Tasks](TASKS.md)
