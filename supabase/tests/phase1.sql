-- Runs on synthetic tables in a disposable, freshly migrated cluster.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
set local role authenticated;
do $$
declare
  lease uuid;
  next_lease uuid;
  pdf text;
  result_id uuid;
  other_id uuid;
  resume_id uuid;
  payload jsonb := '{"job_title":"test","job_description":"test","model":"mock","output_language":"en",
   "fit_score":1,"fit_summary":"","tailored_summary":"","cover_letter":"","missing_skills":[],
   "strengths":[],"ats_keywords":[],"resume_suggestions":[]}';
begin
  assert not has_function_privilege(current_user,
    'public.apply_stripe_event(text,text,text,uuid,text,timestamptz,jsonb,text)','EXECUTE');
  assert not has_table_privilege(current_user,'public.usage_events','INSERT');
  lease := (public.reserve_usage('analysis','one',repeat('a',64))->>'token')::uuid;
  assert lease is not null;
  assert public.reserve_usage('analysis','one',repeat('a',64))->>'status' = 'pending';
  assert public.reserve_usage('analysis','one',repeat('b',64))->>'status' = 'conflict';
  perform public.finish_analysis(lease,null,null,null);
  next_lease := (public.reserve_usage('analysis','one',repeat('a',64))->>'token')::uuid;
  assert lease <> next_lease;
  assert public.finish_analysis(lease,payload,null,null) is null;
  begin
    perform public.finish_analysis(next_lease,payload || '{"fit_score":101}', 'test', 'synthetic');
    raise exception 'invalid score accepted';
  exception when check_violation then null;
  end;
  assert (select count(*) from public.resumes) = 0;
  assert (select count(*) from public.usage_events) = 0;
  pdf := public.prepare_pdf_upload();
  insert into storage.objects values('resumes',pdf);
  payload := payload || jsonb_build_object('resume_file_path',pdf,'resume_text','synthetic');
  result_id := public.finish_analysis(next_lease,payload,'test','synthetic');
  assert result_id is not null;
  assert public.finish_analysis(next_lease,payload,null,null) = result_id;
  assert public.reserve_usage('analysis','one',repeat('a',64))->>'id' = result_id::text;
  assert (select count(*) from public.usage_events) = 1;
  select a.resume_id into resume_id from public.analyses a where id = result_id;
  assert resume_id is not null;
  delete from storage.objects where name = pdf;
  assert found is false;
  lease := (public.reserve_usage('analysis','two',repeat('a',64))->>'token')::uuid;
  other_id := public.finish_analysis(lease,payload,null,null);
  assert public.delete_owned('resume',resume_id) = '{}';
  assert (select a.resume_id is null and a.resume_version_id is null and a.resume_text = 'synthetic'
          from public.analyses a where id = result_id);
  assert public.delete_owned('analysis',result_id) = '{}';
  assert public.delete_owned('analysis',other_id) = array[pdf];
  assert public.delete_owned('analysis',other_id) = array[pdf];
  assert public.reserve_usage('analysis','one',repeat('a',64))->>'status' = 'conflict';
  assert (select count(*) from public.usage_events) = 2;
  begin
    perform public.save_resume('test',null,pdf);
    raise exception 'queued file reattached';
  exception when check_violation then null;
  end;
  delete from storage.objects where name = pdf;
  assert found;
  assert public.pending_pdf_cleanup() = '{}';
  for i in 1..20 loop
    assert public.reserve_usage('import',i::text,repeat('a',64))->>'status' = 'recorded';
  end loop;
  assert public.reserve_usage('import','1',repeat('a',64))->>'status' = 'conflict';
  assert public.reserve_usage('import','21',repeat('a',64))->>'status' = 'hourly';
  perform public.reserve_usage('analysis','interrupted',repeat('a',64));
  assert public.reserve_usage('analysis','extra',repeat('a',64))->>'status' = 'monthly';
end $$;
reset role;
update public.usage_reservations set expires_at = now()-interval '1 minute' where request_key='interrupted';
do $$
begin
  assert public.reserve_usage('analysis','interrupted',repeat('a',64))->>'status' = 'reserved';
end $$;

insert into public.stripe_events(id,type) values('legacy','checkout.session.completed');
set local role service_role;
do $$
declare
  ref uuid := '11111111-1111-4111-8111-111111111111';
  ts timestamptz := '2026-01-01 00:00:00Z';
  fields jsonb := '{"plan":"pro","subscription_status":"active","stripe_subscription_id":"sub",
      "billing_event_at":"2026-01-02T00:00:00Z","cancel_at_period_end":false}';
  checkout text := 'checkout.session.completed';
  changed text := 'customer.subscription.updated';
