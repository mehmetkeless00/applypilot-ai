# Human review pilot, version 1

Status **unlabelled**. No scores have been generated for this panel.
The one-case walkthrough has no recorded judgement. These eight short fictional profiles were
written for this pilot. They include four English and four Turkish profiles.
All jobs carry the English snapshot tag. This is a test of the review
process with new pairings, not a population estimate.

**Coordinator only.** Keep the original 80-case packets under
`eval/work/blind-v1/` private and out of circulation. Only the two
`eval/work/blind-v1-screened/` packets are intended for reviewers.
Each has the same 76 cases. Four cases await a human decision.

## Yerel deneme · A paketi

Bu bölüm kendi iş akışını denemek isteyen koordinatör içindir. Bu sayfayı
gören kişinin denemesi bağımsız insan doğrulaması sayılmaz. Bağımsız
inceleyiciye yalnızca kendi paketinin özel kopyasını ve [puanlama
yönergesini](REVIEW.md) ver.

1. **Oku** — `eval/work/blind-v1-screened/A/cases.txt` dosyasını yerel bir
   düz metin editöründe aç. Özgün paketi değiştirme.
2. **Yanıtla** — `eval/work/pilot-A/answers.csv` çalışma kopyasını aç.
   Sütunları metin olarak içe aktar. Başlıktan sonraki ilk satır 1. vaka,
   son satır 76. vakadır. Sıralama yapma. Her satırdaki `case` kimliğini
   metindeki `=== … ===` başlığıyla eşleştir.
3. **Kaydet ve ara ver** — Kasım 2026 itibarıyla ilk mülakata çağırıp
   çağırmayacağını değerlendir. Bir satırı doldurup UTF-8 CSV olarak
   kaydet. Sonraki oturumda bildirdiğin sorunlu satırları atlayarak
   ilk boş `non_job` hücresinden devam et. Buluta veya Git'e yükleme.

İlk kurulum için proje kökünde aşağıdaki komutu çalıştır. Mevcut bir
çalışma kopyası varsa doğrudan onu aç. Komut var olan dizine yazmaz.

```sh
(
  set -eu
  umask 077
  src=eval/work/blind-v1-screened/A
  dst=eval/work/pilot-A
  test -s "$src/cases.txt" && test -s "$src/answers.csv" || exit 1
  git check-ignore -q "$dst/answers.csv"
  mkdir "$dst"
  cp "$src/answers.csv" "$dst/answers.csv"
)
```

Filtrelenmiş paket eksikse dur. Özgün 80 vakalık dosyaları kullanma.
`npm run review` geçmiş etiketleri gösterir ve Git'teki dosyalara yazar.

## Frozen panel design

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

## Coordinator check · 2026-12-24

The [Phase 2.2 freeze](../../docs/matching-rollout.md) pins the engines.
The manifest regenerated in memory from the original ignored snapshots
matched all 80 records. The panel has 80 distinct case IDs, job hashes
and content hashes, no historical or calibration ID overlap and a 4/4/2
split for each of eight profiles. This check requires the retained
`snapshot.jsonl` and `snapshot-fulltext.jsonl` under `eval/data/jobs/`.
Git alone cannot reconstruct the listing text.

Both original local packets matched the generator byte for byte in
different orders. Each contained only `cases.txt` (opaque ID, CV, job title
and description) and `answers.csv` (the same 80 IDs in packet order with
all four response fields blank). The manifest check alone does **not**
verify existing packet files. Treat all raw text as private. Git ignore
provides no access control.

### Cases on hold

| Case ID | Concern |
|---|---|
| `7715b3d095f9ec8b` | Possible email address and phone number |
| `4dc63ce2f51bf62e` | Possible contact name |
| `56942fa7aee7d461` | Possible name with job title |
| `aa597a582ed5a7ed` | Score-like wording in the source listing |

The automated screen found no inserted grades or model outputs. It
cannot rule out every identifier or decide whether source wording could
bias a reviewer. Both screened exports omit the entire held cases and
their answer rows. Keep them withheld pending human review. Do not edit
the originals, substitute cases or count holds as negatives.

