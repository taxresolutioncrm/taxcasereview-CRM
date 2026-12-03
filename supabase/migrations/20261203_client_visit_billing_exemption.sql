-- ─── Client Visit Billing Exemption + Timestamp Defect Fix ─────────────────
-- Applies two changes to billing_time_entries:
--
--   1. TIMESTAMP DEFECT FIX
--      A new BEFORE UPDATE trigger auto-stamps updated_at = now() on every row
--      update. Previously, updated_at was only set by the application layer;
--      any update path that omitted it left updated_at frozen at the original
--      created_at value.
--
--   2. T&B DOCUMENTATION EXEMPTION
--      A new AFTER INSERT trigger calls app_private.client_visit_billing_recorded()
--      whenever a time entry is inserted with a non-null client_id. This lets the
--      visit-documentation system treat a qualifying billing entry as satisfying
--      the documentation requirement for the employee's current active visit on
--      that client, clearing client_visit_pending() without requiring a manual
--      checkbox acknowledgment.
--
-- Both helpers (app_private.client_visit_billing_recorded and
-- app_private.client_visit_note_recorded) are SECURITY DEFINER functions
-- defined in the client_visit migration. This trigger runs as the trigger
-- owner (not the invoking role), so it can call the app_private helper
-- without exposing it to the anon/authenticated roles directly.
--
-- Safe to re-apply: all objects use CREATE OR REPLACE / DROP IF EXISTS.

-- ── 1. updated_at auto-stamp trigger ─────────────────────────────────────────

create or replace function billing_time_entries_stamp_updated()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists billing_time_entries_stamp_updated on billing_time_entries;
create trigger billing_time_entries_stamp_updated
  before update on billing_time_entries
  for each row execute function billing_time_entries_stamp_updated();

-- ── 2. visit billing exemption trigger ───────────────────────────────────────
-- Only fires when client_id is non-null (the entry is tied to a specific client).
-- Calls app_private.client_visit_billing_recorded(p_billing_entry_id uuid,
--   p_client_id uuid) — passes both so the helper can link the billing entry
--   to the visit record. If the helper doesn't exist yet (e.g. the visit
--   migration hasn't been applied to this environment), the trigger is a no-op.

create or replace function billing_time_entries_visit_exemption()
returns trigger language plpgsql security definer as $$
begin
  -- Only process entries associated with a specific client
  if new.client_id is null then
    return new;
  end if;

  -- Call the visit helper if it exists; swallow any error so a missing
  -- migration never blocks time entry saves.
  begin
    perform app_private.client_visit_billing_recorded(
      new.id,
      new.client_id
    );
  exception when others then
    -- helper not yet deployed or raised an internal error — non-fatal
    null;
  end;

  return new;
end;
$$;

drop trigger if exists billing_time_entries_visit_exemption on billing_time_entries;
create trigger billing_time_entries_visit_exemption
  after insert on billing_time_entries
  for each row execute function billing_time_entries_visit_exemption();
