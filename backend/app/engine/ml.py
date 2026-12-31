"""Job-ad text model trained on EMSCAD (see ml/train.py and MODEL_CARD.md)."""
from __future__ import annotations

import json
import re
from functools import lru_cache

import joblib
import numpy as np

from ..config import ROOT
from .types import Finding, Source

ARTIFACTS = ROOT / "ml" / "artifacts"
AGENT = "job_posting"
MIN_WORDS = 60


@lru_cache
def _bundle():
    path = ARTIFACTS / "job_text.joblib"
    return joblib.load(path) if path.exists() else None


def status() -> dict:
    p = ARTIFACTS / "metrics.json"
    return json.loads(p.read_text()) if p.exists() else {"version": None, "error": "Model is not trained. Run python ml/train.py"}


def assess_job_text(text: str) -> list[Finding]:
    b = _bundle()
    if b is None:
        return [Finding(agent=AGENT, category="model", kind="unknown", polarity="neutral", root="ml", title="Text model is not installed", detail="Only rule-based checks were used.")]
    if len(text.split()) < MIN_WORDS:
        return [Finding(agent=AGENT, category="model", kind="unknown", polarity="neutral", root="ml", title="Too short for the text model",
                        detail=f"It was trained on full job ads and needs about {MIN_WORDS} words.")]
    X = b["vectorizer"].transform([re.sub(r"https?://\S+|\S+@\S+", " ", text)])
    p = float(b["model"].predict_proba(X)[0, 1])
    terms = ""
    if b["coef"] is not None:
        contrib = X.toarray()[0] * b["coef"]
        names = b["vectorizer"].get_feature_names_out()
        terms = ", ".join(names[i] for i in np.argsort(-contrib)[:6] if contrib[i] > 0)
    src = Source(name=f"Text model {b['version']}")
    if p >= b["threshold"]:
        return [Finding(agent=AGENT, category="model", kind="inference", severity="medium", confidence=0.7, root="ml", source=src, excerpt=terms or None,
                        title="Wording resembles known fraudulent job ads",
                        detail=f"Estimated probability {p:.0%}. The quoted terms pushed the estimate up. The training ads date from 2012–2014, so treat this as a hint.")]
    return [Finding(agent=AGENT, category="model", kind="inference", polarity="neutral", root="ml", source=src,
                    title="Wording does not stand out against known fraudulent ads",
                    detail=f"Estimated probability {p:.0%}. The model misses many scams, so this is not a clearance.")]
