"""Write the rules, reference lists and text model as JSON for the TypeScript server.

Run after changing patterns.py, knowledge.py, domains.py or retraining:  python ml/export_ts.py
"""
import json
import sys
from pathlib import Path

import joblib

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from app.engine import assistant, domains, extract, knowledge, llm, patterns  # noqa: E402

OUT = ROOT.parents[1] / "frontend" / "server" / "data"


def js(p: str) -> str:
    """JavaScript has no atomic groups. This one is a number, so 'no digit follows' means the same."""
    p = p.replace(r"(?>\d[\d,]*)", r"\d[\d,]*(?![\d,])")
    assert "(?>" not in p and "(?P" not in p, p
    return p


def write(name: str, data) -> None:
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
    print(name, (OUT / name).stat().st_size)


write("rules.json", {
    "rules": [{"key": r.key, "title": r.title, "detail": r.detail, "severity": r.severity, "confidence": r.confidence, "patterns": [js(p) for p in r.patterns],
               "negatable": r.negatable, "reference": r.reference, "root": r.root or r.key} for r in patterns.RULES],
    "clauseEnd": js(patterns._CLAUSE_END.pattern), "negation": js(patterns._NEG.pattern), "employerPays": js(patterns._EMPLOYER_PAYS.pattern), "stages": patterns.STAGES})
write("knowledge.json", {
    "references": knowledge.REFERENCES, "brands": knowledge.BRANDS, "openHosts": sorted(knowledge.OPEN_HOSTS), "freeMail": sorted(knowledge.FREE_MAIL),
    "disposable": sorted(knowledge.DISPOSABLE), "shorteners": sorted(knowledge.SHORTENERS), "formHosts": knowledge.FORM_HOSTS, "jobPlatforms": sorted(knowledge.JOB_PLATFORMS),
    "riskyTlds": sorted(knowledge.RISKY_TLDS), "recruitWords": knowledge.RECRUIT_WORDS, "legal": sorted(domains.LEGAL), "notOrg": sorted(extract.NOT_ORG)})

write("prompts.json", {"assistant": assistant.SYSTEM, "summary": assistant.SUMMARY, "review": llm.SYSTEM, "languages": assistant.LANGUAGES, "declined": assistant.DECLINED,
                       "hinglish": sorted(assistant._HINGLISH), "ambiguous": sorted(assistant._AMBIGUOUS)})

b = joblib.load(ROOT / "artifacts" / "job_text.joblib")
vec, cal = b["vectorizer"], b["model"].calibrated_classifiers_[0]
lr, sig = cal.estimator, cal.calibrators[0]
lr = getattr(lr, "estimator", lr)
write("model.json", {
    "version": b["version"], "threshold": b["threshold"], "intercept": float(lr.intercept_[0]), "a": float(sig.a_), "b": float(sig.b_), "stop": sorted(vec.get_stop_words()),
    "terms": vec.get_feature_names_out().tolist(),
    "idf": [round(float(x), 4) for x in vec.idf_], "coef": [round(float(x), 4) for x in lr.coef_[0]], "metrics": json.loads((ROOT / "artifacts" / "metrics.json").read_text())})
