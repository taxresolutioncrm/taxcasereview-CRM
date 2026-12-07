CREATE TABLE IF NOT EXISTS public.shared_account_view_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, client_id text NOT NULL, employee_id text NOT NULL, employee_name text NOT NULL, viewed_at timestamptz NOT NULL DEFAULT clock_timestamp(), event_type text NOT NULL DEFAULT 'client_account_viewed' CHECK(event_type='client_account_viewed')
);
ALTER TABLE public.shared_account_view_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shared_account_view_events FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS shared_account_view_latest_idx ON public.shared_account_view_events(tenant_id,client_id,viewed_at DESC,id DESC);
CREATE OR REPLACE FUNCTION public.shared_record_account_view(p_client_id text,p_tenant_id uuid,p_event_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t uuid:=public.current_tenant_id(); actor_id text; actor_name text; n bigint;
BEGIN
 IF auth.uid() IS NULL OR t IS NULL OR t IS DISTINCT FROM p_tenant_id OR t='489ace07-1a6b-4864-833a-4f8420568b40'::uuid OR public.current_employee_permission('perm_clients')<1 OR p_event_id IS NULL THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.clients c WHERE c.id=p_client_id AND c.tenant_id=t AND c.deleted_at IS NULL) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 SELECT count(*),min(e.id::text),min(e.name) INTO n,actor_id,actor_name FROM public.employees e WHERE e.tenant_id=t AND lower(e.email)=lower(auth.email()) AND lower(e.status)='active';
 IF n<>1 THEN RAISE EXCEPTION 'Employee identity unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.employees e WHERE e.tenant_id=t AND e.id::text=actor_id AND e.access='Tax Preparer') THEN
  IF NOT EXISTS(SELECT 1 FROM public.clients c WHERE c.tenant_id=t AND c.id=p_client_id AND (lower(btrim(coalesce(c."assignedTo",'')))=lower(btrim(actor_name)) OR lower(btrim(coalesce(c."taxAssociate",'')))=lower(btrim(actor_name)) OR lower(btrim(coalesce(c."clientAdmin",'')))=lower(btrim(actor_name)))) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.shared_account_view_events(id,tenant_id,client_id,employee_id,employee_name) VALUES(p_event_id,t,p_client_id,actor_id,actor_name) ON CONFLICT(id) DO NOTHING;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.shared_account_view_report(p_tenant_id uuid,p_after text DEFAULT '',p_limit integer DEFAULT 500) RETURNS TABLE(client_id text,client_name text,status text,associate text,archived boolean,created_at timestamptz,last_view timestamptz,viewed_by text,earliest_view timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t uuid:=public.current_tenant_id();
BEGIN
 IF auth.uid() IS NULL OR t IS NULL OR t IS DISTINCT FROM p_tenant_id OR t='489ace07-1a6b-4864-833a-4f8420568b40'::uuid OR public.current_employee_permission('perm_reports')<1 OR public.current_employee_permission('perm_clients')<1 OR NOT (public._is_platform_admin() OR EXISTS(SELECT 1 FROM public.employees e WHERE e.tenant_id=t AND lower(e.email)=lower(auth.email()) AND lower(e.status)='active' AND e.access IN ('Admin','Super Admin','Manager'))) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT c.id,c.name,c.status,coalesce(nullif(nullif(btrim(c."assignedTo"),''),'Unassigned'),nullif(nullif(btrim(c."taxAssociate"),''),'Unassigned')),coalesce(c.archived,false),c.created_at,v.viewed_at,v.employee_name,(SELECT min(ev.viewed_at) FROM public.shared_account_view_events ev WHERE ev.tenant_id=t)
 FROM public.clients c LEFT JOIN LATERAL(SELECT ev.viewed_at,ev.employee_name FROM public.shared_account_view_events ev WHERE ev.tenant_id=t AND ev.client_id=c.id ORDER BY ev.viewed_at DESC,ev.id DESC LIMIT 1)v ON true WHERE c.tenant_id=t AND c.deleted_at IS NULL AND c.id>coalesce(p_after,'') ORDER BY c.id LIMIT greatest(1,least(coalesce(p_limit,500),500));
END $$;
REVOKE ALL ON FUNCTION public.shared_record_account_view(text,uuid,uuid),public.shared_account_view_report(uuid,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_record_account_view(text,uuid,uuid),public.shared_account_view_report(uuid,text,integer) TO authenticated;