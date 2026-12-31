# Security

## In place

| Risk | Control |
|---|---|
| Password theft | Argon2 hashes. Reset links are single use, last an hour and end every session. |
| Session theft | Random tokens stored only as hashes. HttpOnly, SameSite=Lax, Secure in production. |
| Cross-site requests | Required custom header, origin list, no CORS |
| Reading other users' data | Every query filters by owner. Other people's reports return 404. |
| Script injection | React escaping, no raw HTML, a strict Content-Security-Policy |
| SQL injection | Bound parameters through SQLAlchemy |
| SSRF | One DNS resolution, every address must be public, the socket connects to that exact address, redirects are rechecked, ports 80 and 443 only, limits on time and size |
| Hostile files | Type checked by content, size and unzip limits, parsing in a separate process with a time limit and no app secrets. Files are not kept. |
| Prompt injection | Submitted text is only data. The language model has no tools, its quotes must exist in the text, and its weight is capped. The chat assistant cannot change a verdict, and web addresses, emails and long numbers that are not in the report or our sources are removed from its answers. |
| Guessing and flooding | Rate limits per address and per account |
| Database theft | Submissions, titles and reports are encrypted (Fernet) |

## Known gaps

- Rate limits live in process memory. Run one worker, or move them to a shared store first.
- The parser process has a time limit but no memory or system-call sandbox. In production, limit container memory.
- Email addresses, community reports and audit entries are not encrypted by the app. Use disk encryption.
- Registration reveals whether an email already has an account. Email addresses are not verified.
- There is no second sign-in factor and no key rotation.
- Nobody independent has reviewed or attacked this system. Arrange that before a public launch.

Report a vulnerability privately to the operator of your installation.
