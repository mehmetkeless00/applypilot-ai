begin;

-- A lease is private, even to its owner. Only its first caller gets the
-- random token. Retrying after expiry replaces the token and fences old work.
create table public.usage_reservations (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('analysis','import','export')),
  request_key text not null check (length(request_key) between 1 and 128),
  fingerprint text not null check (length(fingerprint) = 64),
  token uuid not null unique default gen_random_uuid(),
  started_at timestamptz not null,
  expires_at timestamptz,
  completed boolean not null default false,
  analysis_id uuid references public.analyses(id) on delete set null,
  primary key (user_id,kind,request_key)
);
alter table public.usage_reservations enable row level security;
revoke all on public.usage_reservations from public, anon, authenticated;
create index usage_pending on public.usage_reservations(user_id,expires_at) where not completed;
create index usage_analysis on public.usage_reservations(analysis_id) where analysis_id is not null;
revoke insert on public.usage_events from public, anon, authenticated;

-- Keep the UI in plans.ts in sync. No caller-supplied plan, user, count or clock.
create function public.reserve_usage(p_kind text, p_key text, p_fingerprint text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  tier text;
  stamp timestamptz;
  month_start timestamptz;
  prior public.usage_reservations;
  monthly int;
  hourly int;
  lease uuid;
begin
  select plan into strict tier from public.profiles where id = owner_id for update;
  stamp := clock_timestamp();
  month_start := date_trunc('month',stamp,'UTC');
  select * into prior from public.usage_reservations
    where user_id = owner_id and kind = p_kind and request_key = p_key;
  if found then
    if prior.fingerprint is distinct from p_fingerprint then
      return '{"status":"conflict"}';
    elsif prior.completed then
      if prior.analysis_id is null then return '{"status":"conflict"}'; end if;
      return jsonb_build_object('status','replay','id',prior.analysis_id);
    elsif prior.expires_at > stamp then
      return '{"status":"pending"}';
    end if;
  end if;

  select count(*) filter(where ts >= month_start),
         count(*) filter(where ts >= stamp - interval '1 hour')
    into monthly, hourly from (
      select created_at as ts from public.usage_events
        where user_id = owner_id and kind = p_kind
          and created_at >= least(month_start,stamp - interval '1 hour')
      union all
      select started_at from public.usage_reservations
        where user_id = owner_id and kind = p_kind and not completed and expires_at > stamp
    ) usage_rows;
  if p_kind = 'analysis' and monthly >= (case tier when 'pro' then 50 else 3 end) then
    return jsonb_build_object('status','monthly','plan',tier);
  end if;
  if hourly >= (case p_kind when 'analysis' then 10 when 'import' then 20 when 'export' then 60 end) then
    return '{"status":"hourly"}';
  end if;

  insert into public.usage_reservations(user_id,kind,request_key,fingerprint,started_at,expires_at,completed)
    values(owner_id,p_kind,p_key,p_fingerprint,stamp,
           case when p_kind = 'analysis' then stamp + interval '10 minutes' end,
           p_kind <> 'analysis')
    on conflict(user_id,kind,request_key) do update
      set token = excluded.token, started_at = excluded.started_at, expires_at = excluded.expires_at
    returning token into lease;
  if p_kind <> 'analysis' then
    -- Imports and exports count attempts, including failed work.
    insert into public.usage_events(user_id,kind,created_at) values(owner_id,p_kind,stamp);
    return '{"status":"recorded"}';
  end if;
  return jsonb_build_object('status','reserved','token',lease);
end $$;

-- Both standalone saves and optional inline saves create the pair atomically.
create function public.save_resume(p_title text, p_content text, p_path text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  rid uuid;
  vid uuid;
begin
  insert into public.resumes(user_id,title) values(auth.uid(),p_title) returning id into rid;
  insert into public.resume_versions(user_id,resume_id,version,content,file_path,source)
    values(auth.uid(),rid,1,p_content,p_path,case when p_path is null then 'paste' else 'pdf' end)
    returning id into vid;
  return jsonb_build_object('resumeId',rid,'versionId',vid);
end $$;

-- Null payload releases only this attempt. A lost response after commit
-- cannot refund a completed analysis. The append-only ledger keeps its ID.
create function public.finish_analysis(p_token uuid, p_analysis jsonb, p_title text, p_content text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  reservation public.usage_reservations;
  a public.analyses;
  saved jsonb;
  result_id uuid;
begin
  perform 1 from public.profiles where id = owner_id for update;
  select * into reservation from public.usage_reservations
    where token = p_token and user_id = owner_id and kind = 'analysis' for update;
  if not found then return null; end if;
  if reservation.completed then return reservation.analysis_id; end if;
  if p_analysis is null then
    update public.usage_reservations set expires_at = clock_timestamp() where token = p_token;
    return null;
  end if;
  if reservation.expires_at <= clock_timestamp() then return null; end if;
  a := jsonb_populate_record(null::public.analyses,p_analysis);
  if p_title is not null then
    saved := public.save_resume(p_title,p_content,a.resume_file_path);
    a.resume_id := (saved->>'resumeId')::uuid;
    a.resume_version_id := (saved->>'versionId')::uuid;
  end if;
  insert into public.analyses(user_id,job_title,company,job_description,resume_text,
      resume_file_path,resume_id,resume_version_id,rescored_from,output_language,
      fit_score,fit_summary,missing_skills,strengths,tailored_summary,cover_letter,
      ats_keywords,resume_suggestions,model)
    values(owner_id,a.job_title,a.company,a.job_description,a.resume_text,
      a.resume_file_path,a.resume_id,a.resume_version_id,a.rescored_from,a.output_language,
      a.fit_score,a.fit_summary,a.missing_skills,a.strengths,a.tailored_summary,a.cover_letter,
      a.ats_keywords,a.resume_suggestions,a.model)
    returning id into result_id;
  insert into public.usage_events(id,user_id,kind,created_at)
    values(p_token,owner_id,'analysis',reservation.started_at);
  update public.usage_reservations set completed = true, analysis_id = result_id, expires_at = null
    where token = p_token;
  return result_id;
end $$;

revoke all on function public.reserve_usage(text,text,text), public.save_resume(text,text,text),
  public.finish_analysis(uuid,jsonb,text,text) from public, anon;
grant execute on function public.reserve_usage(text,text,text), public.save_resume(text,text,text),
  public.finish_analysis(uuid,jsonb,text,text) to authenticated;
commit;
