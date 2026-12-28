begin;

-- A fresh upload gets a grace period. Attaching it clears the draft.
-- Deleting the last reference enqueues the path in the deleting transaction.
create table public.pdf_cleanup (
  path text primary key,
  user_id uuid not null,
  ready_at timestamptz not null,
  last_attempt timestamptz,
  check (split_part(path,'/',1) = user_id::text and path ~ '^[^/]+/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*[.]pdf$')
);
alter table public.pdf_cleanup enable row level security;
revoke all on public.pdf_cleanup from public,anon,authenticated;
grant select on public.pdf_cleanup to authenticated;
create policy "Read own cleanup queue" on public.pdf_cleanup for select to authenticated
  using (user_id = auth.uid());
create index cleanup_by_owner on public.pdf_cleanup(user_id,ready_at);
create index analyses_pdf on public.analyses(resume_file_path) where resume_file_path is not null;
create index versions_pdf on public.resume_versions(file_path) where file_path is not null;

create function public.prepare_pdf_upload() returns text
language plpgsql security definer set search_path = '' as $$
declare
  path text := auth.uid()::text || '/' || gen_random_uuid()::text || '.pdf';
begin
  insert into public.pdf_cleanup(path,user_id,ready_at) values(path,auth.uid(),clock_timestamp() + interval '24 hours');
  return path;
end $$;

-- Validate new links only. Legacy rows and ON DELETE SET NULL are untouched.
create function public.check_resume_links() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pdf text;
begin
  if new.resume_id is not null and not exists (
    select 1 from public.resumes where id = new.resume_id and user_id = new.user_id
  ) then raise check_violation using message = 'Invalid resume owner'; end if;
  if tg_table_name = 'analyses' then
    if new.resume_version_id is not null and not exists (
      select 1 from public.resume_versions where id = new.resume_version_id
        and resume_id = new.resume_id and user_id = new.user_id
    ) then raise check_violation using message = 'Invalid resume version'; end if;
    if new.rescored_from is not null and not exists (
      select 1 from public.analyses where id = new.rescored_from and user_id = new.user_id
    ) then raise check_violation using message = 'Invalid analysis owner'; end if;
    pdf := new.resume_file_path;
  else
    if new.previous_version_id is not null and not exists (
      select 1 from public.resume_versions where id = new.previous_version_id
        and resume_id = new.resume_id and user_id = new.user_id
    ) then raise check_violation using message = 'Invalid previous version'; end if;
    if new.source_analysis_id is not null and not exists (
      select 1 from public.analyses where id = new.source_analysis_id
        and resume_id = new.resume_id and user_id = new.user_id
    ) then raise check_violation using message = 'Invalid source analysis'; end if;
    pdf := new.file_path;
  end if;

  if pdf is not null then
    perform pg_advisory_xact_lock(hashtextextended(pdf,0));
    delete from public.pdf_cleanup where path = pdf and ready_at > clock_timestamp();
    if split_part(pdf,'/',1) <> new.user_id::text
      or pdf !~ '^[^/]+/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*[.]pdf$'
      or exists (select 1 from public.pdf_cleanup where path = pdf)
      or not exists (select 1 from storage.objects where bucket_id = 'resumes' and name = pdf)
    then raise check_violation using message = 'Invalid or retired PDF'; end if;

  end if;
  return new;
end $$;

create trigger analysis_owner before insert on public.analyses
  for each row execute function public.check_resume_links();
create trigger version_owner before insert on public.resume_versions
  for each row execute function public.check_resume_links();

create function public.enqueue_unused_pdf() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pdf text;
begin
  if tg_table_name = 'analyses' then pdf := old.resume_file_path;
  else pdf := old.file_path; end if;
  -- Never act on another user's object, even for malformed legacy rows.
  if pdf is null or split_part(pdf,'/',1) <> old.user_id::text
    or pdf !~ '^[^/]+/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*[.]pdf$' then return old; end if;
  perform pg_advisory_xact_lock(hashtextextended(pdf,0));
  if not exists (select 1 from public.analyses where resume_file_path = pdf)
    and not exists (select 1 from public.resume_versions where file_path = pdf) then
    insert into public.pdf_cleanup(path,user_id,ready_at) values(pdf,old.user_id,statement_timestamp())
      on conflict(path) do nothing;
  end if;
  return old;
end $$;
create trigger retire_analysis_pdf after delete on public.analyses
  for each row execute function public.enqueue_unused_pdf();
create trigger retire_version_pdf after delete on public.resume_versions
  for each row execute function public.enqueue_unused_pdf();

-- Storage deletion stays in the Storage API. Deny direct removal of attached
-- PDFs even if the client has access to the owner's storage folder.
create policy "Only retire queued resume PDFs" on storage.objects as restrictive
  for delete to authenticated using (
    bucket_id <> 'resumes' or exists (
      select 1 from public.pdf_cleanup q where q.path = name
        and q.user_id = auth.uid() and q.ready_at <= statement_timestamp()
    )
  );

-- A lost Storage response is safe. Only confirmed absence clears the queue.
create function public.pending_pdf_cleanup() returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  paths text[];
begin
  delete from public.pdf_cleanup q where user_id = owner_id and ready_at <= statement_timestamp()
    and not exists (select 1 from storage.objects where bucket_id = 'resumes' and name = q.path);
  select array(
    select path from public.pdf_cleanup q where user_id = owner_id and ready_at <= statement_timestamp()
      and not exists (select 1 from public.analyses where resume_file_path = q.path)
      and not exists (select 1 from public.resume_versions where file_path = q.path)
      order by last_attempt nulls first,ready_at,path limit 50
  ) into paths;
  -- Rotate failed batches without postponing eligibility or weakening RLS.
  update public.pdf_cleanup set last_attempt = clock_timestamp()
    where user_id = owner_id and path = any(paths);
  return paths;
end $$;

create function public.delete_owned(p_kind text,p_id uuid) returns text[]
language plpgsql security invoker set search_path = '' as $$
begin
  if p_kind = 'analysis' then
    delete from public.analyses where id = p_id and user_id = auth.uid();
  elsif p_kind = 'resume' then
    delete from public.resumes where id = p_id and user_id = auth.uid();
  else raise check_violation using message = 'Invalid deletion'; end if;
  -- Zero rows is an idempotent retry, including after an ambiguous response.
  return public.pending_pdf_cleanup();
end $$;

revoke all on function public.check_resume_links(), public.enqueue_unused_pdf(),
  public.prepare_pdf_upload(), public.pending_pdf_cleanup(), public.delete_owned(text,uuid)
  from public,anon,authenticated;
grant execute on function public.prepare_pdf_upload(), public.pending_pdf_cleanup(),
  public.delete_owned(text,uuid) to authenticated;
commit;
