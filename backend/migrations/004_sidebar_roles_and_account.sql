-- Migration 004: Sidebar preferences, canonical Section 1 modules, cleanup of inactive future/legacy flags,
-- and starting role permissions for Executive, Finance, Project Manager, Procurement, Staff and Auditor.

ALTER TABLE erp_users
  ADD COLUMN IF NOT EXISTS sidebar_preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Deactivate future/legacy placeholder entries so they never pollute operational navigation.
UPDATE erp_modules
SET is_active = FALSE, updated_at = NOW()
WHERE code LIKE 'future_%' OR code LIKE '%_legacy';

-- Register Global Search, Approval Workflows config, and Security & 2FA in the module registry.
INSERT INTO erp_modules
  (code, name, description, module_group, navigation_group, icon, route_path, sort_order, is_active, available_actions, dependencies)
VALUES
  ('erp_search', 'Global Search', 'Cross-module authorized search across ERP and CMS records', 'ERP', 'MAIN', 'search', '/erp/search', 28, TRUE, '["view"]'::jsonb, '["erp_workspace"]'::jsonb),
  ('sys_approval_workflows', 'Approval Workflows', 'Configure approval stages, approver assignments and monetary thresholds', 'System', 'SYSTEM ADMINISTRATION', 'diagram-3', '/erp/system/approval-workflows', 225, TRUE, '["view","create","edit","administer"]'::jsonb, '[]'::jsonb),
  ('sys_security', 'Security & 2FA', 'Two-factor authentication, active sessions, login attempts and password policy', 'System', 'SYSTEM ADMINISTRATION', 'shield-check', '/erp/security/2fa', 228, TRUE, '["view","edit","administer"]'::jsonb, '[]'::jsonb)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  module_group = EXCLUDED.module_group,
  navigation_group = EXCLUDED.navigation_group,
  icon = EXCLUDED.icon,
  route_path = EXCLUDED.route_path,
  sort_order = EXCLUDED.sort_order,
  is_active = TRUE,
  available_actions = EXCLUDED.available_actions,
  updated_at = NOW();

-- Align CMS section labels/icons with Section 1 while keeping canonical codes intact.
UPDATE erp_modules
SET
  available_actions = '["view","create","edit","submit","approve","reject","publish","unpublish","archive","cancel","export","administer"]'::jsonb,
  sections = '[{"code":"heroes","name":"Homepage Heroes","route_path":"/erp/cms/heroes","icon":"images"},{"code":"news","name":"News & Insights","route_path":"/erp/cms/news","icon":"newspaper"},{"code":"partners","name":"Partners","route_path":"/erp/cms/partners","icon":"building"},{"code":"careers_jobs","name":"Careers / Jobs","route_path":"/erp/cms/careers-jobs","icon":"inbox"},{"code":"resources","name":"Resources","route_path":"/erp/cms/resources","icon":"file-earmark-pdf"},{"code":"career","name":"Career","route_path":"/erp/cms/career","icon":"signpost-split"},{"code":"job_adverts","name":"Job Adverts","route_path":"/erp/cms/job-adverts","icon":"briefcase"},{"code":"leadership_team","name":"Leadership & Team","route_path":"/erp/cms/team","icon":"people"}]'::jsonb,
  updated_at = NOW()
WHERE code = 'cms';

-- Ensure all core ERP modules carry full Section 6 action vocabulary.
UPDATE erp_modules
SET available_actions = '["view","create","edit","submit","approve","reject","publish","archive","cancel","export","administer"]'::jsonb,
    updated_at = NOW()
WHERE code IN (
  'm1_grants_projects_budgets', 'm2_travel_requisitions', 'm3_btor',
  'm4_procurement', 'm5_suppliers', 'm6_invoices', 'm7_payments', 'm8_bank_reconciliation'
);

-- Grant Super Admin template & existing super_admin users access to new system & workspace modules.
INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope)
SELECT rt.id, m.code,
  CASE m.code
    WHEN 'erp_search' THEN '["view"]'::jsonb
    WHEN 'erp_notifications' THEN '["view","edit"]'::jsonb
    WHEN 'sys_approval_workflows' THEN '["view","create","edit","administer"]'::jsonb
    WHEN 'sys_security' THEN '["view","edit","administer"]'::jsonb
  END,
  'all'
