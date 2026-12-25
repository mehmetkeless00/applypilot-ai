begin;
-- Legacy 0008 claims are ambiguous. Reconcile on redelivery, with the same
-- ordering checks. New rows only become visible with their final outcome.
alter table public.stripe_events add column outcome text check(outcome in ('applied','stale'));
alter table public.profiles
  add column billing_event_id text,
  add column billing_subscription_key text,
  add column billing_subscription_created timestamptz;

create function public.apply_stripe_event(
  p_id text, p_type text, p_customer text, p_reference uuid,
  p_subscription text, p_sub_created timestamptz, p_fields jsonb, p_refreshed_after text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile public.profiles;
  incoming public.profiles;
  current_sub text;
  outcome_value text := 'applied';
begin
  perform pg_advisory_xact_lock(hashtextextended(p_id,1));
  if exists (select 1 from public.stripe_events where id = p_id and outcome is not null)
    then return '{"status":"duplicate"}'; end if;

  select * into profile from public.profiles where stripe_customer_id = p_customer for update;
  if not found and p_type = 'checkout.session.completed' and p_reference is not null then
    select * into profile from public.profiles where id = p_reference
      and (stripe_customer_id is null or stripe_customer_id = p_customer) for update;
  end if;
  if profile.id is null or (p_reference is not null and profile.id <> p_reference) then
    raise exception 'Unmatched Stripe customer';
  end if;
  incoming := jsonb_populate_record(null::public.profiles,p_fields);
  current_sub := coalesce(profile.billing_subscription_key,profile.stripe_subscription_id);
  if incoming.billing_event_at is null or p_customer is null or p_subscription is null
    or (incoming.stripe_subscription_id is distinct from p_subscription
        and p_type <> 'customer.subscription.deleted') then
    raise exception 'Incomplete billing event';
  end if;

  -- A replacement's update can arrive before its creation. Keep it
  -- retryable until checkout/creation has established the new identity.
  if current_sub <> p_subscription
    and p_sub_created > coalesce(profile.billing_subscription_created,profile.billing_event_at)
    and p_type not in ('checkout.session.completed','customer.subscription.created') then
    return '{"status":"retry"}';
  end if;

  if (profile.billing_event_at > incoming.billing_event_at
      and (current_sub is null or current_sub = p_subscription
           or profile.billing_subscription_created is null))
    or (current_sub = p_subscription and profile.subscription_status = 'canceled'
        and (p_type <> 'customer.subscription.deleted' or profile.stripe_subscription_id is null))
    or (current_sub <> p_subscription and (
      p_type not in ('checkout.session.completed','customer.subscription.created')
      or p_sub_created is null or p_sub_created <= profile.billing_subscription_created
      or (profile.billing_subscription_created is null and p_sub_created < profile.billing_event_at)
    )) then
    outcome_value := 'stale';
  elsif profile.billing_event_at = incoming.billing_event_at
    and p_type <> 'customer.subscription.deleted'
    and p_refreshed_after is distinct from coalesce(profile.billing_event_id,'legacy') then
    -- Stripe timestamps have second precision. Refresh outside the lock,
    -- then compare the observed event ID again before committing.
    return jsonb_build_object('status','refresh','after',coalesce(profile.billing_event_id,'legacy'));
  else
    update public.profiles set
      stripe_customer_id = p_customer,
      stripe_subscription_id = incoming.stripe_subscription_id,
      subscription_status = incoming.subscription_status,
      stripe_price_id = incoming.stripe_price_id,
      current_period_start = incoming.current_period_start,
      current_period_end = incoming.current_period_end,
      cancel_at_period_end = incoming.cancel_at_period_end,
      plan = incoming.plan,
      billing_event_at = incoming.billing_event_at,
      billing_event_id = p_id,
      billing_subscription_key = p_subscription,
      billing_subscription_created = p_sub_created
      where id = profile.id;
  end if;
  insert into public.stripe_events(id,type,outcome) values(p_id,p_type,outcome_value)
    on conflict(id) do update set outcome = excluded.outcome;
  return jsonb_build_object('status',outcome_value);
end $$;

revoke all on function public.apply_stripe_event(text,text,text,uuid,text,timestamptz,jsonb,text)
  from public,anon,authenticated;
grant execute on function public.apply_stripe_event(text,text,text,uuid,text,timestamptz,jsonb,text)
  to service_role;
commit;
