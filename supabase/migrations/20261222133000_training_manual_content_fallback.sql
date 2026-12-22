-- Tenant-isolated downloadable training manual payloads.
-- Content is not shipped in the frontend bundle; it is fetched only on an authenticated Download click.
create table if not exists public.training_manual_content (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  file_name text not null,
  payload_b64 text not null,
  updated_at timestamptz not null default now()
);

alter table public.training_manual_content enable row level security;

drop policy if exists training_manual_select_own_tenant on public.training_manual_content;
create policy training_manual_select_own_tenant
on public.training_manual_content
for select to authenticated
using (tenant_id = (select public.current_tenant_id()));

revoke all on public.training_manual_content from anon, public;
grant select on public.training_manual_content to authenticated;
