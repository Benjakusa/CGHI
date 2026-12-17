-- Complete registry metadata added to deployments where migration 002 was
-- recorded before these columns were included in the canonical migration.
-- Both changes are additive and safe when the columns already exist.
ALTER TABLE erp_modules
  ADD COLUMN IF NOT EXISTS navigation_group TEXT NOT NULL DEFAULT 'Operations';

ALTER TABLE erp_audit_logs
  ADD COLUMN IF NOT EXISTS module_section TEXT NOT NULL DEFAULT '';
