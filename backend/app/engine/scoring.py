"""Explainable risk score. The method is documented in docs/ARCHITECTURE.md.

    strength = weight(severity) x confidence, one per root cause
    score    = 100 x (1 - product(1 - strength))

* Findings sharing a root are one signal; only the strongest counts.
* Model opinions (ml, llm) together add at most INFERENCE_CAP, so a model alone
  can never push a report past Moderate.
* Reassuring facts trim at most 10 points, and nothing at all when there is a
  critical signal: a scam sent from a well-configured domain is still a scam.
"""
from __future__ import annotations

from pydantic import BaseModel

from .types import Finding

WEIGHT = {"info": 0.0, "low": 0.10, "medium": 0.28, "high": 0.55, "critical": 0.88}
INFERENCE_CAP = 0.35
LEVELS = ((75, "critical"), (50, "high"), (25, "moderate"), (0, "low"))


class Contribution(BaseModel):
    root: str
    title: str
    strength: float


class Assessment(BaseModel):
    level: str
    score: int | None
    confidence: str
    contributions: list[Contribution]
    summary: str


def strength(f: Finding) -> float:
    return WEIGHT[f.severity] * f.confidence if f.polarity == "risk" else 0.0


def dedupe(findings: list[Finding]) -> list[Finding]:
    """One finding per (root, title); the strongest wins."""
    best: dict[tuple[str, str], Finding] = {}
    for f in findings:
        k = (f.root or f.title, f.title)
        if k not in best or strength(f) > strength(best[k]):
            best[k] = f
    return sorted(best.values(), key=lambda f: -strength(f))


def assess(findings: list[Finding], words: int, checks_done: int) -> Assessment:
    roots: dict[str, Finding] = {}
    for f in findings:
        key = f.root or f.title
        if strength(f) > 0 and (key not in roots or strength(f) > strength(roots[key])):
            roots[key] = f
    keep, model = 1.0, 1.0
    contributions = []
    for key, f in roots.items():
        s = strength(f)
        if f.category == "model":
            model *= 1 - s
        else:
            keep *= 1 - s
        contributions.append(Contribution(root=key, title=f.title, strength=round(s, 3)))
    raw = 1 - keep * max(model, 1 - INFERENCE_CAP)
    critical = any(f.severity == "critical" for f in roots.values())
    good = {f.root for f in findings if f.polarity == "reassuring"}
    if not critical:
        raw = max(0.0, raw - min(0.10, 0.05 * len(good)))
    score = round(raw * 100)
    contributions.sort(key=lambda c: -c.strength)

    if score < 25 and words < 25 and checks_done < 2 and not good:
        return Assessment(level="insufficient", score=None, confidence="low", contributions=contributions,
                          summary="There is not enough here to judge. Add the full message, the company name or a link.")
    level = next(name for floor, name in LEVELS if score >= floor)
    facts = sum(1 for f in roots.values() if f.kind == "confirmed_fact")
    independent = len({f.category for f in roots.values()})
    confidence = "high" if independent >= 3 or (independent >= 2 and (facts or len(roots) >= 3)) else "medium" if len(roots) >= 2 or words >= 80 else "low"
    top = [c.title for c in contributions[:2]]
    text = {"critical": "Strong signs of a recruitment scam.", "high": "Several serious warning signs.",
            "moderate": "Some things here need checking before you go on.", "low": "No strong warning signs were found. That is not proof the offer is genuine."}[level]
    if top and level != "low":
        text += " Main reasons: " + "; ".join(t[0].lower() + t[1:] if t.split()[0].islower() or t.split()[0] in ("You", "The", "A", "Your", "Selected", "Selection", "Pressure", "Free", "Replies") else t for t in top) + "."
    return Assessment(level=level, score=score, confidence=confidence, contributions=contributions, summary=text)
