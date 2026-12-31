# Model card: job advert text model

**Task.** Estimate whether the wording of a full English job advert resembles adverts labelled fraudulent in EMSCAD.
**Model.** TF-IDF (1–2 grams) with logistic regression and sigmoid calibration. Training script: `backend/ml/train.py`.
**Used for.** One supporting finding on job adverts of 60 words or more. It never sets the verdict alone, and it is not used on emails, chats or letters, which it was not trained on.

## Results

Test set of 3,575 adverts, 173 of them fraudulent, scored once.

| Measure | Value |
|---|---|
| Precision | 85.7% |
| Recall | 34.7% |
| F1 | 0.494 |
| PR-AUC | 0.535 |
| ROC-AUC | 0.867 |
| False-positive rate | 0.29% |
| False-negative rate | 65.3% |
| Brier score | 0.031 |
| Confusion | 60 caught, 113 missed, 10 false alarms, 3,392 correct passes |

Candidates by validation PR-AUC: logistic regression 0.739, linear SVM 0.736, random forest 0.696, complement naive Bayes 0.674.

PR-AUC falls from 0.739 on validation to 0.535 on test. Fraudulent groups are few, so results vary with the split, and calibration and the threshold were fitted on validation. Expect real use to be closer to the test figure, or worse.

**Why these are lower than many published figures.** EMSCAD repeats near-identical adverts. A random split puts copies in both training and test. Here, adverts that share a company profile or description opening always stay on the same side.

## Limits

- The adverts date from 2012–2014. Task scams, Telegram recruiting and AI-written adverts are absent.
- Most are in English and from the United States. Wording common in other countries may be misjudged.
- It misses about two in three fraudulent adverts, so a quiet result is not a clearance.

XGBoost, LightGBM, sentence embeddings and transformers have not been evaluated.

# Content rules

The rules in `engine/patterns.py` do most of the work, so their false alarms were measured on real adverts with `python ml/eval_rules.py -v 101`.

| Sample | Adverts with a high or critical rule |
|---|---|
| 3,000 genuine adverts, seed 7, before correction | 33 (1.1%) |
| 3,000 genuine adverts, seed 101, after correction | 3 (0.1%) |
| All 866 fraudulent adverts, after correction | 0 |

The first run flagged wages such as "Pay starts at $8" as payment demands. The rules were corrected from that sample and measured on a new one. The two samples come from the same pool of 17,014, so some adverts appear in both.

The zero matters: fraudulent adverts of 2012–2014 lure people in and do not mention fees. On a public advert alone, Vouchline will often see nothing serious. It is much stronger on the messages that follow.
