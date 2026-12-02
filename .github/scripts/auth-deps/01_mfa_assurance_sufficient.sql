-- Source: supabase/migrations/20261115220000_verified_totp_aal2_tenant_gate.sql
-- Applied to sandbox FIRST because _is_platform_admin depends on this.
CREATE OR REPLACE FUNCTION public._mfa_assurance_sufficient()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, auth, public, pg_temp
AS $mfa$
 SELECT CASE
   WHEN auth.role()='service_role' THEN true
   WHEN auth.uid() IS NULL THEN false
   WHEN EXISTS (
     SELECT 1 FROM auth.mfa_factors f
     WHERE f.user_id=auth.uid() AND f.status::text='verified'
   ) THEN coalesce(auth.jwt()->>'aal','aal1')='aal2'
   ELSE true
 END;
$mfa$;
REVOKE ALL ON FUNCTION public._mfa_assurance_sufficient() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._mfa_assurance_sufficient() TO service_role;