FROM erp_role_templates rt
CROSS JOIN erp_modules m
WHERE rt.code = 'super_admin'
  AND m.code IN ('erp_search', 'erp_notifications', 'sys_approval_workflows', 'sys_security')
ON CONFLICT (role_template_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  record_scope = EXCLUDED.record_scope;

INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope)
SELECT u.id, m.code,
  CASE m.code
    WHEN 'erp_search' THEN '["view"]'::jsonb
    WHEN 'erp_notifications' THEN '["view","edit"]'::jsonb
    WHEN 'sys_approval_workflows' THEN '["view","create","edit","administer"]'::jsonb
    WHEN 'sys_security' THEN '["view","edit","administer"]'::jsonb
  END,
  'all'
FROM erp_users u
CROSS JOIN erp_modules m
WHERE u.is_super_admin = TRUE
  AND m.code IN ('erp_search', 'erp_notifications', 'sys_approval_workflows', 'sys_security')
ON CONFLICT (user_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  record_scope = EXCLUDED.record_scope,
  updated_at = NOW();

-- Ensure Super Admin also holds view permissions on active M1-M9 modules so Super Admin sees the complete Section 1 sidebar.
INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope)
SELECT rt.id, m.code,
  CASE m.code
    WHEN 'm9_reports_dashboards' THEN '["view","export","administer"]'::jsonb
    ELSE '["view","create","edit","submit","export","administer"]'::jsonb
  END,
  'all'
FROM erp_role_templates rt
CROSS JOIN erp_modules m
WHERE rt.code = 'super_admin'
  AND m.code IN (
    'm1_grants_projects_budgets','m2_travel_requisitions','m3_btor',
    'm4_procurement','m5_suppliers','m6_invoices','m7_payments',
    'm8_bank_reconciliation','m9_reports_dashboards'
  )
ON CONFLICT (role_template_id, module_code) DO NOTHING;

INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope)
SELECT u.id, m.code,
  CASE m.code
    WHEN 'm9_reports_dashboards' THEN '["view","export","administer"]'::jsonb
    ELSE '["view","create","edit","submit","export","administer"]'::jsonb
  END,
  'all'
FROM erp_users u
CROSS JOIN erp_modules m
WHERE u.is_super_admin = TRUE
  AND m.code IN (
    'm1_grants_projects_budgets','m2_travel_requisitions','m3_btor',
    'm4_procurement','m5_suppliers','m6_invoices','m7_payments',
    'm8_bank_reconciliation','m9_reports_dashboards'
  )
ON CONFLICT (user_id, module_code) DO NOTHING;

