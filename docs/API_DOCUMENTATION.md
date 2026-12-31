# API

Sessions use an HttpOnly cookie. Every request other than GET must send `X-Vouchline: 1`, and any `Origin` header must be the site itself. Errors look like `{"detail": "message"}`.

| Method and path | Purpose |
|---|---|
| POST `/api/auth/register`, `/login`, `/logout`, `/reset` | Accounts |
| GET, PATCH `/api/me` | Profile and AI consent |
| POST `/api/me/password`, `/api/me/delete` | Change password, delete account |
| GET `/api/me/export` | All of your data as JSON |
| POST `/api/investigations` | Run a check (below) |
| GET `/api/investigations` | List. Filters: `level`, `kind`, `saved`, `offset`, `limit` |
| DELETE `/api/investigations` | Delete all of your reports |
| GET `/api/investigations/stats` | Counts for the dashboard |
| GET, PATCH, DELETE `/api/investigations/{id}` | One report |
| GET `/api/investigations/{id}/export` | Download as JSON |
| GET, POST `/api/community`; GET `/api/community/mine` | Published reports, submit, your own |
| POST `/api/community/{id}/dispute` | Dispute a published report |
| GET `/api/moderation`; POST `/api/moderation/reports/{id}`, `/disputes/{id}` | Moderators |
| GET `/api/admin/overview`, `/users`, `/audit`; PATCH `/api/admin/users/{id}` | Administrators |
| POST `/api/operator` | Used by `scripts/admin.mjs`. Needs `X-Admin-Key`. |
| GET `/api/health` | Health check, includes the database |

## POST /api/investigations

Multipart form. Send `text`, `document`, or a recruiter email inside `context`.

| Field | Meaning |
|---|---|
| `text` | Up to 60,000 characters, or 400,000 with `eml` |
| `eml` | `true` when `text` is a whole .eml file |
| `document` | JSON of a file the browser has read: `filename`, `file_type`, `sha256`, `size`, `text`, `pages`, `metadata`, `flags`, `ocr_used`, `error` |
| `kind` | `email`, `job_posting`, `document`, `url`, `conversation`, `recruiter`, or empty to detect it |
| `context` | JSON: `company`, `company_website`, `recruiter_name`, `recruiter_email`, `linkedin_url` |
| `live_checks` | `true` (default) allows DNS, RDAP and page fetches |
| `llm` | `true` asks for the AI review. Ignored without account consent. |

Limits: 30 checks an hour per user.

## AI assistant

Only for the report's owner. The two POST calls need `llm_consent` on the account (403 without it) and share a limit of 60 an hour. They return 503 when the provider fails, and nothing is saved.

| Call | Meaning |
|---|---|
| `GET /api/investigations/{id}/assistant` | Saved summaries and chat: `id`, `role` (`summary`, `user`, `assistant`), `language`, `content` |
| `POST /api/investigations/{id}/assistant/summary` | Body `{"language": "en" \| "hi" \| "hinglish"}`. Returns the saved summary if there is one. |
| `POST /api/investigations/{id}/assistant/chat` | Body `{"question": "..."}`, up to 2,000 characters. Answers in the language of the question. |
| `DELETE /api/investigations/{id}/assistant` | Clears the chat, keeps summaries |
