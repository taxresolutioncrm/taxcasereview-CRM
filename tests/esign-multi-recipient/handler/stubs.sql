-- Extra stubs needed ONLY by the handler-level test (mail route + archive tables). Never shipped.
create table if not exists public.romylabs_mailboxes(
  id uuid primary key default gen_random_uuid(), product_id text, outbound_from text, inbox_owner text,
  tenant_id uuid, display_name text, active boolean default true, created_at timestamptz default now());
insert into public.romylabs_mailboxes(product_id,outbound_from,inbox_owner,display_name) values('romylabs','contracts@romylabs.com','romy@romylabs.com','RomyLabs');
alter table public.emails
  add column if not exists tenant_id uuid, add column if not exists recipients text[], add column if not exists body text,
  add column if not exists triage text, add column if not exists status text, add column if not exists direction text,
  add column if not exists is_read boolean, add column if not exists sender text, add column if not exists from_address text,
  add column if not exists reply_from text, add column if not exists mailbox_owner text, add column if not exists received_at timestamptz,
  add column if not exists message_id text, add column if not exists received_mailbox text, add column if not exists route_id uuid;
create or replace function public.romylabs_stalwart_transport_for_product(p_product_key text) returns jsonb language sql as $$
  select jsonb_build_object('ok',true,'host','mail.test.local','username','contracts@romylabs.com','password','pw','from_address','contracts@romylabs.com') $$;
grant execute on function public.romylabs_stalwart_transport_for_product(text) to service_role;
grant all on all tables in schema public to service_role;
