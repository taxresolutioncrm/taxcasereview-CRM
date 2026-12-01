-- Shared TCR / TaxRes / Centurion: internal E-Signature creator privacy.
-- STAGING ONLY. Does not change the public token-based signing Edge Function.
ALTER TABLE public.esigns ADD COLUMN IF NOT EXISTS created_by uuid;

CREATE OR REPLACE FUNCTION app_private.shared_esign_visible(p_tenant uuid,p_creator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL AND
 p_tenant=(SELECT public.current_tenant_id()) AND
 (
   app_private.shared_is_office_leadership() OR
   coalesce(public._is_platform_admin(),false) OR
   ((SELECT public.current_employee_permission('perm_documents'))>=1
     AND p_creator=(SELECT auth.uid()))
 );
$$;
REVOKE ALL ON FUNCTION app_private.shared_esign_visible(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.shared_esign_visible(uuid,uuid) TO authenticated;

-- Legacy ownership is mapped only when sent_by matches exactly one active employee
-- with a matching actual Supabase Auth user in the same office.
WITH verified AS (
 SELECT s.id,s.tenant_id,
 (SELECT (array_agg(u.id ORDER BY u.id))[1] FROM public.employees e JOIN auth.users u
   ON lower(btrim(u.email))=lower(btrim(e.email))
   WHERE e.tenant_id=s.tenant_id AND lower(coalesce(e.status,''))='active'
   AND lower(btrim(e.email))=lower(btrim(s.sent_by))
   HAVING count(DISTINCT e.id)=1) AS owner_uid
 FROM public.esigns s WHERE s.created_by IS NULL
 AND length(btrim(coalesce(s.sent_by,'')))>0
)
UPDATE public.esigns e SET created_by=v.owner_uid
FROM verified v WHERE e.id=v.id AND e.tenant_id=v.tenant_id
AND v.owner_uid IS NOT NULL AND e.created_by IS NULL;

CREATE OR REPLACE FUNCTION app_private.shared_esign_owner_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF coalesce((SELECT auth.jwt())->>'role','')='service_role' THEN RETURN NEW; END IF;
 IF (SELECT auth.uid()) IS NULL OR public.current_tenant_id() IS NULL
 OR NEW.tenant_id IS DISTINCT FROM public.current_tenant_id()
 THEN RAISE EXCEPTION 'Authenticated office access required'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM (SELECT auth.uid())
   THEN RAISE EXCEPTION 'E-signature creator spoofing denied'; END IF;
   NEW.created_by=auth.uid();
 ELSE
   IF NEW.created_by IS DISTINCT FROM OLD.created_by OR
      NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
   THEN RAISE EXCEPTION 'E-signature creator and office cannot change'; END IF;
 END IF;
 RETURN NEW;
END$$;
DROP TRIGGER IF EXISTS shared_esign_owner_stamp ON public.esigns;
CREATE TRIGGER shared_esign_owner_stamp BEFORE INSERT OR UPDATE ON public.esigns
FOR EACH ROW EXECUTE FUNCTION app_private.shared_esign_owner_stamp();

DROP POLICY IF EXISTS shared_esign_owner_select ON public.esigns;
CREATE POLICY shared_esign_owner_select ON public.esigns
AS RESTRICTIVE FOR SELECT TO authenticated USING (
 app_private.shared_esign_visible(tenant_id,created_by)
);
DROP POLICY IF EXISTS shared_esign_owner_insert ON public.esigns;
CREATE POLICY shared_esign_owner_insert ON public.esigns
AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
 tenant_id=(SELECT public.current_tenant_id()) AND created_by=(SELECT auth.uid())
 AND (SELECT public.current_employee_permission('perm_documents'))>=2
);
DROP POLICY IF EXISTS shared_esign_owner_update ON public.esigns;
CREATE POLICY shared_esign_owner_update ON public.esigns
AS RESTRICTIVE FOR UPDATE TO authenticated USING (
 app_private.shared_esign_visible(tenant_id,created_by)
 AND (SELECT public.current_employee_permission('perm_documents'))>=2
) WITH CHECK (
 app_private.shared_esign_visible(tenant_id,created_by)
 AND (SELECT public.current_employee_permission('perm_documents'))>=2
);
DROP POLICY IF EXISTS shared_esign_owner_delete ON public.esigns;
CREATE POLICY shared_esign_owner_delete ON public.esigns
AS RESTRICTIVE FOR DELETE TO authenticated USING (
 app_private.shared_esign_visible(tenant_id,created_by)
 AND (SELECT public.current_employee_permission('perm_documents'))>=3
 AND app_private.shared_is_office_leadership()
);
CREATE INDEX IF NOT EXISTS shared_esign_creator_lookup
ON public.esigns(tenant_id,created_by,created_at DESC);

CREATE OR REPLACE FUNCTION public.shared_my_esign_count()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT CASE WHEN (SELECT auth.uid()) IS NULL OR
 (SELECT public.current_tenant_id()) IS NULL THEN 0 ELSE
 (SELECT count(*)::integer FROM public.esigns e
 WHERE e.tenant_id=(SELECT public.current_tenant_id())
 AND e.created_by=(SELECT auth.uid()) AND e.status='Awaiting')
 END;
$$;
REVOKE ALL ON FUNCTION public.shared_my_esign_count() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_my_esign_count() TO authenticated;

-- Legacy SECURITY DEFINER audit routines bypass table RLS. Preserve their
-- public signatures/return shapes while enforcing the same creator predicates.
CREATE OR REPLACE FUNCTION public.esign_audit_overview()
RETURNS TABLE(esign_id text, client_name text, doc_type text, status text,
 sent_at timestamptz, open_count bigint, session_count bigint,
 max_progress integer, first_opened_at timestamptz, last_opened_at timestamptz,
 last_step text,last_event text,last_event_at timestamptz,completed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF (SELECT auth.uid()) IS NULL OR (SELECT public.current_tenant_id()) IS NULL
 THEN RAISE EXCEPTION 'Authentication required'; END IF;
 RETURN QUERY SELECT
 e.id,e.client_name,e.doc_type,e.status,e.sent_at,
 count(a.id) FILTER(WHERE a.event_type IN ('opened','reopened')),
 count(DISTINCT a.session_id) FILTER(WHERE a.session_id IS NOT NULL),
 coalesce(max(a.progress),0)::integer,
 min(a.event_at) FILTER(WHERE a.event_type IN ('opened','reopened')),
 max(a.event_at) FILTER(WHERE a.event_type IN ('opened','reopened')),
 (array_agg(a.step ORDER BY a.event_at DESC,a.id DESC) FILTER(WHERE a.step IS NOT NULL))[1],
 (array_agg(a.event_type ORDER BY a.event_at DESC,a.id DESC) FILTER(WHERE a.id IS NOT NULL))[1],
 max(a.event_at),
 max(a.event_at) FILTER(WHERE a.event_type IN ('signed','completed'))
 FROM public.esigns e LEFT JOIN public.esign_audit_events a ON a.esign_id=e.id
 WHERE app_private.shared_esign_visible(e.tenant_id,e.created_by)
 GROUP BY e.id,e.client_name,e.doc_type,e.status,e.sent_at,e.created_at
 ORDER BY e.created_at DESC LIMIT 500;
END$$;

CREATE OR REPLACE FUNCTION public.esign_audit_summary(p_id text)
RETURNS TABLE(open_count bigint,session_count bigint,max_progress integer,
 first_opened_at timestamptz,last_opened_at timestamptz,
 last_event text,last_event_at timestamptz,completed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.esigns e
 WHERE e.id=p_id AND app_private.shared_esign_visible(e.tenant_id,e.created_by))
 THEN RAISE EXCEPTION 'Signing request unavailable'; END IF;
 RETURN QUERY WITH x AS (SELECT * FROM public.esign_audit_events a WHERE a.esign_id=p_id),
 last_evt AS (SELECT event_type,event_at FROM x ORDER BY event_at DESC,id DESC LIMIT 1)
 SELECT count(*) FILTER(WHERE event_type IN ('opened','reopened')),
 count(DISTINCT session_id) FILTER(WHERE session_id IS NOT NULL),
 coalesce(max(progress),0)::integer,
 min(event_at) FILTER(WHERE event_type IN ('opened','reopened')),
 max(event_at) FILTER(WHERE event_type IN ('opened','reopened')),
 (SELECT le.event_type FROM last_evt le),(SELECT le.event_at FROM last_evt le),
 max(event_at) FILTER(WHERE event_type IN ('signed','completed')) FROM x;
END$$;

CREATE OR REPLACE FUNCTION public.esign_audit_timeline(p_id text)
RETURNS TABLE(id bigint,event_type text,progress smallint,step text,session_id text,
 signer_ip text,user_agent text,metadata jsonb,event_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.esigns e
 WHERE e.id=p_id AND app_private.shared_esign_visible(e.tenant_id,e.created_by))
 THEN RAISE EXCEPTION 'Signing request unavailable'; END IF;
 RETURN QUERY SELECT a.id,a.event_type,a.progress,a.step,a.session_id,a.signer_ip,
 a.user_agent,a.metadata,a.event_at
 FROM public.esign_audit_events a
 WHERE a.esign_id=p_id ORDER BY a.event_at DESC,a.id DESC;
END$$;


DROP POLICY IF EXISTS shared_esign_leadership_read ON public.esigns;
CREATE POLICY shared_esign_leadership_read ON public.esigns
FOR SELECT TO authenticated USING (
 tenant_id=(SELECT public.current_tenant_id())
 AND app_private.shared_is_office_leadership()
);
CREATE OR REPLACE FUNCTION public.shared_esign_can_enter()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL AND
 (SELECT public.current_tenant_id()) IS NOT NULL AND (
 app_private.shared_is_office_leadership() OR
 (SELECT public.current_employee_permission('perm_documents'))>=1);
$$;
REVOKE ALL ON FUNCTION public.shared_esign_can_enter() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_esign_can_enter() TO authenticated;
