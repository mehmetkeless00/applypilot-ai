"""Frozen regression panel. No threshold search, fitting or human labels."""
import collections
import random
from matching_report import (DATA, RESULTS, SEED, THRESHOLD, checked_index, cohort, key,
                             predictions, read_csv, summary, tie_averaged_ndcg)
from metrics import BOOTSTRAP, ndcg_at_k


def group_by(rows, field):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[r[field]].append(r)
    return groups


def ordered_scores(pairs, scores, details):
    # NDCG only. Binary decisions and Spearman always use the displayed score.
    ranks = {k: -int(r["rank"]) for k, r in details.items()}
    for rows in group_by(pairs.values(), "cv_id").values():
        ordered = sorted(rows, key=lambda r: -ranks[key(r)])
        if [-ranks[key(r)] for r in ordered] != list(range(1, len(rows)+1)):
            raise ValueError("Invalid CV order")
        values = [scores[key(r)] for r in ordered]
        if values != sorted(values, reverse=True):
            raise ValueError("Ordering inverted unequal scores")
    return ranks


def ndcg(rows, order, k):
    return ndcg_at_k([dict(r, score=order[key(r)]) for r in rows], k)


def paired(rows, a, b, rank_b, metric):
    """Paired CV resampling. Cache each CV's contributions, including zero ideal DCG."""
    def contribution(group, scores, ranks):
        if metric.startswith("NDCG"):
            value = ndcg(group, ranks, int(metric.split("@")[1]))
            return (value, 1) if value is not None else (0, 0)
        tp, fp, fn = summary(group, scores)[2:5]
        return {"F1": (2*tp, 2*tp+fp+fn), "P": (tp, tp+fp), "R": (tp, tp+fn)}[metric]

    groups = [(contribution(group, a, a), contribution(group, b, rank_b))
              for group in group_by(rows, "cv_id").values()]
    rng = random.Random(SEED)
    deltas = []
    for _ in range(BOOTSTRAP):
        draw = rng.choices(groups, k=len(groups))
        den = [sum(r[i][1] for r in draw) for i in (0, 1)]
        if min(den):
            values = [sum(r[i][0] for r in draw)/den[i] for i in (0, 1)]
            deltas.append(values[1] - values[0])
    if len(deltas) < BOOTSTRAP * 0.9:
        return "–"
    deltas.sort()
    return f"[{deltas[len(deltas)//40]:+.4f}, {deltas[39*len(deltas)//40-1]:+.4f}]"


def fmt(v):
    return str(v) if isinstance(v, int) else "–" if v is None else f"{v:.4f}"


def correct(r, scores):
    return (r["label"] >= 2) == (scores[key(r)] >= THRESHOLD)


def report():
    pairs = cohort()
    models = {name: predictions(file, pairs) for name, file in
              [("V1", "heuristic"), ("V2", "matching-v2"), ("V2.1", "matching-v21")]}
    v1, v2, new = models.values()
    details = checked_index(read_csv(RESULTS / "predictions/matching-v21.csv"), ["set", "pair_id"])
    ranks = ordered_scores(pairs, new, details)
    lines = ["# V2.1 offline regression panel", "",
             "Claude Opus 5.5 labels without human review. Score ≥ 50, grade ≥ 2. Same 22 non-jobs excluded.",
             "Development used observed errors. CV groups describe variation, not unseen test folds.",
             "NDCG uses historical pair ID ties for V1, V2 and Gemini, evidence then listing ID for V2.1.",
             "Spearman uses tied raw scores. A dash means undefined. See tie sensitivity below.", ""]

    def table(groups, systems):
        lines.extend(["| Group | Model | n | CVs | TP | FP | FN | TN | P | R | F1 | ρ | @5 | @10 |",
                      "|" + "---|" * 14])
        for group, subset in groups:
            for name, scores in systems.items():
                stats = summary(subset, scores)
                if name == "V2.1":
                    stats[-2:] = [ndcg(subset, ranks, k) for k in (5, 10)]
                lines.append("| " + " | ".join([group, name, *map(fmt, stats)]) + " |")
        lines.append("")

    for dataset in ("production", "fulltext"):
        rows = [r for r in pairs.values() if r["set"] == dataset and not r["non_job"]]
        regressions = [r for r in rows if correct(r, v1) and not correct(r, v2)]
        exposed = {r["cv_id"] for r in regressions}
        lines.extend([f"## {dataset}", ""])
        groups = [("All", rows)]
        for field in ("bucket", "fold", "job_language", "cv_language"):
            for value, subset in sorted(group_by(rows, field).items()):
                groups.append((f"{field} {value}", subset))
        groups.append(("CVs without V2 regressions", [r for r in rows if r["cv_id"] not in exposed]))
        table(groups, models)
        lines.extend(["### Ranking sensitivity", ""])
        for name, scores in models.items():
            historical = [ndcg(rows, scores, k) for k in (5, 10)]
            expected = [tie_averaged_ndcg(rows, scores, k) for k in (5, 10)]
            lines.append(f"- {name} pair ID @5/@10 {historical[0]:.4f}/{historical[1]:.4f}, "
                         f"random ties in expectation {expected[0]:.4f}/{expected[1]:.4f}")
        lines.extend(["", "### Paired 95% percentile intervals, V2.1 minus baseline",
                      "", "1,000 resamples of whole CVs. No correction for adaptation or multiple comparisons.", ""])
        for name, scores in [("V1", v1), ("V2", v2)]:
            for label, subset, metrics in [("All", rows, ("F1", "NDCG@5", "NDCG@10")),
                                           ("Neighbour", [r for r in rows if r["bucket"] == "neighbour"], ("P", "R"))]:
                values = [f"{m} {paired(subset, scores, new, ranks, m)}" for m in metrics]
                lines.append(f"- {label} vs {name} " + ", ".join(values))
        lines.extend(["", "### Decision changes", ""])
        for name, scores in [("V1", v1), ("V2", v2)]:
            fixes = [r for r in rows if not correct(r, scores) and correct(r, new)]
            losses = [r for r in rows if correct(r, scores) and not correct(r, new)]
            lines.append(f"- vs {name} fixed {len(fixes)}, regressed {len(losses)} "
                         + " ".join(r["pair_id"] for r in losses))
        lines.extend(["", f"All {len(regressions)} V1 → V2 regressions", "",
                      "| ID | CV | V2 error | Grade | V1 | V2 | V2.1 | Recovered |",
                      "|---|---|---|---|---|---|---|---|"])
        for r in regressions:
            k = key(r)
            error = "FN" if r["label"] >= 2 else "FP"
            lines.append(f"| {k[1]} | {r['cv_id']} | {error} | {r['label']} | {v1[k]} | {v2[k]} | "
                         f"{new[k]} | {'yes' if correct(r, new) else 'no'} |")
        lines.append("")
    sample = checked_index(read_csv(DATA / "gemini-sample.csv"), ["set", "pair_id"])
    if len(sample) != 100 or any(pairs[k]["non_job"] for k in sample):
        raise ValueError("Invalid fixed sample")
    lines.extend(["## Stored sample across both sets", ""])
    table([("Sample", [pairs[k] for k in sample])], {**models, "Gemini": predictions("gemini", sample)})
    return "\n".join(line.rstrip() for line in lines).rstrip()


if __name__ == "__main__":
    print(report())
