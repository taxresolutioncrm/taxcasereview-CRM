-- Verified shared production get_sidebar_badge_counts() source, narrowly revised
-- for personal Tasks and E-Signature counts. No other badge semantics changed.
CREATE OR REPLACE FUNCTION public.get_sidebar_badge_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
  v_tenant uuid := public.current_tenant_id();
  v_platform boolean := coalesce(public._is_platform_admin(), false);
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if v_tenant is null then raise exception 'Tenant context unavailable'; end if;

  select jsonb_build_object(
    'email', (select count(*) from public.emails e where e.tenant_id=v_tenant and e.deleted_at is null and coalesce(e.is_read,false)=false and coalesce(e.triage,'Inbox') in ('Inbox','Action Needed','Waiting') and (v_platform or lower(coalesce(e.mailbox_owner,''))=v_email)),
    'tasks', (select count(*) from public.tasks t where t.tenant_id=v_tenant and coalesce(t.done,false)=false and coalesce(t.deleted,false)=false and (t.created_by=auth.uid() OR t.assigned_to_uid=auth.uid())),
    'leads', (select count(*) from public.leads l where l.tenant_id=v_tenant and l.status='New Lead'),
    'clients', (select count(*) from public.clients c where c.tenant_id=v_tenant and c.deleted_at is null and c.created_at >= now()-interval '7 days'),
    'cases', (select count(*) from public.cases c where c.tenant_id=v_tenant and coalesce(c.status,'') not in ('Closed','Resolved','Completed','Cancelled')),
    'deadlines', (select count(*) from public.deadlines d where d.tenant_id=v_tenant and coalesce(d.status,'Tracking')<>'Completed' and nullif(d."dueDate"::text,'') is not null and nullif(d."dueDate"::text,'')::date >= current_date-1 and nullif(d."dueDate"::text,'')::date < current_date+8),
    'calendar', (select count(*) from public.calevents c where c.tenant_id=v_tenant and nullif(c.date::text,'') is not null and nullif(c.date::text,'')::timestamptz >= now() and nullif(c.date::text,'')::timestamptz <= now()+interval '24 hours'),
    'esign', (select count(*) from public.esigns e where e.tenant_id=v_tenant and e.status='Awaiting' and e.created_by=auth.uid()),
    'voicemails', (select count(*) from public.voicemails v where v.tenant_id=v_tenant and coalesce(v.is_read,false)=false),
    'fax', (select count(*) from public.fax_logs f where f.tenant_id=v_tenant and f.direction='inbound' and coalesce(f.is_read,false)=false)
  ) into v_result;
  return v_result;
end;
$function$
