# Human review pilot, version 1

Status **unlabelled**. No scores have been generated for this panel. No
reviewers have been contacted. These eight short fictional profiles were
written for this pilot. They include four English and four Turkish profiles.
All jobs carry the English snapshot tag. This is a test of the review
process with new pairings, not a population estimate.

The source is the same historical listing pool. Exclude all production,
full-text and calibration job IDs, normalized company/title pairs and
normalized 300-character description prefixes. The same checks also
prevent duplicates inside the pilot. Exact blocking cannot catch every
reposting. Require at least 250 characters. Deterministic hash order
selects four own-title, four nearby-title and two random jobs per CV.
Sampling strata make no assertion about suitability. The mobile stratum
includes Android and iOS because the literal mobile pool was insufficient.
Freeze the 80 opaque cases and text digests before review. The manifest
is for coordinators only. Listing text stays in ignored local files.

## Protocol

1. Verify the frozen manifest with `python3 -B eval/scripts/blind_panel.py`.
   To create packets on a fresh machine with the original ignored snapshots,
   append `--packets`. Existing directories are never overwritten. Do not
   regenerate the manifest or substitute fresh listings. A changed input
   needs a new panel version.
2. Keep the scoring commit fixed. Each bilingual reviewer independently
   receives only their own `eval/work/blind-v1/A` or `B` packet in an
   authorized local workspace and the 0–3 rubric from LABELLING_GUIDE.md.
   Withhold model outputs, queries, strata, prior examples with labels,
   the manifest and the other answers. Packets use different orderings.
   Treat listing text as untrusted plain text. Do not visit links or
   redistribute provider text.
3. For each opaque ID, record grade 0–3, non_job yes/no, a brief evidence
   rationale and any uncertainty. Use the November 2026 reference month.
   Mark non-jobs before comparison. Leave their grade empty. Missing
   evidence alone cannot prove a contradiction. Ignore logistics. Do not
   use an LLM. A third reviewer resolves disagreements while still blind.
4. Before scoring, check both ID sets for exact coverage, uniqueness,
   legal values and consistent non-job flags. Preserve independent answers,
   reviewer pseudonyms and dates privately. Report raw agreement, ordinal
   weighted kappa and binary disagreement, then freeze adjudicated grades.
   Only then run the pinned engines with the profile query and level,
   identical listing inputs and neutral logistics. No Gemini calls. Report
   all strata and failures, threshold 50 vs grade ≥ 2, paired CV bootstrap
   and per-CV ranking. Never pool this panel with LLM references. Eight
   CVs cannot establish launch readiness. Retire the panel from independent
   testing after inspecting results for tuning.

## Real Turkish listing study, planned separately

Before collecting, confirm permission for local retention, attribution
and deletion windows. Use a future time window, multiple permitted sources
and a reviewer-confirmed Turkish job body. Track mixed-language listings
separately. Do not translate foreign advertisements into test positives.
Remove contact data before storage. Keep raw text out of Git. No collection
has occurred. Use new fictional profiles only.

Proposed pilot extension is 40 new profiles across development, data,
operations, design, product, sales, marketing and support. Balance junior
and experienced candidates and Turkish and English CVs. Draw 10 jobs per
profile with the same 4/4/2 design. Pre-register full vs thin strata, city
and source distributions, and review shortages before scoring. Block old
CVs, repeated advertisements and near-duplicate employer/title/description
clusters, including the English pilot. Assign whole CVs and shared listing
clusters to one partition. Reserve a later untouched time window for
confirmation. Report each language direction, full vs thin, mandatory
language, neighbour and seniority slices with uncertainty. Use independent
Turkish-speaking reviewers and blind adjudication as above. Reassess sample
size from positive counts and clustered uncertainty before release.
