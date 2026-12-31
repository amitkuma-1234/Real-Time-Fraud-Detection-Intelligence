# Project status

Updated 31 December 2026. Version 0.1.0: a working first version, **not ready for public launch**.

## By phase

| Phase | State |
|---|---|
| 1 Architecture and brand | Done. A web search found no company using the name Vouchline. Trademarks and domains were not checked. |
| 2 Frontend | Done: landing, accounts, dashboard, check, reports, community, settings, admin, help |
| 3 Backend and database | Done: accounts, migrations, user isolation, encryption |
| 4 Core detection | Done: jobs, emails, recruiters, links, scoring |
| 5 Machine learning | Four models compared, one in use. No transformers or embeddings. |
| 6 LangGraph | Done: 7 specialists, opt-in AI review, failure handling |
| AI assistant | Done: summary and follow-up chat in English, Hindi and Hinglish, through Groq, opt-in |
| 7 Documents | Done: PDF, DOCX, TXT, EML, images with text recognition |
| 8 Company intelligence | Partial: domain comparison, DNS, RDAP and two cited sources. No registries, web search or vector retrieval. |
| 9 Reports and community | Done, without evidence attachments |
| 10 Admin and extension | Admin done. **Browser extension not started.** |
| 11 Security, tests, deployment | Automated tests and Docker files. No independent review. |

## Tested on 31 December 2026

| Suite | Result |
|---|---|
| Backend, including live DNS, RDAP and page fetches | 196 passed |
| Frontend units | 5 passed |
| Browser journeys in Chrome, desktop and phone | 7 passed |
| Content rules on 3,000 genuine adverts | 0.1% with a serious false alarm |
| Text model on held-out adverts | Precision 85.7%, recall 34.7% |
| Docker with PostgreSQL 17 | Built and smoke-tested: sign-in, text recognition, live lookups, PDF, encrypted rows, matching migrations |

## Not tested

- **Accuracy on real recruiter emails and chats.** No labelled set exists. The tests use 19 written examples.
- Google Safe Browsing and URLhaus with real keys. Only simulated replies were used.
- The AI assistant beyond a handful of real Groq conversations, read by hand. Answer quality is not measured. The Anthropic option was never run against its real API.
- Sending email through a real SMTP server.
- Load, and long-running operation.

## Limits to know about

- Content rules cover English and a little Hindi in Latin letters.
- The brand list holds about 40 employers. Impersonation of any other company is caught only if the user enters its real website.
- LinkedIn profiles are never opened.
