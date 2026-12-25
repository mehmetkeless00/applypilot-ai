# Reliability, data integrity and billing safety

## API behaviour

Analysis, job analysis, re-score and language regeneration reserve an analysis
slot before invoking the model. A profile row lock serializes admission and
completion per account. No lock spans a model or Storage request. UTC calendar
months allow 3 Free or 50 Pro analyses. The rolling hour allows 10 analyses,
20 import attempts and 60 export attempts. Keep the SQL limits and
`src/lib/billing/plans.ts` aligned when changing plans.

Send an opaque `Idempotency-Key` of 1–128 printable ASCII characters without
spaces. Use a new key for each intentional operation. The key is scoped by
authenticated user and operation kind. The app hashes the key and validated
request data. Keep the same input on retries. Missing keys generate independent
operations for legacy clients. For one hour after submission, a retry with the same path and body
can reuse a key in the same browser tab. Session storage holds a digest,
random key and expiry. The client retains the key after a network failure,
HTTP 409, a server error or a success response missing its result ID.
Other responses clear the entry. Expired
entries are replaced on reuse or discarded at tab close. With storage
disabled, only in-memory recovery is available. A newly uploaded PDF has a
new path and is a new request.

* A completed analysis returns its existing ID. Pending work, changed inputs
  under the same key and replays of deleted results return 409. A completed
  import or export also returns 409 on replay. No output files are cached.
* 402 indicates monthly exhaustion, 429 indicates hourly exhaustion and 503
  indicates unverifiable quota. Usage displays show committed events only.
  Pending leases can temporarily reduce available capacity.
* Analysis failure releases the lease. Interrupted attempts expire logically
  after 10 minutes, twice the route duration. A retry gets a fresh token.
  A late worker cannot spend that token. The successful analysis, optional
  inline library save and ledger entry commit together at the original
  admission time. A failed analysis no longer leaves a new library entry.
  External inference may already have run before an interruption. Exactly-once
  provider execution cannot be guaranteed.
* Attempts on the import and export routes are billed to their rate limit
  immediately. Deleting an analysis never refunds its usage.

## Data lifecycle

Deleting a library resume cascades to its versions. Foreign keys on historical
analyses become null. Snapshots of text, PDF references, suggestions, job data
and generated outputs may survive until each corresponding analysis is
deleted. Saved versions can also contain applied suggestions after their source
analysis is deleted. The ledger retains usage, timestamps and opaque identifiers.
The reservation table retains request hashes for replay prevention. It has no
raw CV payload. Monitor its size. No historical rows are purged by this change.

A draft path is registered before uploading a PDF. The first successful
reference consumes the draft. Unattached drafts qualify for cleanup after 24
hours. New file references must be owned, exist in the bucket and have a
canonical flat PDF path. Insert and last-reference deletion serialize by path.
Deleting the last reference across both tables queues Storage work atomically.
A restrictive Storage policy blocks direct removal of attached files.

The app uses the authenticated Storage API to remove up to 50 paths, then
checks object metadata again. Failed batches rotate behind untried paths. Only absence clears the queue. An interrupted
operation can be retried from the dashboard or on the next deletion. There is
no background worker. Run additional batches if the notice remains. Investigate
long-lived failures, including RLS errors, using counts and timestamps only.
Never delete from Storage metadata directly. Legacy malformed paths, objects
uploaded outside the app, previously orphaned files, and cleanup after account
closure require separate operator review. Account deletion procedures must
resolve Storage objects and the owner's cleanup entries before removing access.

## Webhook reconciliation

The route verifies the raw signature and uses the service role only for the
billing transaction. A checkout or subscription invoice is resolved against
its subscription, with matching customer and subscription IDs. One-off
invoices cannot change access. A failed subscription payment uses the actual
subscription status, including the existing past-due grace period.

