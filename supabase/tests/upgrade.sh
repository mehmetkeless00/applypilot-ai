#!/bin/sh
# Invoke after 0010 in a fresh test cluster only.
set -eu
case "${PGHOST:-}" in /private/tmp/applypilot-phase1.*|/tmp/applypilot-phase1.*) ;; *) exit 2 ;; esac
test "$PGUSER" = phase1
unset PGHOSTADDR PGSERVICE
run_sql() { psql -Xq -v ON_ERROR_STOP=1 "$@"; }
run_sql <<'SQL'
insert into auth.users(id) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
insert into public.analyses(user_id,job_title,job_description,fit_score,tailored_summary,cover_letter,model)
  values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','synthetic','test',1,'','','legacy');
insert into public.stripe_events(id,type) values ('pre_upgrade','customer.subscription.updated');
SQL

# Rehearse transactional rollback of each file before committing it locally.
for migration in supabase/migrations/001[123]_*.sql; do
  test "$(grep -c '^commit;$' "$migration")" = 1
  sed 's/^commit;$/rollback;/' "$migration" | run_sql
  case "$migration" in
    *0011*) run_sql -c "do \$\$ begin assert to_regclass('public.usage_reservations') is null;
      assert has_table_privilege('authenticated','public.usage_events','INSERT'); end \$\$;" ;;
    *0012*) run_sql -c "do \$\$ begin assert to_regclass('public.pdf_cleanup') is null; end \$\$;" ;;
    *0013*) run_sql -c "do \$\$ begin assert not exists(select 1 from information_schema.columns
      where table_schema='public' and table_name='stripe_events' and column_name='outcome'); end \$\$;" ;;
  esac
  run_sql -f "$migration"
done
run_sql <<'SQL'
do $$
begin
  assert exists(select 1 from public.analyses where model='legacy' and resume_id is null);
  assert exists(select 1 from public.stripe_events where id='pre_upgrade' and outcome is null);
  assert not has_function_privilege('anon','public.reserve_usage(text,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.pending_pdf_cleanup()','EXECUTE');
  assert not has_table_privilege('authenticated','public.usage_reservations','SELECT');
end $$;
SQL
echo "0011-0013 transactional rollback, upgrade and legacy checks passed"