There is no pilot answer key in the panel. The historical V2.1 runner
loads CVs, pair mappings and snapshots. The scorer reads CV text, query,
level, listing title and description and the reference month. Listing ID
breaks final ranking ties. Neither the scorer nor its dependencies load
labels. A separate Node 22 permission-restricted replay of the 550
historical pairs matched the saved CSV with label files, manifest and
both answer sheets outside the read allowlist. Ordinary `--check` does
not enforce filesystem isolation. Historical Python reports join labels
after prediction. Keep private answers outside the scoring workspace.

## Coordinator protocol

Run commands from the project root. Each packet follows its own
deterministic order (ascending SHA-256 of the reviewer letter followed
by the case ID). The matching CSV row follows the text order. Never
compare A and B by row number.

1. Verify the frozen manifest with `python3 -B eval/scripts/blind_panel.py`.
   The screened packets already exist locally. On a fresh machine with the
   original ignored snapshots, use the updated exporter containing
   `REVIEW_HOLDS` and run
   `(umask 077 && python3 -B eval/scripts/blind_panel.py --packets)`.
   The frozen commit's old exporter includes held cases. Never distribute
   its output. Existing directories are never overwritten. A change to
   frozen text requires a new panel version.
2. **Next human step.** Have a coordinator review the holds privately.
   For a partial pilot, verify that each screened text and blank sheet
   has exactly the manifest IDs minus the holds, with no extra files.
   Assign two independent bilingual reviewers to A and B under
   `eval/work/blind-v1-screened/`. Give each a private offline copy of
   their own packet and [REVIEW.md](REVIEW.md) only. Start with one row
   each. Keep the originals blank. Withhold repository access, this page, manifest,
   queries, strata, predictions, prior grades and the other packet.
   The general labelling guide contains scored examples and a different
   non-job convention. Do not distribute it or use `npm run review`.
3. Before opening answers, record the sample size, planned analysis and
   acceptance margins. Check each returned file against its issued IDs,
   never by row number. Require no duplicates or extras and evidence per
   completed row. Require `non_job=yes` with an empty
   grade or `non_job=no` with an integer 0–3. Preserve independent answers,
   reviewer pseudonyms and dates privately.
4. Keep a 76-case return pending. The frozen analysis requires both
   reviewers to cover all 80 IDs independently. If any holds cannot be
   released unchanged, agree a new version and analysis plan first.
   Count non-job disagreements separately. Compute raw agreement, ordinal
   weighted kappa and binary disagreement on jointly rated jobs before
   adjudication. Have a third blind reviewer resolve grade and non-job
   conflicts in a separate record.
   Freeze the adjudicated set and exclude confirmed non-jobs from scoring.
5. Only then run the pinned engines with the profile query and level,
   identical listing inputs and neutral logistics. No Gemini calls. Report
   all strata and failures, threshold 50 vs grade ≥ 2, paired CV bootstrap
   and per-CV ranking. Never pool this panel with LLM references. Eight
   CVs cannot establish launch readiness. Keep V2.1 frozen. If results guide
   later development, retire the panel from independent testing.

The historical runners do not score this pilot. A future run needs a
separate input export with only scoring fields and opaque join keys,
no grades or strata, and a separate evaluation step after predictions
are sealed. No pilot scores, agreement statistics or decisions are available.

## Real Turkish listing study, planned separately

**Local coverage now.** Neither retained source snapshot contributed a
`tr` tag to the combined pool. All 80 pilot listings are tagged `en`.
Turkish CVs against these jobs can test cross-language review once humans
participate. A provider tag alone does not verify the body language.
From the repository root, existing offline examples can be checked with
`node_modules/.bin/vitest run --no-cache src/lib/jobs/match-v2.test.ts src/lib/jobs/match-v21.test.ts`.
They cover Turkish spelling, role and seniority terms, required versus
preferred evidence and reporting duties. Prior-work dates still use
English month names. These checks establish no Turkish-market accuracy.

**Pending real inputs and people.** Turkish-body precision, recall,
ranking and agreement need authentic listings and independent Turkish
speakers to verify language, assess fit and adjudicate. The following
design is a proposal. No jobs were fetched or generated for it.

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
