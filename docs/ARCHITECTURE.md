# Architecture

React (Vite, TypeScript, Tailwind) talks to one FastAPI service. FastAPI also serves the built frontend, so production has a single origin and needs no CORS. Data lives in PostgreSQL, or SQLite for local use. SQLAlchemy and Alembic manage it.

## An investigation

`backend/app/engine/graph.py` is a LangGraph graph with typed state.

```
intake ─┬─ scam_pattern ────────┐
        ├─ recruiter_identity ──┤
        ├─ company_intelligence ┤
        ├─ email_fraud*  ───────┼─ context_review** ─ reconcile ─ assess ─ recommend
        ├─ url_security* ───────┤
        ├─ document*  ──────────┤
        └─ job_posting* ────────┘
 * only when the submission has something for it     ** opt-in language model
```

Intake reads the submission type and pulls out senders, links, companies, amounts and names. The specialists run in parallel. Each has a 40-second limit, and a failure becomes a visible "did not finish" entry instead of losing the report.

The original brief lists 14 agents. OCR sits in `document`, phishing in `url_security`, and evidence collection in every specialist, because separate nodes would only pass data along.

## Findings

Every module returns `Finding` objects (`engine/types.py`). A finding states what kind of statement it is: confirmed fact, indicator, inference, claim or unknown. It also carries a severity, a confidence, a quote, a source with a timestamp, and a `root`, which names the underlying cause.

## Scoring

`engine/scoring.py`:

```
strength = weight(severity) × confidence
score    = 100 × (1 − Π(1 − strength))        one strength per root
weights: low 0.10, medium 0.28, high 0.55, critical 0.88
levels:  low < 25 ≤ moderate < 50 ≤ high < 75 ≤ critical
```

- Findings with the same root count once, at their strongest.
- Text model and language model findings together add at most 0.35, so they cannot pass Moderate alone.
- Reassuring facts remove at most 10 points, and none when a critical finding exists.
- A short submission with little evidence gets "Not enough evidence" and no score.

The weights are expert judgement checked against the scenarios in `tests/test_scenarios.py`. They are not fitted to data, and the score is not a probability.

## Content rules

`engine/patterns.py` needs an action and an object in one clause, then drops the match if a negated request governs it or if the employer is the one paying. "We never ask candidates to pay a fee" and "pay is $420,000" are therefore not payment demands.

## AI assistant

`engine/assistant.py` explains a finished report. It detects the question's language with word lists, hides long numbers and codes, sends the report plus the quoted submission to the provider in `engine/llm.py`, and cleans the answer. It runs after scoring, so it cannot affect a verdict. Groq falls back from `openai/gpt-oss-120b` to `openai/gpt-oss-20b` when the first is busy.

## Decisions

| Choice | Reason |
|---|---|
| Rules lead, the model supports | The model recalls about a third of fraudulent ads in a leakage-free test. See the model card. |
| Reports stored as one encrypted JSON value | Findings are always read together. It makes encryption and deletion simple. The cost is that findings cannot be queried in SQL. |
| Request handled synchronously | Checks take seconds and every step is time-limited. A job queue is worth adding once traffic or OCR load needs it. |
| No Redis or vector database | Nothing needs them yet. The two cited sources are stored with verbatim quotes in `engine/knowledge.py`. |
