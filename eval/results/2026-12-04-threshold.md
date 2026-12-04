# Match threshold check (2026-12-04)

Reference: LLM-generated labels (Claude Opus 5.5), no human review. Match = label >= 2.

## F1 by threshold (descriptive; the best point here is tuned on the test pairs)

| Pairs | n | ≥20 | ≥25 | ≥30 | ≥35 | ≥40 | ≥45 | ≥50 | ≥55 | ≥60 | ≥65 | ≥70 | ≥75 | ≥80 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sample: gemini | 100 | 0.63 | 0.64 | 0.64 | 0.64 | 0.71 | 0.76 | **0.77** | 0.76 | 0.77 | 0.75 | 0.71 | 0.62 | 0.47 |
| sample: heuristic | 100 | 0.63 | 0.63 | 0.67 | 0.67 | 0.76 | 0.75 | **0.78** | 0.77 | 0.72 | 0.71 | 0.48 | 0.42 | 0.38 |
| all production: heuristic | 429 | 0.63 | 0.65 | 0.67 | 0.68 | 0.75 | 0.75 | 0.76 | **0.79** | 0.76 | 0.77 | 0.57 | 0.44 | 0.42 |
| all fulltext: heuristic | 99 | 0.54 | 0.58 | 0.63 | 0.59 | 0.66 | **0.71** | 0.69 | 0.60 | 0.55 | 0.32 | 0.13 | 0.07 | 0.00 |

## Fixed 50 vs a tuned threshold, out of sample

Tuned = leave-one-CV-out: each CV is scored with the threshold that maximised F1 on all other CVs. Difference CI: paired CV-level bootstrap, 1000 resamples.

| Pairs | n | CVs | F1 at 50 | F1 tuned (out of sample) | Difference [95% CI] | Thresholds chosen |
|---|---|---|---|---|---|---|
| sample: gemini | 100 | 28 | 0.77 | 0.71 | -0.06 [-0.12, -0.01] | 45–65 (mostly 50) |
| sample: heuristic | 100 | 28 | 0.78 | 0.75 | -0.03 [-0.07, +0.00] | 50–55 (mostly 50) |
| all production: heuristic | 429 | 30 | 0.76 | 0.79 | +0.03 [+0.00, +0.05] | 55–55 (mostly 55) |
| all fulltext: heuristic | 99 | 10 | 0.69 | 0.69 | -0.00 [-0.04, +0.02] | 45–50 (mostly 45) |
