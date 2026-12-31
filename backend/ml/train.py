"""Train and evaluate the job-posting text model on EMSCAD.

    python ml/train.py

Protocol
  * EMSCAD contains many re-posted, near-identical ads. Rows sharing a company
    profile or a description are put in one group, and a group is never split
    across train / validation / test. A random split would leak.
  * Candidates are compared on validation PR-AUC only. The winner is calibrated
    and thresholded on validation. The test set is scored once, at the end.
  * Every number in metrics.json comes from this script.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.frozen import FrozenEstimator
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss, confusion_matrix,
                             f1_score, precision_recall_curve, precision_score, recall_score,
                             roc_auc_score)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.svm import LinearSVC

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data" / "fake_job_postings.csv"
OUT = ROOT / "artifacts"
SEED = 7
TEXT_COLS = ["title", "company_profile", "description", "requirements", "benefits"]


def norm(s: str) -> str:
    return re.sub(r"[^a-z]+", " ", s.lower()).strip()


def group_ids(df: pd.DataFrame) -> np.ndarray:
    """Union-find over shared company profile / shared description opening."""
    parent = list(range(len(df)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for col in ("company_profile", "description"):
        seen: dict[str, int] = {}
        for i, text in enumerate(df[col]):
            key = norm(text)[:300]
            if len(key) < 40:
                continue
            if key in seen:
                parent[find(i)] = find(seen[key])
            else:
                seen[key] = i
    return np.array([find(i) for i in range(len(df))])


def split(y, groups):
    idx = np.arange(len(y))
    folds = [te for _, te in StratifiedGroupKFold(5, shuffle=True, random_state=SEED).split(idx, y, groups)]
    return np.concatenate(folds[:3]), folds[3], folds[4]


def main() -> None:
    started = time.time()
    df = pd.read_csv(DATA).fillna("")
    text = df[TEXT_COLS].agg("\n".join, axis=1).str.replace(r"#(URL|EMAIL|PHONE)_\w+#", " ", regex=True)
    y = df["fraudulent"].astype(int).to_numpy()
    groups = group_ids(df)
    tr, va, te = split(y, groups)
    assert not (set(groups[tr]) & set(groups[te]) or set(groups[va]) & set(groups[te])
                or set(groups[tr]) & set(groups[va])), "group leakage"

    vec = TfidfVectorizer(sublinear_tf=True, min_df=3, max_features=60_000, ngram_range=(1, 2),
                          strip_accents="unicode", stop_words="english")
    Xtr = vec.fit_transform(text.iloc[tr])
    Xva, Xte = vec.transform(text.iloc[va]), vec.transform(text.iloc[te])

    candidates = {
        "logistic_regression": LogisticRegression(C=10, class_weight="balanced", max_iter=1000),
        "linear_svm": LinearSVC(C=0.5, class_weight="balanced"),
        "complement_nb": ComplementNB(alpha=0.1),
        "random_forest": RandomForestClassifier(200, class_weight="balanced_subsample", min_samples_leaf=2,
                                                n_jobs=4, random_state=SEED),
    }
    comparison = {}
    for name, m in candidates.items():
        m.fit(Xtr, y[tr])
        s = m.decision_function(Xva) if hasattr(m, "decision_function") else m.predict_proba(Xva)[:, 1]
        comparison[name] = {"val_pr_auc": round(float(average_precision_score(y[va], s)), 4),
                            "val_roc_auc": round(float(roc_auc_score(y[va], s)), 4)}
        print(name, comparison[name], flush=True)

    # Linear models allow exact per-term explanations, so a non-linear winner must
    # beat the best linear one by a real margin to be worth losing that.
    linear = max(("logistic_regression", "linear_svm"), key=lambda n: comparison[n]["val_pr_auc"])
    best = max(comparison, key=lambda n: comparison[n]["val_pr_auc"])
    chosen = best if comparison[best]["val_pr_auc"] - comparison[linear]["val_pr_auc"] > 0.02 else linear

    cal = CalibratedClassifierCV(FrozenEstimator(candidates[chosen]), method="sigmoid").fit(Xva, y[va])
    pva = cal.predict_proba(Xva)[:, 1]
    prec, rec, thr = precision_recall_curve(y[va], pva)
    ok = np.where(prec[:-1] >= 0.90)[0]  # favour few false alarms
    threshold = float(thr[ok[0]]) if len(ok) else 0.5

    pte = cal.predict_proba(Xte)[:, 1]
    pred = (pte >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y[te], pred).ravel()
    version = "emscad-" + hashlib.sha256(DATA.read_bytes()).hexdigest()[:8] + "-" + chosen
    metrics = {
        "version": version, "trained_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sklearn": sklearn.__version__, "chosen": chosen, "threshold": round(threshold, 4),
        "selection_note": "chosen on validation PR-AUC; linear preferred within 0.02 for explainability",
        "rows": {"train": len(tr), "validation": len(va), "test": len(te)},
        "fraud": {"train": int(y[tr].sum()), "validation": int(y[va].sum()), "test": int(y[te].sum())},
        "comparison": comparison,
        "test": {
            "precision": round(float(precision_score(y[te], pred, zero_division=0)), 4),
            "recall": round(float(recall_score(y[te], pred)), 4),
            "f1": round(float(f1_score(y[te], pred)), 4),
            "pr_auc": round(float(average_precision_score(y[te], pte)), 4),
            "roc_auc": round(float(roc_auc_score(y[te], pte)), 4),
            "brier": round(float(brier_score_loss(y[te], pte)), 4),
            "false_positive_rate": round(fp / (fp + tn), 4),
            "false_negative_rate": round(fn / (fn + tp), 4),
            "confusion": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        },
    }
    OUT.mkdir(exist_ok=True)
    est = candidates[chosen]
    joblib.dump({"vectorizer": vec, "model": cal, "coef": est.coef_[0] if hasattr(est, "coef_") else None,
                 "threshold": threshold, "version": version}, OUT / "job_text.joblib", compress=3)
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics["test"], indent=2), f"threshold={threshold:.3f} chosen={chosen} {time.time()-started:.0f}s")


if __name__ == "__main__":
    sys.exit(main())
