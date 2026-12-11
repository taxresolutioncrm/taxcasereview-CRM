-- RomyLabs Admin Portal communications completion (2026-12-10)
-- Scope: RomyLabs control tenant a0000000-0000-0000-0000-000000000001 only.
-- Every statement is additive and idempotent. No existing data is modified,
-- no existing policy is changed, no other tenant's rows are touched.
-- APPLY BEFORE deploying call-recorded, romylabs-call-process, romylabs-phone-state,
-- romylabs-sms, romylabs-sms-status and receive-sms from this release.

-- 1. Recording bookkeeping (shared table; new columns are nullable, ignored by other tenants)
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS provider_recording_sid text;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS storage_path text;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS stored_privately boolean;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS direction text;
ALTER TABLE public.call_recordings ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- 2. Persistent post-call processing state (RomyLabs only; service-role access only)
CREATE TABLE IF NOT EXISTS public.romylabs_call_processing (
  tenant_id        uuid        NOT NULL DEFAULT 'a0000000-0000-0000-0000-000000000001',
  call_sid         text        NOT NULL,
  status           text        NOT NULL DEFAULT 'recording_pending'
    CHECK (status IN ('recording_pending','recording_available','transcribing','analyzing','completed','failed','retry_scheduled')),
  stage            text,
  attempts         integer     NOT NULL DEFAULT 0,
  max_attempts     integer     NOT NULL DEFAULT 4,
  next_attempt_at  timestamptz,
  locked_until     timestamptz,
  last_error       text,
  recording_duration_seconds integer,
  language         text,
  transcript       text,
  segments         jsonb,
  speakers_supported boolean   NOT NULL DEFAULT false,
  summary          jsonb,
  key_points       jsonb,
  action_items     jsonb,
  follow_up_email  jsonb,
  sentiment        text,
  match_type       text,
  match_id         text,
  match_name       text,
  match_candidates jsonb,
  match_source     text,
  external_number  text,
  direction        text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  PRIMARY KEY (tenant_id, call_sid)
);
CREATE INDEX IF NOT EXISTS romylabs_call_processing_due_idx
  ON public.romylabs_call_processing (status, next_attempt_at);
ALTER TABLE public.romylabs_call_processing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romylabs_call_processing FROM anon, authenticated;

-- 3. Multi-recipient SMS batches (RomyLabs only; service-role access only)
CREATE TABLE IF NOT EXISTS public.romylabs_sms_batches (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL DEFAULT 'a0000000-0000-0000-0000-000000000001',
  created_by      uuid        NOT NULL,
  body            text        NOT NULL,
  idempotency_key text        NOT NULL,
  recipient_count integer     NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.romylabs_sms_batch_recipients (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id        uuid        NOT NULL REFERENCES public.romylabs_sms_batches(id) ON DELETE CASCADE,
  tenant_id       uuid        NOT NULL DEFAULT 'a0000000-0000-0000-0000-000000000001',
  phone           text        NOT NULL,
  display_name    text,
  record_type     text,
  record_id       text,
  status          text        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','queued','accepted','sent','delivered','failed','undelivered','opted_out')),
  provider_sid    text,
  error           text,
  attempts        integer     NOT NULL DEFAULT 0,
  sms_message_id  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, phone)
);
CREATE UNIQUE INDEX IF NOT EXISTS romylabs_sms_batch_recipients_sid_idx
  ON public.romylabs_sms_batch_recipients (provider_sid) WHERE provider_sid IS NOT NULL;
ALTER TABLE public.romylabs_sms_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.romylabs_sms_batch_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romylabs_sms_batches FROM anon, authenticated;
REVOKE ALL ON public.romylabs_sms_batch_recipients FROM anon, authenticated;

-- 4. RomyLabs SMS opt-outs (STOP/START handled in receive-sms for this tenant only)
CREATE TABLE IF NOT EXISTS public.romylabs_sms_opt_outs (
  tenant_id    uuid        NOT NULL DEFAULT 'a0000000-0000-0000-0000-000000000001',
  phone10      text        NOT NULL CHECK (phone10 ~ '^[0-9]{10}$'),
  opted_out_at timestamptz NOT NULL DEFAULT now(),
  source       text        NOT NULL DEFAULT 'inbound_stop',
  PRIMARY KEY (tenant_id, phone10)
);
ALTER TABLE public.romylabs_sms_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romylabs_sms_opt_outs FROM anon, authenticated;

-- 5. Duplicate-inbound protection by provider message id, created only when
-- the existing data is clean so the migration can never fail or drop history.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND tablename='sms_messages'
      AND indexdef ILIKE '%UNIQUE%' AND indexdef ILIKE '%signalwire_sms_id%'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.sms_messages WHERE signalwire_sms_id IS NOT NULL
      GROUP BY tenant_id, signalwire_sms_id HAVING count(*) > 1
    ) THEN
      CREATE UNIQUE INDEX IF NOT EXISTS sms_messages_tenant_sid_uniq
        ON public.sms_messages (tenant_id, signalwire_sms_id) WHERE signalwire_sms_id IS NOT NULL;
    ELSE
      RAISE NOTICE 'sms_messages has duplicate provider ids; unique index NOT created. Run validation query V6.';
    END IF;
  END IF;
END $$;