The transaction locks the event ID and owning profile, then writes the state
and event outcome together. Duplicate or stale events return 200. An unmatched
customer, conflicting reference, transient failure or unresolved ordering race
returns 500 for redelivery. Checkout can link an unlinked profile using its
server-supplied reference. Subscription timestamps, terminal cancellation and
the current subscription key guard against stale deliveries. An equal event
timestamp can require a fresh subscription read and a second guarded write.
A different subscription can take over only through creation or checkout.
An update for a provably newer subscription arriving first remains retryable.
Accounts with simultaneous subscriptions or ambiguous legacy data need review.
Repeated checkout or invoice delivery may repeat a read before deduplication.

The pre-0013 ledger cannot distinguish an interrupted claim from a successful
one. Rows with null outcome are reconciled on redelivery. They are never
blanket-replayed. Review ambiguous historical events separately. Monitor
non-2xx deliveries and stale outcomes without storing webhook bodies.

## Manual rollout

1. Confirm the existing schema through 0010, database backups, the expected
   roles and Storage policies. Review legacy owner mismatches and nonstandard
   paths using aggregate counts. Confirm that the SQL owner can read
   `storage.objects`. Review both privacy translations and the retention policy.
2. Rehearse with isolated synthetic data. Pause analysis, imports, exports,
   file writes/deletions, checkout and webhook processing during cutover.
   Return retryable errors for webhook deliveries during maintenance. Drain
   in-flight work. Old code can miss ledger writes once direct insert is revoked.
3. An authorized operator runs **0011_atomic_usage.sql**, **0012_resume_lifecycle.sql**
   and **0013_atomic_stripe.sql** manually in numeric order in the target
   Supabase SQL editor. Each file is transactional. Application deployment
   does not apply SQL. Verify PostgREST sees the new RPC signatures and check
   execution grants. Only service_role should have application access to
   apply_stripe_event. No new environment variable or billing setting is needed.
4. Release the application build compatible with migrations 0011–0013,
   keeping the V1 matcher active. Verify synthetic account isolation, draft
   upload, shared-file deletion, partial Storage failure, quota rejection and
   mocked webhook redelivery in a non-production environment. Resume traffic
   after verification. Review any missed deliveries through the approved
   billing recovery process.

## Rollback

Keep writes paused. If a migration fails, roll back its open transaction and
check which prior files committed. Prefer fixing forward with the new tables
and ledgers intact. For an application rollback, disable affected writes,
restore the previous application, and keep new RPCs, queue, ledgers and guards
intact while troubleshooting. The old build cannot safely resume these writes
without a compatibility patch. In particular, its direct usage insert needs
the old authenticated table grant, its file actions lack coordinated cleanup,
and its webhook treats every event row as completed. Do not restore these
unsafe behaviours under load. Reconcile outstanding leases, cleanup entries
and webhook outcomes before reopening. Never drop the new tables or restore
an old data snapshot over newer user activity.

## Reproducing the SQL checks

Use a fresh local PostgreSQL cluster with a private socket and no TCP listener.
These fixtures create mock roles and schemas. Never point them at an existing
database. The shell script below runs from the repository root with local
PostgreSQL tools installed. The temporary cluster contains only synthetic data.

```sh
set -eu
work=$(mktemp -d /tmp/applypilot-phase1.XXXXXX)
export PGHOST="$work" PGUSER=phase1 PGDATABASE=postgres
unset PGSERVICE PGHOSTADDR PGPASSWORD PGPORT
initdb -U phase1 --no-locale -E UTF8 -D "$work/pg" --auth-local=trust --auth-host=reject
pg_ctl -D "$work/pg" -l "$work/log" -o "-c listen_addresses='' -k $work -c shared_buffers=16MB" start
trap 'pg_ctl -D "$work/pg" stop' EXIT
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/phase1-setup.sql
for file in supabase/migrations/000*.sql supabase/migrations/0010*.sql; do
  psql -X -v ON_ERROR_STOP=1 -f "$file"
done
sh supabase/tests/upgrade.sh
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/recovery.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/ownership.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/phase1.sql
sh supabase/tests/concurrency.sh
```

