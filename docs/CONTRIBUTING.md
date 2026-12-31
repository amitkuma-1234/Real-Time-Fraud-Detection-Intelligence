# Contributing

- Run the tests in the README before proposing a change.
- A new content rule needs a harmful sentence it catches and an innocent one it must leave alone, in `backend/tests/test_engine.py` and `frontend/tests/server/engine.test.ts`. Then run `python ml/export_ts.py`.
- Give a finding the `root` of the fact it describes, so it is not counted twice.
- Say "unknown" when a check could not run. Never turn a failed lookup into a pass or a warning.
- Do not write that a person, company or address is verified or fraudulent. State what was observed.
- Add a source to `backend/app/engine/knowledge.py` only after reading the page, with an exact quote and the date you read it.
- Change tables by adding an entry to `VERSIONS` in `frontend/server/store.ts`. Never edit an old one.
