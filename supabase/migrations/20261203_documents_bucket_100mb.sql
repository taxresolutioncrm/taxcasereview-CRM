-- Raise the documents storage bucket file size limit from the default to 100 MB.
-- Applied to sandbox (txrcnfhrfqbtuchwznzz) first, then production (mpxgxfqdbquzkrvvejkh).
--
-- 104857600 = 100 * 1024 * 1024 bytes = 100 MiB
--
-- The bucket must already exist. If it does not exist this statement is a no-op
-- (the WHERE clause keeps it safe).
UPDATE storage.buckets
SET    file_size_limit = 104857600
WHERE  id = 'documents';
