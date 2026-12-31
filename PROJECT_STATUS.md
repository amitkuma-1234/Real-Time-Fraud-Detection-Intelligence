# Project status

Updated 31 December 2026. Version 0.1.0: a working first version, live on Cloudflare. It has had no independent security review and its accuracy on real messages is unmeasured, so treat it as a **public test**.

## By phase

| Phase | State |
|---|---|
| 1 Architecture and brand | Done. A web search found no company using the name Vouchline. Trademarks and domains were not checked. |
| 2 Frontend | Done: landing, accounts, dashboard, check, reports, community, settings, admin, help |
| 3 Backend and database | Done, rewritten in TypeScript for Cloudflare: accounts, migrations, user isolation, encryption |
| 4 Core detection | Done: jobs, emails, recruiters, links, scoring |
| 5 Machine learning | Four models compared, one in use. No transformers or embeddings. |
| 6 Specialists | Done: 7 in parallel, opt-in AI review, failure handling. LangGraph only in the Python version. |
| AI assistant | Done: summary and follow-up chat in English, Hindi and Hinglish, through Groq, opt-in |
| 7 Documents | Done: PDF, DOCX, TXT, EML, images with text recognition, all read in the browser |
| 8 Company intelligence | Partial: domain comparison, DNS, RDAP and two cited sources. No registries, web search or vector retrieval. |
| 9 Reports and community | Done, without evidence attachments |
| 10 Admin and extension | Admin done. **Browser extension not started.** |
| 11 Security, tests, deployment | Live on Cloudflare, automated tests. No independent review. |

## Tested on 31 December 2026

| Suite | Result |
|---|---|
| Checks, API and web app (TypeScript) | 211 passed |
| Browser journeys in Chrome, desktop and phone, including PDF, Word, a dark screenshot and a scan | 11 passed |
| Live site: account, lookups, summary, chat in three languages, PDF, screenshot, account deletion | Passed |
| TypeScript against Python on 600 real adverts and 25 examples | Same score, level and details in every case. 14 differed in the order of equally weighted model terms. |
| Python version, without live lookups | 198 passed |
| Content rules on 3,000 genuine adverts | 0.1% with a serious false alarm |
| Text model on held-out adverts | Precision 85.7%, recall 34.7% |

## Not tested

- **Accuracy on real recruiter emails and chats.** No labelled set exists. The tests use 19 written examples.
- Google Safe Browsing and URLhaus with real keys. Only simulated replies were used.
- The AI assistant beyond a handful of real Groq conversations, read by hand. Answer quality is not measured.
- Text recognition beyond clean sample images.
- Load, and long-running operation.

## Limits to know about

- No email service: the operator hands out password reset links.
- Text in photos is read in English letters only.
- Content rules cover English and a little Hindi in Latin letters.
- The brand list holds about 40 employers. Impersonation of any other company is caught only if the user enters its real website.
- LinkedIn profiles are never opened.