begin
  begin
    perform public.apply_stripe_event('missing',changed,'cus',null,'sub',ts,fields,null);
    raise exception 'unmatched acknowledged' using errcode='23514';
  exception when raise_exception then null;
  end;
  assert public.apply_stripe_event('legacy',checkout,'cus',ref,'sub',ts,fields,null)->>'status' = 'applied';
  assert public.apply_stripe_event('legacy',checkout,'cus',ref,'sub',ts,fields,null)->>'status' = 'duplicate';
  assert public.apply_stripe_event('missing',changed,'cus',null,'sub',ts,fields,null)->>'status' = 'refresh';
  assert public.apply_stripe_event('missing',changed,'cus',null,'sub',ts,fields,'legacy')->>'status' = 'applied';
  assert public.apply_stripe_event('old',checkout,'cus',ref,'sub',ts,
    fields || jsonb_build_object('billing_event_at',ts,'plan','free'),null)->>'status' = 'stale';
  assert public.apply_stripe_event('other','customer.subscription.deleted','cus',null,'other',ts,
    fields || '{"stripe_subscription_id":null,"plan":"free"}',null)->>'status' = 'stale';
end $$;
reset role;
do $$
begin
  assert (select plan = 'pro' and billing_event_id = 'missing' from public.profiles where id = auth.uid());
end $$;
rollback;

begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
update public.profiles set plan = 'pro' where id = auth.uid();
insert into public.usage_events(user_id,kind,created_at)
  select auth.uid(),'analysis',date_trunc('month',now(),'UTC') - interval '1 day'
  from generate_series(1,50);
do $$
begin
  for i in 1..10 loop
    assert public.reserve_usage('analysis',i::text,repeat('b',64))->>'status' = 'reserved';
  end loop;
  assert public.reserve_usage('analysis','11',repeat('b',64))->>'status' = 'hourly';
  insert into public.usage_events(user_id,kind)
    select auth.uid(),'analysis' from generate_series(1,40);
  assert public.reserve_usage('analysis','11',repeat('b',64))->>'status' = 'monthly';
  for i in 1..60 loop
    assert public.reserve_usage('export',i::text,repeat('a',64))->>'status' = 'recorded';
  end loop;
  assert public.reserve_usage('export','61',repeat('a',64))->>'status' = 'hourly';
end $$;
rollback;

-- Force errors at the last write. Earlier writes must roll back with it.
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
create function pg_temp.fail_ledger() returns trigger language plpgsql as $$
begin
  raise exception 'synthetic write failure' using errcode='P1001';
end $$;
create trigger fail_usage before insert on public.usage_events
  for each row execute function pg_temp.fail_ledger();
create trigger fail_event before insert on public.stripe_events
  for each row execute function pg_temp.fail_ledger();
do $$
declare
  lease uuid;
  payload jsonb := '{"job_title":"test","job_description":"test","model":"mock","output_language":"en",
   "fit_score":1,"fit_summary":"","tailored_summary":"","cover_letter":"","missing_skills":[],
   "strengths":[],"ats_keywords":[],"resume_suggestions":[]}';
begin
  lease := (public.reserve_usage('analysis','ledger',repeat('f',64))->>'token')::uuid;
  begin
    perform public.finish_analysis(lease,payload,'test','synthetic');
    raise exception 'usage failure ignored';
  exception when sqlstate 'P1001' then null;
  end;
  assert not exists (select 1 from public.analyses where user_id = auth.uid());
  assert not exists (select 1 from public.resumes where user_id = auth.uid());
  assert public.reserve_usage('analysis','ledger',repeat('f',64))->>'status' = 'pending';
  begin
    perform public.apply_stripe_event('evt_failed','checkout.session.completed','cus_failed',
      auth.uid(),'sub',now(),'{"plan":"pro","subscription_status":"active","stripe_subscription_id":"sub",
      "billing_event_at":"2026-01-02T00:00:00Z","cancel_at_period_end":false}',null);
    raise exception 'event failure ignored';
  exception when sqlstate 'P1001' then null;
  end;
  assert (select plan = 'free' and stripe_customer_id is null from public.profiles where id = auth.uid());
  assert not exists (select 1 from public.stripe_events where id = 'evt_failed');
end $$;
rollback;
