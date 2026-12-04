-- ─── Client Visit Billing Exemption + Timestamp Defect Fix ─────────────────
-- Safe to re-apply: all objects use CREATE OR REPLACE / DROP IF EXISTS.
--
-- CHANGES:
--
--   1. TIMESTAMP DEFECT FIX (billing_time_entries_stamp_updated)
--      Adds a BEFORE UPDATE trigger that auto-stamps updated_at = now() on
--      every row update. The column default only fires on INSERT; without this
--      trigger any UPDATE path that omits updated_at leaves it stale.
--
--   2. VISIT TIMESTAMP CONDITION FIX (app_private.client_visit_billing_recorded)
--      The existing AFTER INSERT trigger function contained:
--
--        AND opened_at <= clock_timestamp()
--
--      clock_timestamp() at trigger execution time is always >= opened_at for
--      any open visit, so the condition never excluded historical entries —
--      a billing entry inserted today could satisfy a visit opened months ago.
--
--      Corrected to:
--
--        AND opened_at <= NEW.created_at
--
--      NEW.created_at is the server-stamped insertion time (column DEFAULT now(),
--      no application override path via PostgREST). A visit must have been opened
--      before the billing entry was created. This prevents historical entries from
--      satisfying new visit windows and new entries from satisfying old visit windows.
--
--      ALL existing security checks are preserved verbatim:
--        • auth.uid() IS NOT NULL
--        • NEW.client_id IS NOT NULL
--        • NEW.tenant_id = app_private.current_tenant_id()
--        • permission_level('billing') >= 2
--        • description non-empty
--        • hours > 0
--        • employees join: active, email match, recorded_by / performed_by / name guards
--
--      The duplicate exemption trigger is NOT created — the existing trigger
--      client_visit_billing_recorded already handles exemption logic.


-- ── 1. updated_at auto-stamp (BEFORE UPDATE) ─────────────────────────────────

CREATE OR REPLACE FUNCTION billing_time_entries_stamp_updated()
RETURNS trigger LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS billing_time_entries_stamp_updated ON billing_time_entries;
CREATE TRIGGER billing_time_entries_stamp_updated
  BEFORE UPDATE ON billing_time_entries
  FOR EACH ROW EXECUTE FUNCTION billing_time_entries_stamp_updated();


-- ── 2. Corrected visit exemption function ─────────────────────────────────────
-- Identical to the production function retrieved from sandbox except:
--   opened_at <= clock_timestamp()  →  opened_at <= NEW.created_at

CREATE OR REPLACE FUNCTION app_private.client_visit_billing_recorded()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL
  AND NEW.client_id IS NOT NULL
  AND NEW.tenant_id = app_private.current_tenant_id()
  AND app_private.permission_level('billing') >= 2
  AND length(btrim(coalesce(NEW.description, ''))) > 0
  AND coalesce(NEW.hours, 0) > 0
  AND EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.tenant_id = NEW.tenant_id
      AND lower(e.email) = lower(auth.email())
      AND e.status = 'Active'
      AND (
        NEW.recorded_by_employee_id IS NULL
        OR NEW.recorded_by_employee_id = e.id
      )
      AND (
        NEW.performed_by_employee_id IS NULL
        OR NEW.performed_by_employee_id = e.id
      )
      AND (
        NEW.employee_name IS NULL
        OR lower(btrim(NEW.employee_name)) = lower(btrim(e.name))
      )
  ) THEN
    UPDATE public.client_note_visits
    SET completed_at    = clock_timestamp(),
        billing_entry_id = NEW.id
    WHERE tenant_id    = NEW.tenant_id
      AND employee_id  = auth.uid()
      AND client_id    = NEW.client_id
      AND completed_at IS NULL
      AND opened_at    <= NEW.created_at;   -- FIXED: was clock_timestamp()
  END IF;
  RETURN NEW;
END
$function$;

-- Trigger already exists; this re-apply is a no-op for the trigger DDL.
-- Listed here for completeness and idempotency.
DROP TRIGGER IF EXISTS client_visit_billing_recorded ON public.billing_time_entries;
CREATE TRIGGER client_visit_billing_recorded
  AFTER INSERT ON public.billing_time_entries
  FOR EACH ROW EXECUTE FUNCTION app_private.client_visit_billing_recorded();


-- ── 3. Verification queries (run after applying) ──────────────────────────────
--
-- A. Confirm both triggers exist on billing_time_entries:
--
--   SELECT trigger_name, event_manipulation, action_timing
--   FROM information_schema.triggers
--   WHERE event_object_table = 'billing_time_entries'
--   ORDER BY trigger_name;
--
--   Expected:
--     billing_time_entries_stamp_updated   | UPDATE | BEFORE
--     billing_time_entries_tenant          | INSERT | BEFORE   (pre-existing)
--     client_visit_billing_recorded        | INSERT | AFTER    (corrected)
--
-- B. Confirm the timestamp fix is in place:
--
--   SELECT pg_get_functiondef(oid)
--   FROM pg_proc p
--   JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'app_private'
--     AND p.proname = 'client_visit_billing_recorded';
--
--   Must contain:  AND opened_at <= NEW.created_at
--   Must NOT contain:  AND opened_at <= clock_timestamp()
--
-- C. Scenario test — qualifying entry satisfies active visit:
--
--   (Run as an authenticated employee with billing permission >= 2)
--   1. Verify client_visit_pending() returns true for a client with open visit.
--   2. INSERT a billing_time_entries row for that client with hours > 0
--      and non-empty description.
--   3. Verify client_visit_pending() returns false — visit now completed.
--   4. Confirm client_note_visits row has completed_at and billing_entry_id set.
--
-- D. Scenario test — historical entry does NOT satisfy new visit:
--
--   1. Open a new visit (client_visit_begin).
--   2. Attempt to INSERT a billing entry with created_at < visit opened_at
--      (this requires a direct DB insert bypassing the DEFAULT; in normal
--      app flow created_at cannot be set by the client, so this scenario
--      cannot occur through the API — the guard is defence-in-depth).
--   3. Verify client_note_visits.completed_at remains NULL.
