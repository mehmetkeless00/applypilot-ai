"""Offline, paired V1/V2 validation. Scoring is label-free and has no fitting step."""
import argparse
import collections
import hashlib
import json
import math
import random
from metrics import DATA, RESULTS, METRICS, THRESHOLD, SEED, read_csv, load_pairs

SPLIT = DATA / "splits.json"


def key(row):
    return row["set"], row["pair_id"]


def checked_index(rows, fields):
    items = {tuple(row[f] for f in fields): row for row in rows}
    if len(items) != len(rows):
        raise ValueError(f"Duplicate key in {fields}")
    return items


def folds():
    """Distribute full-text CVs evenly. Assignment never sees labels or predictions."""
    all_ids, full_ids = [
        {r["cv_id"] for r in read_csv(DATA / file)}
        for file in ("pairs.csv", "pairs-fulltext.csv")
    ]
    if not full_ids <= all_ids:
        raise ValueError("Unknown full-text CV")
    assignment = {}
    for ids in [full_ids, all_ids - full_ids]:
        ordered = sorted(ids, key=lambda cv: hashlib.sha256(f"{SEED}/{cv}".encode()).digest())
        assignment.update({cv: 1 + i % 5 for i, cv in enumerate(ordered)})
    return assignment


def cohort():
    assignment = json.loads(SPLIT.read_text())
    if assignment != folds():
        raise ValueError("CV groups differ from the frozen manifest")
    pairs = load_pairs()
    for name, suffix in [("production", ""), ("fulltext", "-fulltext")]:
        inputs = checked_index(read_csv(DATA / f"pairs{suffix}.csv"), ["pair_id"])
        refs = checked_index(read_csv(DATA / f"labels/labels{suffix}.csv"), ["pair_id"])
        if inputs.keys() != refs.keys():
            raise ValueError("Reference coverage changed")
        for (pid,), row in inputs.items():
            label = refs[pid,]
            if any(label[f] != row[f] for f in ("job_id", "cv_id")):
                raise ValueError("Reference join mismatch")
            if label["label"] != label["draft_label"] or label["reviewed_change"] or label["labelled_at"]:
                raise ValueError("Reference provenance changed")
            if label["label"] not in {"0", "1", "2", "3"}:
                raise ValueError("Unexpected reference grade")
            pairs[name, pid].update(fold=assignment[row["cv_id"]],
                                    cv_language=row["cv_language"], job_language=row["job_language"])
    return pairs


def predictions(system, expected):
    rows = checked_index(read_csv(RESULTS / "predictions" / f"{system}.csv"), ["set", "pair_id"])
    if rows.keys() != expected.keys():
        raise ValueError(f"{system} coverage differs")
    if any(r["status"] != "ok" or not 0 <= int(r["score"]) <= 100 for r in rows.values()):
        raise ValueError(f"{system} has incomplete predictions")
    return {k: int(v["score"]) for k, v in rows.items()}


def summary(rows, scores):
    scored = [dict(r, score=scores[key(r)]) for r in rows]
    counts = collections.Counter((r["score"] >= THRESHOLD, r["label"] >= 2) for r in scored)
    tp, fp, fn, tn = [counts[k] for k in [(True, True), (True, False), (False, True), (False, False)]]
    metrics = [metric(scored) for metric in METRICS.values()]
    return [len(rows), len({r["cv_id"] for r in rows}), tp, fp, fn, tn, *metrics]


def tie_averaged_ndcg(rows, scores, k):
    """Expected gain under uniform tie breaking, independent of pair order."""
    groups = collections.defaultdict(lambda: collections.defaultdict(list))
    for row in rows:
        groups[row["cv_id"]][scores[key(row)]].append(2 ** row["label"] - 1)
    values = []
    for by_score in groups.values():
        ideal = sorted((g for gains in by_score.values() for g in gains), reverse=True)
        expected = []
        for score in sorted(by_score, reverse=True):
            gains = by_score[score]
            expected.extend([sum(gains) / len(gains)] * len(gains))
        def discounted(gains):
            return sum(gain / math.log2(i + 2) for i, gain in enumerate(gains[:k]))
        best = discounted(ideal)
        if best:
            values.append(discounted(expected) / best)
    return sum(values) / len(values) if values else None


