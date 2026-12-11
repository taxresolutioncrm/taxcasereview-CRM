-- RomyLabs Admin Portal: per-user acknowledgment of missed inbound calls.
-- Call history is never modified or deleted; this table only records which
-- admin has reviewed which missed call so the notification badge counts
-- unread missed calls only, and stays in sync across browsers and devices.
-- call_id is the incoming_calls.id stored as text (no FK: history rows are
-- preserved/removed independently of acknowledgment state).
CREATE TABLE IF NOT EXISTS public.romylabs_missed_call_acks (
  user_id         uuid        NOT NULL,
  call_id         text        NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, call_id)
);

-- RLS on with no policies: only the service-role Edge Function
-- (romylabs-phone-state, platform-admin gated, RomyLabs tenant scoped) can
-- read or write. Browsers and other tenants have no direct access.
ALTER TABLE public.romylabs_missed_call_acks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romylabs_missed_call_acks FROM anon, authenticated;
