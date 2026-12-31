# Privacy

This describes what the software does. An operator still needs a privacy notice that fits their law and contact details.

| Data | Kept | Seen by |
|---|---|---|
| Submitted text, titles, reports | Encrypted, until you delete them | You. The operator holds the encryption key. |
| Uploaded files | Read on your device and never sent. Their text, name, creation details and a fingerprint stay in the report. | |
| Email address, name | Until you delete the account | You, administrators |
| Community report target | After a moderator publishes it | Signed-in members |
| Community report description | Until removed. It stays without your name if you delete the account. | You, moderators |
| Audit log | Actions and times, no submitted content | Administrators |

Accounts and reports are stored with Cloudflare. It keeps a 30-day history, so deleted data disappears from there later.

## What leaves the server

| When | What | To |
|---|---|---|
| Online lookups are on | Domain names | Cloudflare DNS, or Google DNS if that fails, and the registry of that ending |
| Online lookups are on | A normal page request | The linked site, from Cloudflare's network |
| Operator set a key | Links, without the query part | Google Safe Browsing, URLhaus |
| You turned the AI assistant on and ask for a summary or a chat answer | The report, up to 5,000 characters of the submission, your question and recent chat. Long numbers, PANs and stated codes that we recognise are hidden. Names and email addresses are not. | Groq |
| You turned the AI assistant on and tick "Add an AI review" | The submitted text, without hiding anything | The same company |

Summaries and chats are stored encrypted, and deleted with their report.

You can export everything, delete one report, delete all reports or delete the account in the app.
