# Dataset

**EMSCAD**, the Employment Scam Aegean Dataset: 17,880 job adverts, 866 labelled fraudulent, collected by the University of the Aegean from real postings of 2012–2014.

| | |
|---|---|
| Copy used | `victor/real-or-fake-fake-jobposting-prediction` on Hugging Face, revision `a751f551` |
| Licence | The mirror is tagged CC0-1.0. We could not confirm terms on the original site. Check before redistributing. |
| SHA-256 | `59253295129d8b6a27607f9904f7d4ddf4dbb0ee35e079c7eb51b58b5e62bf60` |
| In Git | No. The CSV is ignored; the trained model is included. |

Download it to `backend/ml/data/`:

```
curl -L -o backend/ml/data/fake_job_postings.csv https://huggingface.co/datasets/victor/real-or-fake-fake-jobposting-prediction/resolve/main/fake_job_postings.csv
```

Only the title, company profile, description, requirements and benefits are used. Redacted URL, email and phone tokens are removed. The logo and questionnaire columns are ignored because a pasted advert does not have them.

The 30-odd messages in `backend/tests` were written for testing. They are not real correspondence and were not used for training. There is no labelled set of real recruiter emails yet, so accuracy on email is **unmeasured**.
