-- Source: supabase/migrations/20260902_role_permission_rls_certification.sql
-- Applied THIRD; depends on _is_platform_admin (applied above).
CREATE OR REPLACE FUNCTION public.current_employee_permission(p_column text)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v integer;
BEGIN
  IF auth.role() = 'service_role' OR public._is_platform_admin() THEN
    RETURN 3;
  END IF;

  IF p_column NOT IN ('perm_leads','perm_clients','perm_billing','perm_schedule','perm_documents','perm_irs','perm_comms','perm_reports','perm_hr','perm_settings') THEN
    RETURN 0;
  END IF;

  EXECUTE format(
    $fmt$SELECT coalesce(%I,0)::int FROM public.employees WHERE lower(email)=lower($1) AND tenant_id=public.current_tenant_id() AND coalesce(lower(status),'')='active' LIMIT 1$fmt$,
    p_column
  ) INTO v USING coalesce(auth.jwt()->>'email', auth.email(), '');
  RETURN coalesce(v,0);
END;
$$;
REVOKE ALL ON FUNCTION public.current_employee_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_employee_permission(text) TO authenticated, service_role;
