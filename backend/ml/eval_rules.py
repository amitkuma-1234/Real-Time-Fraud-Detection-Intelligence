"""How often do the content rules fire on real adverts? Run: python ml/eval_rules.py [-v] [seed]

Uses a random sample of genuine EMSCAD adverts and every fraudulent one.
The rules were corrected once after reading false alarms in the seed 7 sample, so
quote results from another seed.
"""
import collections
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from app.engine.patterns import scan  # noqa: E402

df = pd.read_csv(ROOT / "data" / "fake_job_postings.csv").fillna("")
seed = next((int(a) for a in sys.argv[1:] if a.isdigit()), 7)
real = df[df.fraudulent == 0].sample(3000, random_state=seed)
fake = df[df.fraudulent == 1]
for name, part in (("genuine", real), ("fraudulent", fake)):
    hits, shown = collections.Counter(), collections.defaultdict(list)
    serious = 0
    for row in part.itertuples():
        text = "\n".join((row.title, row.company_profile, row.description, row.requirements, row.benefits))
        risks = [f for f in scan(text) if f.polarity == "risk"]
        serious += any(f.severity in ("high", "critical") for f in risks)
        for f in risks:
            hits[(f.severity, f.title)] += 1
            shown[f.title].append(f.excerpt)
    print(f"\n{name}: {len(part)} adverts, {serious} ({serious / len(part):.1%}) with a high or critical rule")
    for (sev, title), n in hits.most_common():
        print(f"  {n:4} {sev:8} {title}")
        if "-v" in sys.argv and name == "genuine" and sev in ("high", "critical"):
            for x in shown[title][:7]:
                print("         ", x[:150])
