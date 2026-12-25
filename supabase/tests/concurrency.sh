#!/bin/sh
# Only against an isolated synthetic cluster initialized by phase1-setup.sql.
set -eu
unset PGHOSTADDR PGSERVICE
case "${PGHOST:-}" in /private/tmp/applypilot-phase1.*/|/private/tmp/applypilot-phase1.*|/tmp/applypilot-phase1.*) ;; *) exit 2 ;; esac
test "$PGUSER" = phase1
case "$PGDATABASE" in postgres|phase1_local*) ;; *) exit 2 ;; esac
psql -Xq -v ON_ERROR_STOP=1 -c "insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')"
for i in 1 2 3 4 5 6 7 8; do
  psql -XqAt -v ON_ERROR_STOP=1 -c "set role authenticated;
    set request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    select public.reserve_usage('analysis','$i',repeat('a',64))->>'status';" > "$PGHOST/result-$i" &
done
wait
test "$(grep -h '^reserved$' "$PGHOST"/result-* | wc -l)" -eq 3
test "$(grep -h '^monthly$' "$PGHOST"/result-* | wc -l)" -eq 5
echo "8 concurrent free requests, 3 admitted, 5 rejected"
psql -Xq -v ON_ERROR_STOP=1 -c "insert into auth.users(id) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')"
for i in 1 2 3 4 5 6 7 8; do
  psql -XqAt -v ON_ERROR_STOP=1 -c "set role authenticated;
    set request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    select public.reserve_usage('analysis','same',repeat('a',64))->>'status';" > "$PGHOST/same-$i" &
done
wait
test "$(grep -h '^reserved$' "$PGHOST"/same-* | wc -l)" -eq 1
test "$(grep -h '^pending$' "$PGHOST"/same-* | wc -l)" -eq 7
echo "8 identical keys, 1 admitted, 7 pending"

for i in 1 2 3 4 5 6 7 8; do
  psql -XqAt -v ON_ERROR_STOP=1 -c "set role service_role;
    select public.apply_stripe_event('evt_parallel','checkout.session.completed','cus_test',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','sub_test','2026-01-01T00:00:00Z',
    jsonb_build_object('plan','pro','subscription_status','active','stripe_subscription_id','sub_test',
    'billing_event_at','2026-01-02T00:00:00Z','cancel_at_period_end',false),null)->>'status';" > "$PGHOST/webhook-$i" &
done
wait
test "$(grep -h '^applied$' "$PGHOST"/webhook-* | wc -l)" -eq 1
test "$(grep -h '^duplicate$' "$PGHOST"/webhook-* | wc -l)" -eq 7
echo "8 deliveries, 1 billing write, 7 duplicates"

# Both transactions start with a live reference. The last commit must queue it.
psql -Xq -v ON_ERROR_STOP=1 -c "
  insert into storage.objects values ('resumes','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/shared.pdf');
  set role authenticated;
  set request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  insert into public.analyses(user_id,job_title,job_description,resume_file_path,fit_score,
    tailored_summary,cover_letter,model)
    select auth.uid(), i::text, 'test', auth.uid()::text || '/shared.pdf', 1,'','','mock'
    from generate_series(1,2) i;"
for i in 1 2; do
  psql -XqAt -v ON_ERROR_STOP=1 -c "begin;
    set local role authenticated;
    set local request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    delete from public.analyses where job_title = '$i';
    select pg_sleep(0.15); commit;" &
done
wait
test "$(psql -XqAt -v ON_ERROR_STOP=1 -c "select count(*) from public.pdf_cleanup
  where path='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/shared.pdf'")" -eq 1
echo "2 concurrent reference deletions, 1 cleanup entry"
