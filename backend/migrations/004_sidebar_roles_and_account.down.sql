-- Rollback 004_sidebar_roles_and_account.sql
DELETE FROM erp_role_template_permissions WHERE module_code IN ('erp_search', 'sys_approval_workflows', 'sys_security');
DELETE FROM erp_user_permissions WHERE module_code IN ('erp_search', 'sys_approval_workflows', 'sys_security');
DELETE FROM erp_modules WHERE code IN ('erp_search', 'sys_approval_workflows', 'sys_security');
ALTER TABLE erp_users DROP COLUMN IF EXISTS sidebar_preferences;
