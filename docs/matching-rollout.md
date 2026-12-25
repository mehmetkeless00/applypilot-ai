# Matching rollout design

**NO-GO.** V1 remains the sole production engine. No flag, client contract
or environment change is installed by the experiment.

## Release candidate verification

On 2026-12-25, [PR #1](https://github.com/mehmetkeless00/applypilot-ai/pull/1)
was open against `main` at `863b065`. Its nine commits include the
Phase 1 usage, storage and billing changes as well as offline matching.
[GitHub Actions](https://github.com/mehmetkeless00/applypilot-ai/actions/runs/51767909939)
passed install, lint, typecheck and Vitest. GitHub reported a successful
Vercel **Preview** for that revision. This confirms the build status only.

| Local check at `863b065` | Result |
|---|---|
| ESLint and TypeScript | Both exited successfully |
| Vitest | 557 passed, 3 opt-in Gemini tests skipped |
| Python evaluation | 11 passed, including reproduction of the V2 and V2.1 reports |
| Configuration | Node matched `.nvmrc` and direct dependencies matched the lockfile. The Next.js schema accepted the config and its production header rule returned six security headers. |
| Historical scoring | Stored V1, V2 and V2.1 predictions matched across 550 pairs. No live model calls. |
| Review inputs | 80 records verified. Each screened template had 76 unchanged cases and blank response rows in its own order. Four holds remained excluded. |
| Disposable PostgreSQL 14.12 | Upgrade, transaction rollback, recovery, ownership, quota and concurrency checks passed using synthetic data. |

**568 tests passed and 3 were skipped** across the two local test runners.
The separate SQL checks are outside that count. The local dependency tree
also listed six extra platform packages. No packages were changed.

### Repeat the local checks

From the root with installed dependencies, Node 22 and Python 3.12, run
one command at a time. The single worker limits memory on an 8 GB laptop.
The Python checks work with the tracked inputs alone.

```sh
npm ls --offline --depth=0
npm run lint
npm run typecheck -- --incremental false
GEMINI_LIVE=0 npm test -- --no-cache --no-file-parallelism --maxWorkers=1 --minWorkers=1
python3 -B -m unittest discover -s eval/scripts -p 'test*.py'
```

To check configuration without starting a server, use the installed
Next.js 16.4.6 schema. This verifies the header definitions locally.
Actual responses from a running deployment were outside this check.

```sh
NODE_ENV=production node --import tsx --input-type=module <<'JS'
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
const require = createRequire(import.meta.url)
const pkg = require("./package.json")
const lock = require("./package-lock.json").packages
assert.equal(process.versions.node.split(".")[0], readFileSync(".nvmrc", "utf8").trim())
for (const group of ["dependencies", "devDependencies"]) {
  assert.deepEqual(pkg[group], lock[""][group])
  for (const name of Object.keys(pkg[group])) {
    const path = "node_modules/" + name
    assert.equal(require("./" + path + "/package.json").version, lock[path].version, name)
  }
}
const mod = await import("./next.config.ts")
const config = mod.default.default ?? mod.default
require("next/dist/server/config-schema").configSchema.parse(config)
const [rule] = await config.headers()
assert.equal(rule.source, "/(.*)")
const headers = new Map(rule.headers.map(h => [h.key, h.value]))
for (const key of ["Content-Security-Policy", "Strict-Transport-Security",
  "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy"]) {
  assert.ok(headers.get(key), key)
}
assert.match(headers.get("Content-Security-Policy"), /frame-ancestors 'none'/)
console.log("Configuration checks passed")
JS
```

With the original private snapshots, also run the two
[scoring checks](../eval/README.md#v21-development-panel) with `--check`
and the [panel verification](../eval/blind/README.md#coordinator-protocol).
Run the [SQL suite](phase-1-reliability.md#reproducing-the-sql-checks)
only in its own disposable cluster.

### Open release checks

- **Human review.** Resolve the [four holds](../eval/blind/README.md#cases-on-hold)
  privately. A partial pilot provides workflow feedback only. Independent
  reviews and blind adjudication remain pending.
- **Language coverage.** All pilot listings carry the English tag.
  [Authentic Turkish listings](../eval/blind/README.md#real-turkish-listing-study-planned-separately)
  and Turkish-speaking reviewers are still needed. Review DE/FR coverage
  and the full-text and neighbouring-role ranking regressions separately.
- **Supabase HTTP.** No isolated stack was available. Stubbed Auth and
  Storage cannot validate the [HTTP matrix](phase-1-reliability.md#minimum-local-http-check).
- **Matcher rollback.** There is no live switch to rehearse. The SQL
  transaction checks cover a different failure mode. The proposed
  [fallback and recovery tests](#local-validation-sequence) remain pending.

## Phase 2.2 preparation · 2026-12-24

Freeze **V2.1** at `177960c021f70b8722fe8a202645bec206fb8c50`
(scorer from `05edd4c`, panel and runner from `cc927a3`). Keep the rules,
tie order, November 2026 reference month, score ≥ 50 and human grade ≥ 2
fixed. No tuning on pilot feedback. Phase 3 has not started.

The [historical report](../eval/results/matching-v21.md) uses development
data with LLM labels. Both offline `--check` commands in the
[evaluation guide](../eval/README.md#v21-development-panel) reproduced the
stored V1, V2 and V2.1 predictions on 550 pairs. The separate
[blind pilot](../eval/blind/README.md) has 80 frozen cases. Four are
on hold. Use only screened copies for review. Human decisions are pending.

### Test count at the freeze

The saved evaluation reports measure matching quality. The local Vitest
cache recorded file durations and failures, including a stale file, without
individual test totals. The following local rerun at the pinned revision
establishes the two scopes. The earlier recap's original log was unavailable.

| Local command from repository root | Passed | Skipped |
|---|---:|---:|
| `GEMINI_LIVE=0 node_modules/.bin/vitest run --no-cache --reporter=dot` | 555 | 3 |
| `python3 -B -m unittest discover -s eval/scripts -p 'test*.py' -v` | 10 | 0 |
| Combined | **565** | **3** |

Vitest covered 62 passing files and one skipped live Gemini file.
Python ran five tests each in `test_matching_report.py` and `test_v21.py`.
Neither count includes real Supabase HTTP acceptance or human grades.
These totals belong to `177960c`. The subsequent local preparation adds
two Vitest cases for client overrides and one Python packet test.
The first focused run passed 39 Vitest tests and all 11 Python tests.
The [later full run](#release-candidate-verification) includes those tests.

## Current V1 safeguard

There is no active switch to reset. The route has a single V1 path.
V2.1 lacks a production `MatchResult` mapping and a tested runtime
configuration source. Keep the offline runner separate. Setting a request
field or environment variable cannot activate the candidate here.

Run the local baseline from the repository root with installed dependencies.

```sh
GEMINI_LIVE=0 node_modules/.bin/vitest run --no-cache src/app/api/jobs/search/route.test.ts src/lib/jobs/relevance.test.ts src/lib/jobs/match.test.ts
```

The mocked route checks shadow and candidate hints in the URL, headers
and body. Require V1 calls, identical response bytes, one provider search,
no forwarded control fields and no usage insert.

## Proposed server switch

Keep the switch private to the search service. A future configuration has
three explicit modes, V1, shadow and candidate, plus a pinned candidate
revision (V2.1 at the freeze above). Missing, malformed or unavailable configuration,
unknown revisions and an emergency disable all select V1. Resolve once
per request, with disable taking precedence. No browser or URL overrides.
Use a runtime configuration source with a short bounded refresh time and
a separately tested emergency disable. A build-time flag alone would need
a redeploy. Avoid adding a paid flag service.

Preserve the provider fetch, hard filters and relevance gate in
src/lib/jobs/relevance.ts. Within an equal relevance group, V1 continues
to use score then posting date. Shadow computes the candidate separately
on the same survivors, with a fixed request month and one authorized
in-memory CV. No second provider call or quota charge. Return the original
V1 response. Suppress shadow work when CV text is unavailable or over
budget. Record only aggregate latency, exceptions, fallback rate, decision
disagreement and rank displacement. No identifiers, free text, tokens,
skills, listings or per-user traces.

Before serving a candidate, specify and test the mapping to MatchResult,
including bilingual reasons, missing evidence, authorization and logistics.
V2.1 currently estimates only professional fit. Keep provider/user filters
and authorization semantics intact. Test real search ordering end to end,
including relevance ties, freshness, pagination and stable listing IDs.
Key caches by engine revision, filters and CV version or bypass the
candidate cache. Never mix engines within a page. On invalid output,
exception, timeout or unmet prerequisites return the entire V1 page.
Maintain a known-good V1 artifact and isolated cache namespace.

## Local validation sequence

1. **Available now.** Trace `src/app/api/jobs/search/route.ts` through
   `rankListings` in `relevance.ts` to V1 `scoreListing` in `match.ts`.
   The route takes the first 30 results. Use the existing mocked search
   route, relevance and match tests to check this baseline. Run the
   [isolated HTTP checks](phase-1-reliability.md#minimum-local-http-check)
   separately when the stack is available.
2. **Pending a switch implementation.** In an offline harness using fixed
   synthetic inputs, a stub provider and a controllable clock, save the
   complete V1 response. Check every fallback above and attempted client
   overrides against it. Shadow must return identical bytes, fetch once
   and add no usage. Exercise candidate ordering at the 30-result cut,
   access checks, tied scores and failures mid-page. Require whole-page
   fallback and zero exposure of another CV version's cached results.
3. **Pending rehearsal.** Agree the maximum refresh time before testing.
   Warm candidate caches locally, force disable during active requests,
   select V1 explicitly while disabled and bypass candidate caches.
   Time convergence and compare new responses with the V1 fixture.
   Keep disable asserted if any candidate work or mixed page persists.
   Simulate a stuck configuration source and repeat with the compatible
   V1 artifact. Keep only versions, timings, counts and pass/fail results.
   No switch or rollback drill has run.

## Release and reversal

Require independent blind human results, real Turkish listing validation,
DE/FR coverage, a review of full-text and neighbour regressions, satisfactory
resource bounds, all Phase 1 HTTP/RLS checks and a rollback rehearsal.
Approve acceptance margins and sample sizes before opening labels.
Only after separate authorization consider shadow, then a small sticky
account cohort and a gradual increase. Keep the assignment private and
independent of candidate characteristics. Do not enable any mode here.

Pause on an isolation or billing anomaly, incorrect hard filtering, invalid
reasons, degraded quality beyond approved margins or breached latency/error
limits. Flip emergency disable, verify all new requests use V1 within the
refresh bound, bypass candidate caches and compare saved synthetic responses
byte for byte with V1. If configuration propagation fails, restore the
known-good **Phase 1 compatible** V1 build and verify again. No database
rollback is part of an engine change. Record the version, time and reason.
