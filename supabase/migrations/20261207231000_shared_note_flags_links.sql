
create table public.shared_client_links (
 tenant_id uuid not null,
 client_a text not null,
 client_b text not null,
 relationship text not null check (relationship in ('Spouse','Business')),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 primary key (tenant_id,client_a,client_b,relationship),
 check (client_a < client_b)
);
alter table public.shared_client_links enable row level security;
revoke all on public.shared_client_links from public,anon,authenticated;
grant select,delete on public.shared_client_links to authenticated;
grant insert(tenant_id,client_a,client_b,relationship) on public.shared_client_links to authenticated;
create index shared_client_links_b_idx on public.shared_client_links(tenant_id,client_b);
create policy shared_links_read on public.shared_client_links for select to authenticated using (
 auth.uid() is not null and tenant_id=public.current_tenant_id() and coalesce(public.current_employee_permission('perm_clients'),0)>=1
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_a and c.deleted_at is null)
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_b and c.deleted_at is null)
);
create policy shared_links_insert on public.shared_client_links for insert to authenticated with check (
 auth.uid() is not null and created_by=auth.uid() and tenant_id=public.current_tenant_id() and coalesce(public.current_employee_permission('perm_clients'),0)>=2
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_a and c.deleted_at is null and not coalesce(c.archived,false))
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_b and c.deleted_at is null and not coalesce(c.archived,false))
);
create policy shared_links_delete on public.shared_client_links for delete to authenticated using (
 auth.uid() is not null and tenant_id=public.current_tenant_id() and coalesce(public.current_employee_permission('perm_clients'),0)>=2
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_a)
 and exists(select 1 from public.clients c where c.tenant_id=shared_client_links.tenant_id and c.id=client_b)
);
-- Null remains the canonical no-flag value from Round 3.
create function public.shared_guard_note_flag() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if TG_OP='INSERT' then
   if new.note_flag is null then return new; end if;
 else
   if new.note_flag is not distinct from old.note_flag then return new; end if;
 end if;
 if auth.uid() is null or new.tenant_id is distinct from public.current_tenant_id()
 or coalesce(public.current_employee_permission('perm_clients'),0)<2
 or lower(coalesce(new.note_type,''))='system' or lower(coalesce(new.type,''))='system'
 or new.client_id is null
 or not exists(select 1 from public.clients c where c.id=new.client_id and c.tenant_id=new.tenant_id and c.deleted_at is null)
 then raise exception 'Flag edit not authorized' using errcode='42501'; end if;
 if TG_OP='UPDATE' and (lower(coalesce(old.note_type,''))='system' or lower(coalesce(old.type,''))='system'
 or coalesce(current_setting('app.shared_note_flag_rpc',true),'')<>'1')
 then raise exception 'Use the protected note flag operation' using errcode='42501'; end if;
 return new;
end $$;
create trigger shared_note_flag_guard before insert or update on public.client_notes for each row execute function public.shared_guard_note_flag();
revoke all on function public.shared_guard_note_flag() from public,anon,authenticated;
create function public.shared_set_note_flag(p_note_id uuid,p_client_id text,p_expected text,p_flag text) returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer; prior text;
begin
 if auth.uid() is null or public.current_tenant_id() is null or coalesce(public.current_employee_permission('perm_clients'),0)<2
 or not exists(select 1 from public.clients c where c.id=p_client_id and c.tenant_id=public.current_tenant_id() and c.deleted_at is null)
 then raise exception 'Client edit permission required' using errcode='42501'; end if;
 if p_flag is not null and p_flag not in ('Important','Next Step') then raise exception 'Invalid flag'; end if;
 prior:=coalesce(current_setting('app.shared_note_flag_rpc',true),'');
 perform set_config('app.shared_note_flag_rpc','1',true);
 update public.client_notes set note_flag=p_flag where id=p_note_id and client_id=p_client_id and tenant_id=public.current_tenant_id()
 and lower(coalesce(note_type,''))<>'system' and lower(coalesce(type,''))<>'system' and note_flag is not distinct from p_expected;
 get diagnostics n=row_count;
 perform set_config('app.shared_note_flag_rpc',prior,true);
 return n=1;
end $$;
revoke all on function public.shared_set_note_flag(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.shared_set_note_flag(uuid,text,text,text) to authenticated;
