-- SHARED TAX FAMILY TASK OWNERSHIP — SANDBOX CANDIDATE; NOT PRODUCTION APPROVED.
-- Existing tasks have no creator field; historical missing creators remain restricted
-- to authorized office leadership. Never infer creator from a client or task title.

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS created_by_email text;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS assigned_to_uid uuid;

CREATE OR REPLACE FUNCTION app_private.shared_is_office_leadership()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL
 AND (SELECT public.current_tenant_id()) IS NOT NULL
 AND EXISTS(
 SELECT 1 FROM public.employees e WHERE e.tenant_id=(SELECT public.current_tenant_id())
 AND lower(btrim(e.email))=lower(btrim(coalesce((SELECT auth.jwt())->>'email','')))
 AND lower(coalesce(e.status,''))='active'
 AND lower(coalesce(e.access,'')) IN ('super admin','admin','manager')
 );
$$;
REVOKE ALL ON FUNCTION app_private.shared_is_office_leadership() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.shared_is_office_leadership() TO authenticated;

-- Resolve only verified, unique employee email/name to their Supabase Auth user.
-- Name collisions always resolve to NULL and never leak an unrelated employee's work.
CREATE OR REPLACE FUNCTION app_private.shared_task_assignee_uid(p_tenant uuid,p_assigned text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,auth,pg_temp AS $$
 SELECT CASE WHEN count(DISTINCT e.id)=1 THEN (array_agg(u.id ORDER BY u.id))[1] ELSE NULL END
 FROM public.employees e JOIN auth.users u
 ON lower(btrim(u.email))=lower(btrim(e.email))
 WHERE e.tenant_id=p_tenant AND lower(coalesce(e.status,''))='active'
 AND length(btrim(coalesce(p_assigned,'')))>0
 AND (lower(btrim(e.name))=lower(btrim(p_assigned))
 OR lower(btrim(e.email))=lower(btrim(p_assigned)));
$$;
REVOKE ALL ON FUNCTION app_private.shared_task_assignee_uid(uuid,text) FROM PUBLIC,anon,authenticated;

-- Historical assignees: exact verified/unique identity only; no creator guess.
UPDATE public.tasks SET assigned_to_uid=app_private.shared_task_assignee_uid(
 tenant_id,coalesce(nullif(btrim("assignedTo"),''),nullif(btrim(assignedto),'')))
WHERE tenant_id IS NOT NULL;

CREATE OR REPLACE FUNCTION app_private.shared_task_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();v_actor uuid:=auth.uid();
 v_lead boolean:=app_private.shared_is_office_leadership();
 v_label text;
BEGIN
 IF coalesce((SELECT auth.jwt())->>'role','')='service_role' THEN
   -- Only signed service-role requests may preserve workflow-generated records.
   -- SECURITY DEFINER's current_user is always the function owner and is NOT a
   -- reliable way to identify the authenticated caller.
   RETURN NEW;
 END IF;
 IF v_actor IS NULL OR v_tenant IS NULL OR NEW.tenant_id IS DISTINCT FROM v_tenant
 THEN RAISE EXCEPTION 'Authenticated office context required'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM v_actor
   THEN RAISE EXCEPTION 'Cannot impersonate task creator'; END IF;
   NEW.created_by=v_actor;
   NEW.created_by_email=lower(btrim(coalesce((SELECT auth.jwt())->>'email','')));
 ELSE
   IF NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.created_by_email IS DISTINCT FROM OLD.created_by_email
      OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
   THEN RAISE EXCEPTION 'Cannot change task office or creator'; END IF;
   IF (NEW."assignedTo",NEW.assignedto) IS DISTINCT FROM
      (OLD."assignedTo",OLD.assignedto) AND NOT v_lead
   THEN RAISE EXCEPTION 'Only office leadership may reassign tasks'; END IF;
 END IF;
 v_label=coalesce(nullif(btrim(NEW."assignedTo"),''),nullif(btrim(NEW.assignedto),''));
 NEW.assigned_to_uid=app_private.shared_task_assignee_uid(NEW.tenant_id,v_label);
 RETURN NEW;
END$$;
DROP TRIGGER IF EXISTS shared_task_stamp ON public.tasks;
CREATE TRIGGER shared_task_stamp BEFORE INSERT OR UPDATE ON public.tasks
FOR EACH ROW EXECUTE FUNCTION app_private.shared_task_stamp();

-- Existing permissive tenant policy remains intact; additional restrictive
-- filters prevent office-wide visibility to ordinary staff.
DROP POLICY IF EXISTS shared_task_owner_select ON public.tasks;
CREATE POLICY shared_task_owner_select ON public.tasks
AS RESTRICTIVE FOR SELECT TO authenticated USING (
 tenant_id=(SELECT public.current_tenant_id()) AND (
  app_private.shared_is_office_leadership()
  OR created_by=(SELECT auth.uid()) OR assigned_to_uid=(SELECT auth.uid())
 )
);
DROP POLICY IF EXISTS shared_task_owner_update ON public.tasks;
CREATE POLICY shared_task_owner_update ON public.tasks
AS RESTRICTIVE FOR UPDATE TO authenticated USING (
 tenant_id=(SELECT public.current_tenant_id())
 AND (SELECT public.current_employee_permission('perm_clients'))>=2
 AND (app_private.shared_is_office_leadership()
  OR created_by=(SELECT auth.uid()) OR assigned_to_uid=(SELECT auth.uid()))
) WITH CHECK (
 tenant_id=(SELECT public.current_tenant_id())
 AND (SELECT public.current_employee_permission('perm_clients'))>=2
 AND (app_private.shared_is_office_leadership()
  OR created_by=(SELECT auth.uid()) OR assigned_to_uid=(SELECT auth.uid()))
);
DROP POLICY IF EXISTS shared_task_owner_insert ON public.tasks;
CREATE POLICY shared_task_owner_insert ON public.tasks
AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
 tenant_id=(SELECT public.current_tenant_id())
 AND (SELECT public.current_employee_permission('perm_clients'))>=2
 AND created_by=(SELECT auth.uid())
);
DROP POLICY IF EXISTS shared_task_owner_delete ON public.tasks;
CREATE POLICY shared_task_owner_delete ON public.tasks
AS RESTRICTIVE FOR DELETE TO authenticated USING (
 tenant_id=(SELECT public.current_tenant_id())
 AND (SELECT public.current_employee_permission('perm_clients'))>=3
 AND app_private.shared_is_office_leadership()
);
CREATE INDEX IF NOT EXISTS shared_tasks_personal_scope
ON public.tasks(tenant_id,created_by,assigned_to_uid) WHERE deleted IS DISTINCT FROM true;