def diagnostics(rows, models):
    details = checked_index(read_csv(RESULTS / "predictions/matching-v2.csv"), ["set", "pair_id"])
    lines = ["### Ordering and evidence diagnostics", "",
             "Averaging gains over tied scores removes the historical pair ID tie break.", ""]
    for name, scores in models.items():
        values = [tie_averaged_ndcg(rows, scores, k) for k in [5, 10]]
        lines.append(f"- {name} tie-averaged NDCG@5 {values[0]:.4f}, NDCG@10 {values[1]:.4f}")
    lines.extend(["", "Confidence measures evidence availability. Accuracy is observed separately.",
                  "", "| V2 confidence | n | Mean coverage | Correct | Accuracy |",
                  "|---|---|---|---|---|"])
    for band in ["low", "medium", "high"]:
        subset = [r for r in rows if details[key(r)]["confidence"] == band]
        if not subset:
            continue
        n = len(subset)
        coverage = sum(float(details[key(r)]["coverage"]) for r in subset) / n
        correct = sum((models["V2"][key(r)] >= THRESHOLD) == (r["label"] >= 2) for r in subset)
        lines.append(f"| {band} | {n} | {coverage:.4f} | {correct} | {correct/n:.4f} |")
    return lines + [""]


def interval(rows, first, second):
    """Paired F1 delta, resampling complete CV clusters with replacement."""
    by_cv = collections.defaultdict(list)
    for r in rows:
        by_cv[r["cv_id"]].append(r)

    def counts(group, scores):
        tp, fp, fn = summary(group, scores)[2:5]
        return tp, 2 * tp + fp + fn

    groups = [(counts(group, first), counts(group, second)) for group in by_cv.values()]
    rng = random.Random(SEED)
    deltas = []
    for _ in range(1000):
        sample = rng.choices(groups, k=len(groups))
        denom = [sum(row[i][1] for row in sample) for i in (0, 1)]
        if min(denom) > 0:
            f1 = [2 * sum(row[i][0] for row in sample) / denom[i] for i in (0, 1)]
            deltas.append(f1[1] - f1[0])
    deltas.sort()
    return [deltas[math.floor(q * len(deltas))] for q in (0.025, 0.975)]


def report(baseline):
    pairs = cohort()
    sample = checked_index(read_csv(DATA / "gemini-sample.csv"), ["set", "pair_id"])
    if len(sample) != 100:
        raise ValueError("Expected the fixed 100-pair sample")
    if any(pairs[k]["non_job"] for k in sample):
        raise ValueError("Sample contains a non-job")
    models = {"V1": predictions("heuristic", pairs)}
    if not baseline:
        models["V2"] = predictions("matching-v2", pairs)
    lines = ["# Frozen matching evaluation", "",
             "Claude Opus 5.5 reference labels without human review. Match at grade ≥ 2 and score ≥ 50.",
             "Precision on the neighbour bucket measures hard-negative performance. It includes valid matches.",
             "Folds hold whole CVs together across both sets. No training or threshold selection.",
             "NDCG follows the historical pair ID tie break. A dash denotes an undefined metric.", ""]

    def table(groups, systems):
        lines.extend(["| Group | Model | n | CVs | TP | FP | FN | TN | Precision | Recall | F1 | ρ | NDCG@5 | NDCG@10 |",
                      "|" + "---|" * 14])
        for group, subset in groups:
            for name, scores in systems.items():
                values = summary(subset, scores)
                cols = [str(x) if isinstance(x, int) else f"{x:.4f}" if x is not None else "–" for x in values]
                lines.append("| " + " | ".join([group, name, *cols]) + " |")
        lines.append("")

    for dataset in ["production", "fulltext"]:
        raw = [r for r in pairs.values() if r["set"] == dataset]
        rows = [r for r in raw if not r["non_job"]]
        excluded = len(raw) - len(rows)
        noun = "non-job" if excluded == 1 else "non-jobs"
        lines.extend([f"## {dataset}", "", f"{len(raw)} pairs, {excluded} {noun} excluded.", ""])
        groups = [("All", rows)]
        for field in ["bucket", "quality", "cv_language", "language", "job_language", "fold"]:
            for value in sorted({r[field] for r in rows}):
                groups.append((f"{field} {value}", [r for r in rows if r[field] == value]))
        table(groups, models)
        if not baseline:
            lines.extend(diagnostics(rows, models))
            v1, v2 = models.values()
            lo, hi = interval(rows, v1, v2)
            lines.extend([f"Paired F1 delta 95% CV bootstrap interval [{lo:+.4f}, {hi:+.4f}] (1,000 draws).", ""])
            for label, correct in [("Fixed", False), ("Regressed", True)]:
                changed = [r for r in rows if (v1[key(r)] >= THRESHOLD) != (v2[key(r)] >= THRESHOLD)
                           and ((v1[key(r)] >= THRESHOLD) == (r["label"] >= 2)) == correct]
                lines.append(f"{label} {len(changed)} decisions, including {sum(r['label'] >= 2 for r in changed)} reference positives.")
            lines.append("")
    lines.extend(["## Fixed Gemini sample", "", "Stored predictions only. The sample pools both sets.", ""])
    table([("Sample", [pairs[k] for k in sample])], {**models, "Gemini": predictions("gemini", sample)})
    return "\n".join(lines).rstrip()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline", action="store_true")
    args = parser.parse_args()
    print(report(args.baseline))
