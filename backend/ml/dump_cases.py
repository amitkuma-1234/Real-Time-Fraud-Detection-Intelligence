"""Writes what the Python engine says about many texts, so the TypeScript engine can be compared with it.

Run from backend/: python ml/dump_cases.py OUT.json [number of adverts]
"""
import csv
import json
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from app.engine import extract, ml  # noqa: E402
from app.engine.graph import investigate  # noqa: E402
from app.engine.types import Context  # noqa: E402
from tests import test_engine, test_scenarios  # noqa: E402


def run(case):
    text, ctx = case
    r = investigate(text, context=Context(**ctx), live=False)
    return {"text": text, "ctx": ctx, "kind": r["kind"], "level": r["assessment"]["level"], "score": r["assessment"]["score"], "entities": r["entities"],
            "p": probability(text), "findings": [[f["root"], f["polarity"], f["severity"], f["title"], f["detail"], f["excerpt"]] for f in r["findings"]], "actions": r["actions"]}


def probability(text):
    f = next((f for f in ml.assess_job_text(text)), None)
    return f.title + " " + f.detail if f else None


def cases(n):
    out = [(t, c) for t, c, _ in [*test_scenarios.GENUINE.values(), *test_scenarios.SCAM.values()]] + [(test_engine.SPOOFED, {})]
    out += [("Mail hr@acme.co.in or visit www.acme.co.in/jobs, bit.ly/abc. Pay Rs. 2,500 or ₹3000. Call +91 98765 43210. Attached offer.pdf", {}), ("https://google.careers-apply.net/login", {}), ("http://203.0.113.5/apply", {}),
            ("https://infosys.com@evil-site.com/x", {"company": "Infosys"}), ("Join acme", {"company": "Acme", "company_website": "https://www.acme.com", "recruiter_email": "jobs@acme.io"})]
    rows = list(csv.DictReader(open(HERE / "data" / "fake_job_postings.csv", encoding="utf-8")))
    random.Random(7).shuffle(rows)
    bad, good = ([r for r in rows if r["fraudulent"] == v][: n // 2] for v in "10")
    for r in bad + good:
        out.append(("\n".join(extract.html_to_text(r[k]) for k in ("title", "company_profile", "description", "requirements", "benefits") if r.get(k)), {}))
    return out


if __name__ == "__main__":
    with ProcessPoolExecutor(6) as pool:
        got = list(pool.map(run, cases(int(sys.argv[2]) if len(sys.argv) > 2 else 600), chunksize=20))
    Path(sys.argv[1]).write_text(json.dumps(got, ensure_ascii=False), encoding="utf-8")
    print(len(got), "cases")
