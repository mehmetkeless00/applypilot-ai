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
random key and expiry. An acknowledged response clears the entry. Expired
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
4. Release the matching app version. Verify synthetic account isolation, draft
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
