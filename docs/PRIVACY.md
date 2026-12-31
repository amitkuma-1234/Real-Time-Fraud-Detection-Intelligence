# Privacy

This describes what the software does. An operator still needs a privacy notice that fits their law and contact details.

| Data | Kept | Seen by |
|---|---|---|
| Submitted text, titles, reports | Encrypted, until you delete them or the operator's retention period ends | You. The operator holds the encryption key. |
| Uploaded files | Not kept. The extracted text and a fingerprint stay in the report. | |
| Email address, name | Until you delete the account | You, administrators |
| Community report target | After a moderator publishes it | Signed-in members |
| Community report description | Until removed. It stays without your name if you delete the account. | You, moderators |
| Audit log | Actions and times, no submitted content | Administrators |

## What leaves the server

| When | What | To |
|---|---|---|
| Online lookups are on | Domain names | The system DNS resolver, or Cloudflare and Google DNS if that fails, and RDAP registration services |
| Online lookups are on | A normal page request | The linked site, from the server's address |
| Operator set a key | Links, without the query part | Google Safe Browsing, URLhaus |
| You consented and ticked the box | The submitted text | Anthropic |

You can export everything, delete one report, delete all reports or delete the account in the app.
