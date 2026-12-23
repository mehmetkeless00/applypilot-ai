# Matching rollout design

**NO-GO.** V1 remains the sole production engine. No flag, client contract
or environment change is installed by the experiment.

## Proposed server switch

Keep the switch private to the search service. A future configuration has
three explicit modes, V1, shadow and candidate, plus a pinned candidate
revision (V2 or V2.1). Missing, malformed or unavailable configuration,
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
