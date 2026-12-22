-- Production migration: tenant-isolated Training & Help Center content and private manual bucket.
-- Tenant-isolated Training & Help content. Existing tenant identity/access model: current_tenant_id().
-- No recurring jobs, no triggers, no functions beyond existing helpers.

create table if not exists public.training_help_content (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  content    jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.training_help_content enable row level security;

-- Signed-in staff can read ONLY their own office's row. No insert/update/delete policy:
-- content is changed only by a reviewed migration/seed run by the project owner.
drop policy if exists training_help_select_own_tenant on public.training_help_content;
create policy training_help_select_own_tenant on public.training_help_content
  for select to authenticated
  using (tenant_id = (select public.current_tenant_id()));

revoke all on public.training_help_content from anon, public;
grant select on public.training_help_content to authenticated;

-- Private bucket for each office's downloadable manual: <tenant_id>/<file>
insert into storage.buckets (id, name, public) values ('training-manuals','training-manuals', false)
on conflict (id) do update set public = false;

drop policy if exists training_manuals_select_own_tenant on storage.objects;
create policy training_manuals_select_own_tenant on storage.objects
  for select to authenticated
  using (bucket_id = 'training-manuals'
         and (storage.foldername(name))[1] = (select public.current_tenant_id())::text);
