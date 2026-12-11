-- Minimal Supabase-shaped stubs so the REAL repo migrations can be applied to a scratch Postgres.
-- Only things the e-sign migrations depend on are stubbed. Nothing here ships to production.
drop schema if exists public cascade; create schema public;
drop schema if exists auth cascade; create schema auth;
drop schema if exists storage cascade; create schema storage;
drop schema if exists extensions cascade; create schema extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public,auth,storage,extensions to anon,authenticated,service_role;
create extension if not exists pgcrypto schema extensions;

-- auth helpers read request.jwt.claims like PostgREST does
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select coalesce(auth.jwt()->>'role','anon') $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;

create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;

create table public.employees(id uuid primary key default gen_random_uuid(),email text,tenant_id uuid,status text,access text,role text,perm_documents int);
create function public.current_tenant_id() returns uuid language sql stable as $$ select null::uuid $$;
create table public.emails(id uuid primary key default gen_random_uuid(),created_at timestamptz default now(),recipient text,subject text,product_id text,body_html text);
create table public.romylabs_office_registry(product_key text,external_office_id text,firm_name text,created_at timestamptz default now());
create table public.esign_audit_events(id serial primary key,event_type text);
