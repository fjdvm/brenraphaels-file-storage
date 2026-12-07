-- When a File's bytes last passed the upload checks and the malware scan (spec #37, ticket #42).
-- Additive and nullable: Files already Active are untouched and keep NULL, so a later backfill can find them.
ALTER TABLE files ADD COLUMN IF NOT EXISTS scanned_at timestamptz;
