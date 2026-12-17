-- Migration 005: Migrate any legacy sys_audit / sys_settings grants to canonical M10 / M11 module codes
-- and ensure existing Super Administrators hold all CMS sections (including 'career') and canonical System permissions.

-- 1. Migrate legacy sys_audit -> m10_audit_log and sys_settings -> m11_system_settings (user & template grants)
INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope, granted_by, cms_sections)
SELECT user_id,
       CASE module_code WHEN 'sys_audit' THEN 'm10_audit_log' WHEN 'sys_settings' THEN 'm11_system_settings' END,
       actions, record_scope, granted_by, cms_sections
FROM erp_user_permissions
WHERE module_code IN ('sys_audit', 'sys_settings')
ON CONFLICT (user_id, module_code) DO NOTHING;

INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
SELECT role_template_id,
       CASE module_code WHEN 'sys_audit' THEN 'm10_audit_log' WHEN 'sys_settings' THEN 'm11_system_settings' END,
       actions, record_scope, cms_sections
FROM erp_role_template_permissions
WHERE module_code IN ('sys_audit', 'sys_settings')
ON CONFLICT (role_template_id, module_code) DO NOTHING;

-- 2. Ensure super_admin template and existing Super Administrators hold M10, M11, and full CMS sections (incl. career, publish, archive)
INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope)
SELECT u.id, m.code, m.available_actions, 'all'
FROM erp_users u
CROSS JOIN erp_modules m
WHERE u.is_super_admin = TRUE
  AND m.code IN ('m10_audit_log', 'm11_system_settings')
ON CONFLICT (user_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  record_scope = 'all',
  updated_at = NOW();

UPDATE erp_user_permissions up
SET
  actions = m.available_actions,
  cms_sections = (
    SELECT jsonb_object_agg(
      s->>'code',
      jsonb_build_object('actions', m.available_actions, 'record_scope', 'all')
    )
    FROM jsonb_array_elements(m.sections) AS s
  ),
  updated_at = NOW()
FROM erp_users u, erp_modules m
WHERE up.user_id = u.id
  AND u.is_super_admin = TRUE
  AND up.module_code = 'cms'
  AND m.code = 'cms';

INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
SELECT rt.id, 'cms', m.available_actions, 'all', (
  SELECT jsonb_object_agg(
    s->>'code',
    jsonb_build_object('actions', m.available_actions, 'record_scope', 'all')
  )
  FROM jsonb_array_elements(m.sections) AS s
)
FROM erp_role_templates rt
CROSS JOIN erp_modules m
WHERE rt.code = 'super_admin' AND m.code = 'cms'
ON CONFLICT (role_template_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  record_scope = 'all',
  cms_sections = EXCLUDED.cms_sections;
