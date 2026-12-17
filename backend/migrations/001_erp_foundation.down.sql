-- Rollback for 001_erp_foundation.sql
-- Drops ONLY Phase 1 erp_* tables in reverse FK order. Existing CMS tables remain untouched.

DROP TRIGGER IF EXISTS trg_erp_audit_immutable ON erp_audit_logs;
DROP FUNCTION IF EXISTS prevent_erp_audit_mutation();

DROP TABLE IF EXISTS erp_idempotency_keys;
DROP TABLE IF EXISTS erp_rate_schedules;
DROP TABLE IF EXISTS erp_tax_rates;
DROP TABLE IF EXISTS erp_exchange_rates;
DROP TABLE IF EXISTS erp_currencies;
DROP TABLE IF EXISTS erp_financial_years;
DROP TABLE IF EXISTS erp_system_settings;
DROP TABLE IF EXISTS erp_number_sequences;
DROP TABLE IF EXISTS erp_document_versions;
DROP TABLE IF EXISTS erp_documents;
DROP TABLE IF EXISTS erp_email_outbox;
DROP TABLE IF EXISTS erp_notifications;
DROP TABLE IF EXISTS erp_email_templates;
DROP TABLE IF EXISTS erp_audit_logs;
DROP TABLE IF EXISTS erp_approval_actions;
DROP TABLE IF EXISTS erp_approval_requests;
DROP TABLE IF EXISTS erp_approval_delegations;
DROP TABLE IF EXISTS erp_approval_steps;
DROP TABLE IF EXISTS erp_approval_workflows;
DROP TABLE IF EXISTS erp_user_permissions;
DROP TABLE IF EXISTS erp_user_role_assignments;
DROP TABLE IF EXISTS erp_role_template_permissions;
DROP TABLE IF EXISTS erp_role_templates;
DROP TABLE IF EXISTS erp_modules;
DROP TABLE IF EXISTS erp_user_recovery_codes;
DROP TABLE IF EXISTS erp_users;
DROP TABLE IF EXISTS erp_locations;
DROP TABLE IF EXISTS erp_departments;
DROP TABLE IF EXISTS erp_schema_migrations;
