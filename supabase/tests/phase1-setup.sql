-- Only in a new, disposable PostgreSQL cluster. No Supabase connection.
create schema auth;
create schema storage;
create role anon;
create role authenticated;
create role service_role bypassrls;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
create table storage.objects(bucket_id text, name text, primary key(bucket_id,name));
alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql as
$$ select string_to_array($1,'/') $$;
grant usage on schema auth, storage to authenticated;
grant select, insert, delete on storage.objects to authenticated;
alter default privileges in schema public grant select,insert,update,delete on tables to authenticated;
