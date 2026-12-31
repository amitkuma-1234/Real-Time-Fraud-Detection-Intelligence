# Security

This describes the live TypeScript version.

## In place

| Risk | Control |
|---|---|
| Password theft | scrypt hashes with a random salt. Reset links are single use, last an hour and end every session. |
| Session theft | Random tokens stored only as hashes. HttpOnly, SameSite=Lax, Secure in production. |
| Cross-site requests | Required custom header, same origin only, no CORS |
| Reading other users' data | Every query filters by owner. Other people's reports return 404. |
| Script injection | React escaping, no raw HTML, a strict Content-Security-Policy, all code served from this site |
| SQL injection | Bound parameters |
| SSRF | Pages are fetched from Cloudflare's network, which cannot reach private addresses. We also refuse names that resolve to a non-public address, recheck redirects, allow ports 80 and 443 only, and limit time and size. |
| Hostile files | Read on the user's own device, never on the server. Type checked by content, size and unzip limits, time limit. The server bounds every field it receives. |
| Prompt injection | Submitted text is only data. The language model has no tools, its quotes must exist in the text, and its weight is capped. The chat assistant cannot change a verdict, and web addresses, emails and long numbers that are not in the report or our sources are removed from its answers. |
| Guessing and flooding | Rate limits per address and per account |
| Database theft | Submissions, titles and reports are encrypted (AES-256-GCM) |

## Known gaps

- Email addresses, community reports and audit entries are not encrypted by the app, only by Cloudflare's own storage encryption.
- Registration reveals whether an email already has an account. Email addresses are not verified, and password resets go through the operator by hand.
- Whoever holds `ADMIN_KEY` can take over any account. Keep it off shared computers.
- There is no second sign-in factor and no key rotation.
- Nobody independent has reviewed or attacked this system. Arrange that before a public launch.

Report a vulnerability privately to the operator of your installation.