-- Seed role-specific starting permissions for Executive, Finance, PM, Procurement, Staff, and Auditor templates
-- (Note: template edits do not silently overwrite existing user grants; only fills missing baseline grants).
WITH role_grants(role_code, mod_code, actions_json, scope) AS (
  VALUES
    -- Executive
    ('executive', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('executive', 'erp_search', '["view"]'::jsonb, 'all'),
    ('executive', 'm1_grants_projects_budgets', '["view","export"]'::jsonb, 'all'),
    ('executive', 'm2_travel_requisitions', '["view","approve","reject"]'::jsonb, 'all'),
    ('executive', 'm3_btor', '["view"]'::jsonb, 'all'),
    ('executive', 'm4_procurement', '["view","approve","reject"]'::jsonb, 'all'),
    ('executive', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'all'),
    -- Finance Manager & Finance Officer
    ('finance_manager', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('finance_manager', 'erp_search', '["view"]'::jsonb, 'all'),
    ('finance_manager', 'm1_grants_projects_budgets', '["view","create","edit","export"]'::jsonb, 'all'),
    ('finance_manager', 'm6_invoices', '["view","create","edit","approve","reject","export"]'::jsonb, 'all'),
    ('finance_manager', 'm7_payments', '["view","create","edit","approve","reject","export"]'::jsonb, 'all'),
    ('finance_manager', 'm8_bank_reconciliation', '["view","create","edit","approve","export"]'::jsonb, 'all'),
    ('finance_manager', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'all'),
    ('finance_officer', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('finance_officer', 'erp_search', '["view"]'::jsonb, 'department'),
    ('finance_officer', 'm1_grants_projects_budgets', '["view","export"]'::jsonb, 'all'),
    ('finance_officer', 'm6_invoices', '["view","create","edit","submit","export"]'::jsonb, 'all'),
    ('finance_officer', 'm7_payments', '["view","create","edit","submit","export"]'::jsonb, 'all'),
    ('finance_officer', 'm8_bank_reconciliation', '["view","create","edit","submit","export"]'::jsonb, 'all'),
    ('finance_officer', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'department'),
    -- Project Manager & Project Officer
    ('project_manager', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('project_manager', 'erp_search', '["view"]'::jsonb, 'project'),
    ('project_manager', 'm1_grants_projects_budgets', '["view","create","edit","export"]'::jsonb, 'project'),
    ('project_manager', 'm2_travel_requisitions', '["view","create","edit","submit","approve","reject"]'::jsonb, 'project'),
    ('project_manager', 'm3_btor', '["view","approve","reject"]'::jsonb, 'project'),
    ('project_manager', 'm4_procurement', '["view","create","submit","approve","reject"]'::jsonb, 'project'),
    ('project_manager', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'project'),
    ('project_officer', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('project_officer', 'm1_grants_projects_budgets', '["view"]'::jsonb, 'project'),
    ('project_officer', 'm2_travel_requisitions', '["view","create","edit","submit"]'::jsonb, 'own'),
    ('project_officer', 'm3_btor', '["view","create","edit","submit"]'::jsonb, 'own'),
    ('project_officer', 'm4_procurement', '["view","create","edit","submit"]'::jsonb, 'team'),
    -- Procurement Officer & Procurement Manager
    ('procurement_manager', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('procurement_manager', 'erp_search', '["view"]'::jsonb, 'all'),
    ('procurement_manager', 'm4_procurement', '["view","create","edit","submit","approve","reject","export"]'::jsonb, 'all'),
    ('procurement_manager', 'm5_suppliers', '["view","create","edit","approve","reject","export"]'::jsonb, 'all'),
    ('procurement_manager', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'all'),
    ('procurement_officer', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('procurement_officer', 'erp_search', '["view"]'::jsonb, 'department'),
    ('procurement_officer', 'm4_procurement', '["view","create","edit","submit","export"]'::jsonb, 'all'),
    ('procurement_officer', 'm5_suppliers', '["view","create","edit","submit","export"]'::jsonb, 'all'),
    ('procurement_officer', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'department'),
    -- General Staff & Department Manager
    ('department_manager', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('department_manager', 'erp_search', '["view"]'::jsonb, 'department'),
    ('department_manager', 'm2_travel_requisitions', '["view","create","edit","submit","approve","reject"]'::jsonb, 'department'),
    ('department_manager', 'm3_btor', '["view","create","edit","submit","approve","reject"]'::jsonb, 'department'),
    ('staff_member', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('staff_member', 'erp_search', '["view"]'::jsonb, 'own'),
    ('staff_member', 'm2_travel_requisitions', '["view","create","edit","submit"]'::jsonb, 'own'),
    ('staff_member', 'm3_btor', '["view","create","edit","submit"]'::jsonb, 'own'),
    -- Auditor (strictly read-only + export)
    ('auditor', 'erp_notifications', '["view","edit"]'::jsonb, 'own'),
    ('auditor', 'erp_search', '["view"]'::jsonb, 'all'),
    ('auditor', 'm9_reports_dashboards', '["view","export"]'::jsonb, 'all')
)
INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope)
SELECT rt.id, rg.mod_code, rg.actions_json, rg.scope
FROM role_grants rg
JOIN erp_role_templates rt ON rt.code = rg.role_code
JOIN erp_modules m ON m.code = rg.mod_code
ON CONFLICT (role_template_id, module_code) DO NOTHING;

-- Seed default Career Page CMS content in meta if absent.
INSERT INTO meta (key, value)
VALUES (
  'cms_career_page',
  '{"headline":"Careers at CGHPI","intro":"Join our multidisciplinary team advancing epidemic intelligence, One Health, and resilient public health systems across Africa.","culture_heading":"Working at CGHPI","culture_body":"We bring together epidemiologists, data scientists, policy specialists, and operational leaders in Nairobi and partner field sites.","recruitment_note":"CGHPI does not charge any fee at any stage of its recruitment process. All vacancies are published through this official portal."}'
)
ON CONFLICT (key) DO NOTHING;