CREATE OR REPLACE FUNCTION public.shared_my_task_count()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT CASE WHEN (SELECT auth.uid()) IS NULL OR
  (SELECT public.current_tenant_id()) IS NULL THEN 0 ELSE
 (SELECT count(*)::integer FROM public.tasks t
 WHERE t.tenant_id=(SELECT public.current_tenant_id())
 AND t.done IS DISTINCT FROM true AND t.deleted IS DISTINCT FROM true
 AND (t.created_by=(SELECT auth.uid()) OR t.assigned_to_uid=(SELECT auth.uid())))
 END;
$$;
REVOKE ALL ON FUNCTION public.shared_my_task_count() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_my_task_count() TO authenticated;


CREATE OR REPLACE FUNCTION public.shared_task_can_enter()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL AND
 (SELECT public.current_tenant_id()) IS NOT NULL AND (
 app_private.shared_is_office_leadership() OR
 (SELECT public.current_employee_permission('perm_clients'))>=1);
$$;
REVOKE ALL ON FUNCTION public.shared_task_can_enter() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_task_can_enter() TO authenticated;


CREATE OR REPLACE FUNCTION public.shared_task_can_view_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT app_private.shared_is_office_leadership();
$$;
REVOKE ALL ON FUNCTION public.shared_task_can_view_team() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_task_can_view_team() TO authenticated;
