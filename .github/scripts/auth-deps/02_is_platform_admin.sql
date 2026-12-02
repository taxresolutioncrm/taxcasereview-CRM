-- Source: supabase/migrations/20261115220000_verified_totp_aal2_tenant_gate.sql
-- Applied SECOND; depends on _mfa_assurance_sufficient (applied above).
CREATE OR REPLACE FUNCTION public._is_platform_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO public, pg_temp
AS $owner$
 SELECT auth.role()='service_role'
   OR (public._mfa_assurance_sufficient() AND lower(coalesce(auth.jwt()->>'email',auth.email(),'')) IN (
     'info@romylabs.com','romy@romylabs.com','romy@taxrescrm.net','romy@taxcasereview.org'
   ));
$owner$;
REVOKE ALL ON FUNCTION public._is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._is_platform_admin() TO authenticated, service_role;
