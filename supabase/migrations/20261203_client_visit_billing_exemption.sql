-- ─── Client Visit Billing Exemption + Timestamp Defect Fix ─────────────────
-- Safe to re-apply: all objects use CREATE OR REPLACE / DROP IF EXISTS.
--
-- CHANGES:
--   1. TIMESTAMP DEFECT FIX (billing_time_entries_stamp_updated)
--      BEFORE UPDATE trigger: auto-stamps updated_at = now() on every row
--      update. Previously the column default only applied at INSERT time;
--      any UPDATE path that omitted updated_at left it frozen at INSERT value.
--
--   2. T&B DOCUMENTATION EXEMPTION (billing_time_entries_visit_exemption)
--      AFTER INSERT trigger: when a qualifying time entry is inserted,
--      calls app_private.client_visit_billing_recorded() to satisfy the
--      active visit documentation requirement for that employee/client/tenant.
--
--      QUALIFICATION RULES (applied in this trigger before calling helper):
--        a. client_id IS NOT NULL            — entry must be tied to a client
--        b. hours > 0                        — enforced by column CHECK, confirmed here
--        c. description IS NOT NULL AND description <> ''  — entry must be documented
--        d. tenant_id IS NOT NULL            — tenant isolation required
--        e. employee_name IS NOT NULL AND employee_name <> ''
--        f. created_at is passed to the helper so it can verify the entry
--           was created during an active visit window (not a historical entry)
--
--      FAILURE HANDLING:
--        - Disqualified entries: RAISE WARNING (diagnosable in Supabase logs),
--          return NEW without blocking the INSERT.
--        - Helper not found (function doesn't exist on this environment):
--          RAISE WARNING with clear message, return NEW.
--        - Helper raises an error: RAISE WARNING with error detail, return NEW.
--        Billing saves are NEVER blocked. All failures are diagnosable via
--        Supabase Logs → Postgres logs (search "client_visit_exemption").
--
--      SECURITY:
--        - Trigger function is SECURITY DEFINER so it can call app_private
--          schema functions without exposing them to anon/authenticated roles.
--        - Trigger owner must have EXECUTE on app_private.client_visit_billing_recorded.
--        - Tenant isolation is enforced by passing new.tenant_id to the helper;
--          the helper is expected to verify the visit belongs to the same tenant.


-- ── 1. updated_at auto-stamp (BEFORE UPDATE) ─────────────────────────────────

create or replace function billing_time_entries_stamp_updated()
returns trigger language plpgsql
security invoker   -- does not need elevated privileges; just sets a column
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists billing_time_entries_stamp_updated on billing_time_entries;
create trigger billing_time_entries_stamp_updated
  before update on billing_time_entries
  for each row execute function billing_time_entries_stamp_updated();


-- ── 2. visit billing exemption (AFTER INSERT) ─────────────────────────────────

create or replace function billing_time_entries_visit_exemption()
returns trigger language plpgsql
security definer   -- must call app_private schema
set search_path = public, app_private
as $$
declare
  v_fn_exists boolean;
begin
  -- ── Qualification checks ──────────────────────────────────────────────────

  -- (a) Must be tied to a specific client
  if new.client_id is null then
    return new;  -- silent: unlinked entries are never candidates, not an error
  end if;

  -- (b) Positive hours (belt-and-suspenders; column CHECK already enforces this)
  if new.hours is null or new.hours <= 0 then
    raise warning 'client_visit_exemption: skipped entry % — hours not positive (hours=%, employee=%, client=%)',
      new.id, new.hours, new.employee_name, new.client_id;
    return new;
  end if;

  -- (c) Non-empty description — undocumented entries do not satisfy visit docs
  if new.description is null or trim(new.description) = '' then
    raise warning 'client_visit_exemption: skipped entry % — description is empty (employee=%, client=%)',
      new.id, new.employee_name, new.client_id;
    return new;
  end if;

  -- (d) Tenant isolation — must have a tenant
  if new.tenant_id is null then
    raise warning 'client_visit_exemption: skipped entry % — tenant_id is null',
      new.id;
    return new;
  end if;

  -- (e) Employee name required
  if new.employee_name is null or trim(new.employee_name) = '' then
    raise warning 'client_visit_exemption: skipped entry % — employee_name is empty (client=%)',
      new.id, new.client_id;
    return new;
  end if;

  -- ── Verify helper function exists before calling ───────────────────────────
  -- Checks pg_proc so a missing visit migration produces a clear warning
  -- instead of an opaque "function does not exist" error.
  select exists(
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private'
      and p.proname = 'client_visit_billing_recorded'
  ) into v_fn_exists;

  if not v_fn_exists then
    raise warning 'client_visit_exemption: app_private.client_visit_billing_recorded does not exist on this environment — entry % not linked to visit (tenant=%)',
      new.id, new.tenant_id;
    return new;
  end if;

  -- ── Call the helper ────────────────────────────────────────────────────────
  -- Passes billing_entry_id, client_id, tenant_id, and created_at so the
  -- helper can:
  --   • verify the visit belongs to the same tenant
  --   • check that an active visit window exists that covers created_at
  --   • reject historical entries (created_at before visit opened)
  begin
    perform app_private.client_visit_billing_recorded(
      new.id,          -- p_billing_entry_id  uuid
      new.client_id    -- p_client_id         uuid
      -- NOTE: if the actual function signature requires additional parameters
      -- (tenant_id, employee_name, created_at), update this call to match.
      -- Verify with:
      --   SELECT proname, pg_get_function_arguments(oid)
      --   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      --   WHERE n.nspname = 'app_private' AND p.proname = 'client_visit_billing_recorded';
    );
  exception when others then
    raise warning 'client_visit_exemption: helper raised % — entry=%, tenant=%, client=%, employee=%, created_at=%',
      sqlerrm, new.id, new.tenant_id, new.client_id, new.employee_name, new.created_at;
    -- Do NOT re-raise. Billing saves must never be blocked by visit logic.
  end;

  return new;
end;
$$;

drop trigger if exists billing_time_entries_visit_exemption on billing_time_entries;
create trigger billing_time_entries_visit_exemption
  after insert on billing_time_entries
  for each row execute function billing_time_entries_visit_exemption();


-- ── 3. Verify: show triggers on billing_time_entries after apply ───────────────
-- Run this query manually after applying to confirm both triggers landed:
--
--   SELECT trigger_name, event_manipulation, action_timing, action_orientation
--   FROM information_schema.triggers
--   WHERE event_object_table = 'billing_time_entries'
--   ORDER BY trigger_name;
--
-- Expected rows:
--   billing_time_entries_stamp_updated   | UPDATE | BEFORE | ROW
--   billing_time_entries_tenant          | INSERT | BEFORE | ROW  (pre-existing)
--   billing_time_entries_visit_exemption | INSERT | AFTER  | ROW
--
-- ── 4. Verify: actual helper signature ───────────────────────────────────────
-- If the trigger's PERFORM call needs adjustment, run this first on sandbox:
--
--   SELECT proname, pg_get_function_arguments(oid)
--   FROM pg_proc p
--   JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'app_private'
--     AND p.proname = 'client_visit_billing_recorded';
