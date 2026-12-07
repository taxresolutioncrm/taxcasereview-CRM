ALTER TABLE public.client_notes ADD COLUMN IF NOT EXISTS note_flag text CHECK (note_flag IS NULL OR note_flag IN ('Important','Next Step'));