These tests exercise PostgreSQL transactions and RLS with stubbed Auth and
Storage metadata. The Vitest routes mock external services. Neither suite
covers hosted Supabase, the Storage HTTP service or real payment processing.

On 2026-12-25, the local PostgreSQL 14.12 run passed the upgrade and
transaction rollback checks for 0011–0013, recovery, ownership and
`phase1.sql`. Eight distinct requests admitted three and rejected five.
Eight identical keys admitted one and left seven pending. Eight simulated
deliveries produced one billing write. Two concurrent reference deletions
queued one cleanup. The private test cluster was stopped and discarded.

## Local Supabase acceptance procedure before cutover

This is an outstanding integration gate. The PostgreSQL fixtures above replace
Auth and Storage with stubs. **Never run phase1-setup.sql in Supabase.**
Do not infer HTTP behaviour from the database tests. For the first pass,
see the [minimum local HTTP check](#minimum-local-http-check).

1. A test operator provisions a new disposable, unlinked, network-isolated
   local Supabase stack with the intended Auth, Storage, PostgREST and
   PostgreSQL versions. Use cached images only, local mail capture, disabled
   external integrations and no production configuration. Record image
   versions and migration checksums. Allow only loopback clients and internal
   container traffic. Stop if the API host is not a literal loopback address,
   the database is shared, external redirects are enabled, or any user,
   bucket or application data preexists. Use only ephemeral local credentials.
   Keep tokens, bodies, paths and keys out of logs.
2. Exercise two fresh environments. Install 0001–0013 in order for a clean
   install. Separately install 0001–0010, create two synthetic accounts and
   seed a legacy analysis, a shared PDF and a legacy stripe_events row.
   Verify its outcome is null after 0013. Record counts. Apply
   0011, 0012 and 0013 once each using the local database owner. Respect
   each file's BEGIN/COMMIT. Check counts, RLS, triggers, policies and
   grants after each file. Rehearse an aborted transaction before each
   commit in another disposable copy. Never rerun a committed file.
3. Use the local anonymous API key and separate non-persistent sessions for
   A and B. Sign up through Auth using unique example.test addresses,
   confirm locally, sign in and verify each JWT returns only its own
   automatically created Free profile. Refresh the session and repeat.
   Also test no session and an expired token. Never substitute an admin
   client for an end user. For REST calls send the local API key and the
   user's bearer token. Confirm the correct tenant from returned data,
   including after an HTTP 200 or 204 with zero affected rows.
4. Inspect the local PostgREST schema cache after migration. If needed,
   request a schema reload locally and retry. POST JSON to
   /rest/v1/rpc/<function> using the argument names below. Missing RPCs,
   ambiguous signatures or unintended grants block release.

| Check | Expected observations |
|---|---|
| Authenticated A calls reserve_usage with p_kind analysis, p_key and 64-character p_fingerprint | Eight simultaneous distinct keys on an unused Free account yield three reserved and five monthly. With a fresh account and one key, expect one reserved and seven pending. A changed fingerprint conflicts. B can independently reserve the same key. |
| finish_analysis with p_token, p_analysis, p_title and p_content | Use the synthetic JSON in supabase/tests/phase1.sql. A null analysis releases the slot. After a real ten-minute wait an expired lease can be replaced. Neither the old token nor B can finalize A's lease. An invalid score rolls back all three writes. A lost successful response followed by retry yields one ID and one ledger row. |
| REST access attempts as A, B and anonymous | No cross-owner profiles, analyses, versions, cleanup or ledger records. No direct reservation access, ledger insert, plan update or Stripe RPC. Reject cross-owner version, PDF and lineage references. Check both HTTP errors and persisted counts. |
| Storage upload and download | Call prepare_pdf_upload with no arguments. A uploads a generated small PDF to the returned path in private bucket resumes with upsert off. B cannot list, read, overwrite or delete it. A cannot attach a missing file or another owner's path. |
| Shared file and retention | A calls save_resume(p_title,p_content,p_path) and links an analysis to the same PDF. Storage remove while attached must leave the object downloadable. delete_owned(p_kind,p_id) on the resume preserves the analysis and file. Reverse order in a separate fixture. Last removal queues exactly once. |
| Interrupted cleanup | Stop before Storage remove, then retry pending_pdf_cleanup as A. Simulate a failed remove and a lost success response separately. Confirm absence via Storage and poll the RPC again. Only confirmed absence clears the queue. Use 51 paths to verify rotation. A fresh unattached draft must survive until 24 h, then qualify. |
| Mock billing | In this isolated stack only, exercise apply_stripe_event with a local service role and synthetic event arguments from supabase/tests. Concurrent duplicates apply once. A stale delivery cannot overwrite newer state. Equal timestamps can require refresh and a guarded retry. Keep provider reads and signatures mocked in route tests. |

Collect only status codes, aggregate counts, timing and assertions. Treat a
single isolation failure, missing object, incorrect quota, stale access grant
or unrecovered queue as a stop condition. Keep writes paused, use the rollback
section above and repeat with a fresh fixture after correction. Preserve a
record of passing checks and the matched application SHA before manual
authorization. No script here installs a stack, changes billing settings,
contacts providers or applies a remote migration.

### Minimum local HTTP check

**Pending at the Phase 2.2 checkpoint.** The repository has SQL and shell
fixtures and mocked route tests. It has no local Supabase stack definition
or HTTP test runner. No stack, database or provider was contacted.

**Local preflight repeated on 2026-12-25.** Docker, Colima, `psql` and the
Supabase JS clients were present. No configured local Docker socket was
available, no listener was visible on the default local ports 54321/54322,
and the Supabase CLI, PostgREST, GoTrue and Storage API executables were
absent from PATH. Cached images could not be verified. No isolated stack
was available for HTTP tests. A standalone PostgreSQL instance is unsuitable.

Before retrying, check free space and inspect Docker context metadata
locally. Only inspect running containers and cached image versions via
a verified local Unix socket. Never fall back to the selected context,
start a download or probe an unidentified listener. Confirm that Auth,
PostgREST, Storage and PostgreSQL all belong to the same disposable
environment. A CLI alone or open ports do not establish isolation.

1. Apply the isolation checks in step 1 above **before connecting**. Use
   a clean environment outside the app with no inherited credentials,
   project link or `.env.local`. Pin both API and database endpoints to
   the disposable stack's literal loopback addresses and ports. Disable
   redirects, proxies and outbound traffic. Stop if cached components,
   endpoint ownership or isolation cannot be verified. Never use a
   default PostgreSQL socket, a remote fallback or a download.
2. Begin with the clean install through 0013 and the Auth and schema
   checks in steps 3–4. Use direct local HTTP calls with separate A/B
   sessions. Verify A sees its own profile and cannot read B's, and an
   anonymous request sees neither. Check the stored state after each probe.
3. Reserve one analysis as A. Require `reserved`, then `pending` on
   repeating the key and fingerprint. B's attempt to finish A's token
   must return null with zero writes. Finish as A with the existing
   SQL fixture's synthetic payload. Repeat `finish_analysis` with the
   same token and verify the same ID. Repeating `reserve_usage` must now
   return `replay` with that ID. Require one analysis and one usage
   event. Never call an AI endpoint.
4. As A, prepare, upload and attach one small test PDF via `save_resume`.
   Verify B cannot download or remove it and A can still download it.
   Delete the sole reference with `delete_owned`, remove the queued object
   via Storage and confirm `pending_pdf_cleanup` clears it after absence.
   Verify ordinary users cannot execute `apply_stripe_event`.

Stop on any mismatch. Keep only the aggregate evidence described above
and discard the isolated fixture. Before acceptance, repeat the full
matrix on fresh clean and upgrade fixtures, including aborted migrations,
concurrency, expiry, shared files, cleanup recovery and local synthetic
billing RPCs. Keep Stripe fully mocked. A short pass leaves these gates open.
