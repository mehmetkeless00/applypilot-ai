-- Additional regression checks, disposable database only.
begin;
insert into auth.users(id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local request.jwt.claim.sub = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
do $$
declare
  first_token uuid;
  replacement uuid;
begin
  first_token := (public.reserve_usage('analysis','expired',repeat('a',64))->>'token')::uuid;
  update public.usage_reservations set expires_at = clock_timestamp() where token = first_token;
  assert public.finish_analysis(first_token,'{}',null,null) is null;
  replacement := (public.reserve_usage('analysis','expired',repeat('a',64))->>'token')::uuid;
  assert replacement <> first_token;
  perform public.finish_analysis(first_token,null,null,null);
  assert public.reserve_usage('analysis','expired',repeat('a',64))->>'status' = 'pending';
  assert not exists(select 1 from public.usage_events where user_id = auth.uid());
end $$;
rollback;

-- A permanently failing batch must not starve every later path.
begin;
insert into auth.users(id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local request.jwt.claim.sub = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
insert into public.pdf_cleanup(path,user_id,ready_at)
  select auth.uid()::text || '/' || i || '.pdf',auth.uid(),now()-interval '1 hour'
  from generate_series(1,51) i;
insert into storage.objects(bucket_id,name)
  select 'resumes',path from public.pdf_cleanup where user_id=auth.uid();
set local role authenticated;
do $$
declare
  batch text[] := public.pending_pdf_cleanup();
  retry text[] := public.pending_pdf_cleanup();
begin
  assert cardinality(batch) = 50;
  assert not (batch @> retry), 'failed head batch starves remaining files';
  delete from storage.objects where name = batch[1] and bucket_id = 'resumes';
  assert not (batch[1] = any(public.pending_pdf_cleanup()));
  assert (select count(*) from public.pdf_cleanup) = 50;
end $$;
rollback;

-- Replacement subscription updates must not be permanently acknowledged
-- before the event establishing that subscription has arrived.
begin;
insert into auth.users(id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local request.jwt.claim.sub = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
do $$
declare
  fields jsonb := '{"plan":"pro","subscription_status":"active","stripe_subscription_id":"old",
    "billing_event_at":"2026-01-01T00:00:00Z","cancel_at_period_end":false}';
  created jsonb := fields || '{"stripe_subscription_id":"new","billing_event_at":"2026-02-01T00:00:00Z"}';
  changed jsonb := created || '{"plan":"free","subscription_status":"unpaid","billing_event_at":"2026-02-02T00:00:00Z"}';
  ts timestamptz := '2026-02-01T00:00:00Z';
begin
  perform public.apply_stripe_event('start','checkout.session.completed','cus_r',auth.uid(),'old',ts-interval '31 days',fields,null);
  assert public.apply_stripe_event('update','customer.subscription.updated','cus_r',null,'new',ts,changed,null)->>'status' = 'retry',
    'new subscription update silently lost';
  assert not exists(select 1 from public.stripe_events where id='update');
  assert public.apply_stripe_event('create','customer.subscription.created','cus_r',null,'new',ts,created,null)->>'status'='applied';
  assert public.apply_stripe_event('update','customer.subscription.updated','cus_r',null,'new',ts,changed,null)->>'status'='applied';
  assert (select plan='free' from public.profiles where id=auth.uid());
end $$;
rollback;
