"""Is 50 the right match threshold? (standard library only)

    python3 eval/scripts/threshold.py

The baseline report (metrics.py) says "match" when score >= 50, a cut
fixed in advance. This script checks that choice for each system:

  1. Curve: precision, recall and F1 at every threshold from 20 to 80, on
     the same pairs as the baseline report. This is descriptive only:
     picking the best point of this curve and reporting its F1 would be
     tuning on the test data.
  2. Honest estimate: leave-one-CV-out cross-validation. For each CV, the
     threshold with the best F1 on all other CVs is chosen, then applied
     to the held-out CV's pairs. The pooled out-of-sample predictions give
     the F1 a tuned threshold would really achieve, to compare with the
     fixed 50. Splitting by CV keeps a CV's pairs out of its own tuning.

Pairs: Gemini vs heuristic on the 100-pair sample (both scored), and the
heuristic alone on all genuine pairs per set. Reference: LLM-generated
labels (Claude Opus 5.5), no human review.
"""

import json
import random
from pathlib import Path

from metrics import (DATA, RESULTS, RUN_DATE, SEED, load_pairs, load_predictions,
                     read_csv, scored_rows)

THRESHOLDS = list(range(20, 81, 5))
FIXED = 50
BOOTSTRAP = 1000


def f1_at(rows, t):
    tp = sum(1 for r in rows if r["score"] >= t and r["label"] >= 2)
    fp = sum(1 for r in rows if r["score"] >= t and r["label"] < 2)
    fn = sum(1 for r in rows if r["score"] < t and r["label"] >= 2)
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


def best_threshold(rows):
    """Threshold with the highest F1; ties go to the one closest to 50."""
    return max(THRESHOLDS, key=lambda t: (f1_at(rows, t)[2], -abs(t - FIXED)))


def loco(rows):
    """Leave-one-CV-out: out-of-sample predictions with a tuned threshold."""
    cvs = sorted({r["cv_id"] for r in rows})
    predicted, chosen = [], []
    for cv in cvs:
        train = [r for r in rows if r["cv_id"] != cv]
        t = best_threshold(train)
        chosen.append(t)
        predicted += [{**r, "score": 100 if r["score"] >= t else 0}
                      for r in rows if r["cv_id"] == cv]
    return predicted, chosen


def paired_bootstrap(rows, rng):
    """95% interval of F1(tuned, out-of-sample) - F1(fixed 50), by CV."""
    tuned, _ = loco(rows)
    tuned_by = {(r["set"], r["pair_id"]): r["score"] for r in tuned}
    by_cv = {}
    for r in rows:
        by_cv.setdefault(r["cv_id"], []).append(r)
    cvs = sorted(by_cv)
    diffs = []
    for _ in range(BOOTSTRAP):
        sample = [r for cv in (rng.choice(cvs) for _ in cvs) for r in by_cv[cv]]
        fixed = f1_at(sample, FIXED)[2]
        tuned_f1 = f1_at([{**r, "score": tuned_by[(r["set"], r["pair_id"])]} for r in sample], 50)[2]
        diffs.append(tuned_f1 - fixed)
    diffs.sort()
    return [diffs[int(0.025 * BOOTSTRAP)], diffs[int(0.975 * BOOTSTRAP) - 1]]


def analyse(rows):
    rng = random.Random(SEED)
    tuned, chosen = loco(rows)
    curve = {t: f1_at(rows, t) for t in THRESHOLDS}
    return {
        "n": len(rows), "cvs": len({r["cv_id"] for r in rows}),
        "positives": sum(1 for r in rows if r["label"] >= 2),
        "curve": {t: {"precision": p, "recall": r, "f1": f} for t, (p, r, f) in curve.items()},
        "in_sample_best": best_threshold(rows),
        "fixed_f1": curve[FIXED][2],
        "tuned_f1_out_of_sample": f1_at(tuned, 50)[2],
        "tuned_thresholds": {"min": min(chosen), "max": max(chosen),
                             "most_common": max(set(chosen), key=chosen.count)},
        "difference_ci95": paired_bootstrap(rows, rng),
    }


def main():
    pairs = load_pairs()
    heur, gem = load_predictions("heuristic"), load_predictions("gemini")
    sample = [pairs[(r["set"], r["pair_id"])] for r in read_csv(DATA / "gemini-sample.csv")]
    both = [p for p in sample
            if heur.get((p["set"], p["pair_id"]), {}).get("status") == "ok"
            and gem.get((p["set"], p["pair_id"]), {}).get("status") == "ok"]
    groups = {
        "sample: gemini": scored_rows(both, gem),
        "sample: heuristic": scored_rows(both, heur),
    }
    for set_name in ["production", "fulltext"]:
        genuine = [p for p in pairs.values() if p["set"] == set_name and not p["non_job"]]
        groups[f"all {set_name}: heuristic"] = scored_rows(genuine, heur)
    report = {name: analyse(rows) for name, rows in groups.items()}

    out = RESULTS / f"{RUN_DATE}-threshold"
    out.with_suffix(".json").write_text(json.dumps(
        {"run_date": RUN_DATE, "fixed": FIXED, "thresholds": THRESHOLDS, "seed": SEED,
         "reference": "LLM-generated labels (Claude Opus 5.5), no human review",
         "groups": report}, indent=2) + "\n")

    lines = [f"# Match threshold check ({RUN_DATE})", "",
             "Reference: LLM-generated labels (Claude Opus 5.5), no human review. "
             "Match = label >= 2.", "",
             "## F1 by threshold (descriptive; the best point here is tuned on the test pairs)", "",
             "| Pairs | n | " + " | ".join(f"≥{t}" for t in THRESHOLDS) + " |",
             "|---|---|" + "---|" * len(THRESHOLDS)]
    for name, g in report.items():
        cells = []
        for t in THRESHOLDS:
            f = g["curve"][t]["f1"]
            cells.append(f"**{f:.2f}**" if t == g["in_sample_best"] else f"{f:.2f}")
        lines.append(f"| {name} | {g['n']} | " + " | ".join(cells) + " |")
    lines += ["", "## Fixed 50 vs a tuned threshold, out of sample", "",
              "Tuned = leave-one-CV-out: each CV is scored with the threshold that "
              "maximised F1 on all other CVs. Difference CI: paired CV-level bootstrap, "
              f"{BOOTSTRAP} resamples.", "",
              "| Pairs | n | CVs | F1 at 50 | F1 tuned (out of sample) | Difference [95% CI] | Thresholds chosen |",
              "|---|---|---|---|---|---|---|"]
    for name, g in report.items():
        d = g["tuned_f1_out_of_sample"] - g["fixed_f1"]
        lo, hi = g["difference_ci95"]
        tt = g["tuned_thresholds"]
        lines.append(f"| {name} | {g['n']} | {g['cvs']} | {g['fixed_f1']:.2f} | "
                     f"{g['tuned_f1_out_of_sample']:.2f} | {d:+.2f} [{lo:+.2f}, {hi:+.2f}] | "
                     f"{tt['min']}–{tt['max']} (mostly {tt['most_common']}) |")
    out.with_suffix(".md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
