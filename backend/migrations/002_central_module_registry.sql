-- Central module catalog, CMS section grants, core ERP entries, and inactive extensions.
-- Existing permission rows are copied into the new CMS parent grant before legacy
-- per-screen rows are disabled. No existing business data or CMS records are removed.

ALTER TABLE erp_modules
  ADD COLUMN IF NOT EXISTS sections JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE erp_modules
  ADD COLUMN IF NOT EXISTS navigation_group TEXT NOT NULL DEFAULT 'Operations';

ALTER TABLE erp_user_permissions
  ADD COLUMN IF NOT EXISTS cms_sections JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE erp_role_template_permissions
  ADD COLUMN IF NOT EXISTS cms_sections JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE erp_audit_logs
  ADD COLUMN IF NOT EXISTS module_section TEXT NOT NULL DEFAULT '';

INSERT INTO erp_modules
  (code, name, description, module_group, navigation_group, icon, route_path, sort_order, is_active, available_actions, dependencies, sections)
VALUES
  ('cms', 'CMS', 'Website content management inside CGP ERP', 'CMS', 'Digital & Content', 'window-stack', '/erp/cms', 100, TRUE,
   '["view","create","edit","submit","approve","reject","cancel","export","administer","publish","unpublish","archive"]'::jsonb, '[]'::jsonb,
   '[{"code":"heroes","name":"Homepage Heroes","route_path":"/erp/cms/heroes","icon":"images"},{"code":"news","name":"News & Insights","route_path":"/erp/cms/news","icon":"newspaper"},{"code":"partners","name":"Partners","route_path":"/erp/cms/partners","icon":"building"},{"code":"careers_jobs","name":"Careers / Jobs","route_path":"/erp/cms/careers-jobs","icon":"briefcase"},{"code":"resources","name":"Resources","route_path":"/erp/cms/resources","icon":"file-earmark-pdf"},{"code":"career","name":"Career","route_path":"/erp/cms/career","icon":"signpost-split"},{"code":"job_adverts","name":"Job Adverts","route_path":"/erp/cms/job-adverts","icon":"clipboard2-check"},{"code":"leadership_team","name":"Leadership and Team","route_path":"/erp/cms/team","icon":"people"}]'::jsonb)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description, module_group = EXCLUDED.module_group, navigation_group = EXCLUDED.navigation_group,
  icon = EXCLUDED.icon, route_path = EXCLUDED.route_path, sort_order = EXCLUDED.sort_order,
  is_active = TRUE, available_actions = EXCLUDED.available_actions, sections = EXCLUDED.sections,
  updated_at = NOW();

-- Translate existing per-screen permissions into section grants on the single CMS module.
WITH mapped AS (
  SELECT user_id, CASE module_code
    WHEN 'cms_heroes' THEN 'heroes' WHEN 'cms_news' THEN 'news' WHEN 'cms_partners' THEN 'partners'
    WHEN 'cms_team' THEN 'leadership_team' WHEN 'cms_careers' THEN 'job_adverts'
    WHEN 'cms_resources' THEN 'resources' WHEN 'cms_job_applications' THEN 'job_adverts'
    WHEN 'cms_enquiries' THEN 'careers_jobs' END AS section_code,
    actions, record_scope
  FROM erp_user_permissions WHERE module_code IN ('cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries')
), section_rows AS (
  SELECT user_id, section_code, jsonb_build_object(
    'actions', jsonb_agg(DISTINCT action)
      || CASE WHEN bool_or(action='edit') THEN '["publish","unpublish"]'::jsonb ELSE '[]'::jsonb END
      || CASE WHEN bool_or(action='cancel') THEN '["archive"]'::jsonb ELSE '[]'::jsonb END,
    'record_scope', (array_agg(record_scope ORDER BY CASE record_scope WHEN 'own' THEN 1 WHEN 'team' THEN 2 WHEN 'project' THEN 3 WHEN 'department' THEN 4 ELSE 5 END))[1]
  ) AS section_grant
  FROM mapped CROSS JOIN LATERAL jsonb_array_elements_text(actions) AS a(action)
  GROUP BY user_id, section_code
), sections AS (
  SELECT user_id, jsonb_object_agg(section_code, section_grant) AS section_grants FROM section_rows GROUP BY user_id
), legacy AS (
  SELECT p.user_id, COALESCE(s.section_grants, '{}'::jsonb) AS section_grants,
         bool_or(p.actions @> '["view"]'::jsonb) AS can_view
  FROM erp_user_permissions p LEFT JOIN sections s ON s.user_id = p.user_id
  WHERE p.module_code IN ('cms_overview','cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries')
  GROUP BY p.user_id,s.section_grants
)
INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope, cms_sections)
SELECT user_id, 'cms', CASE WHEN can_view THEN '["view","create","edit","submit","approve","reject","cancel","export","administer"]'::jsonb ELSE '[]'::jsonb END,
       'all', COALESCE(section_grants, '{}'::jsonb)
FROM legacy
ON CONFLICT (user_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  cms_sections = erp_user_permissions.cms_sections || EXCLUDED.cms_sections,
  updated_at = NOW();

WITH mapped AS (
  SELECT role_template_id, CASE module_code
    WHEN 'cms_heroes' THEN 'heroes' WHEN 'cms_news' THEN 'news' WHEN 'cms_partners' THEN 'partners'
    WHEN 'cms_team' THEN 'leadership_team' WHEN 'cms_careers' THEN 'job_adverts'
    WHEN 'cms_resources' THEN 'resources' WHEN 'cms_job_applications' THEN 'job_adverts'
    WHEN 'cms_enquiries' THEN 'careers_jobs' END AS section_code,
    actions, record_scope
  FROM erp_role_template_permissions WHERE module_code IN ('cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries')
), section_rows AS (
  SELECT role_template_id, section_code, jsonb_build_object(
    'actions', jsonb_agg(DISTINCT action)
      || CASE WHEN bool_or(action='edit') THEN '["publish","unpublish"]'::jsonb ELSE '[]'::jsonb END
      || CASE WHEN bool_or(action='cancel') THEN '["archive"]'::jsonb ELSE '[]'::jsonb END,
    'record_scope', (array_agg(record_scope ORDER BY CASE record_scope WHEN 'own' THEN 1 WHEN 'team' THEN 2 WHEN 'project' THEN 3 WHEN 'department' THEN 4 ELSE 5 END))[1]
  ) AS section_grant
  FROM mapped CROSS JOIN LATERAL jsonb_array_elements_text(actions) AS a(action)
  GROUP BY role_template_id, section_code
), sections AS (
  SELECT role_template_id, jsonb_object_agg(section_code, section_grant) AS section_grants FROM section_rows GROUP BY role_template_id
), legacy AS (
  SELECT p.role_template_id, COALESCE(s.section_grants, '{}'::jsonb) AS section_grants,
         bool_or(p.actions @> '["view"]'::jsonb) AS can_view
  FROM erp_role_template_permissions p LEFT JOIN sections s ON s.role_template_id = p.role_template_id
  WHERE p.module_code IN ('cms_overview','cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries')
  GROUP BY p.role_template_id,s.section_grants
)
INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
SELECT role_template_id, 'cms', CASE WHEN can_view THEN '["view","create","edit","submit","approve","reject","cancel","export","administer"]'::jsonb ELSE '[]'::jsonb END,
       'all', COALESCE(section_grants, '{}'::jsonb)
FROM legacy
ON CONFLICT (role_template_id, module_code) DO UPDATE SET
  actions = EXCLUDED.actions,
  cms_sections = erp_role_template_permissions.cms_sections || EXCLUDED.cms_sections;

-- Keep legacy codes and grants available for audit/backward compatibility, but never
-- expose them in navigation or authorize them as independent registry modules.
UPDATE erp_modules SET is_active = FALSE, updated_at = NOW()
WHERE code IN ('cms_overview','cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries');

-- Approved core module catalog (screens and workflows are delivered by their phases).
INSERT INTO erp_modules (code,name,description,module_group,navigation_group,icon,route_path,sort_order,is_active,available_actions)
VALUES
 ('m1_grants_projects_budgets','Grants, Projects and Budgets','Donors, grants, projects, activities and budgets','ERP','Operations','cash-coin','/erp/grants',300,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m2_travel_requisitions','Travel Requisitions','Official staff, consultant and partner travel','ERP','Operations','airplane','/erp/travel',310,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m3_btor','Back-to-Office Reports (BTOR)','Travel outcomes, actual expenses and settlements','ERP','Operations','journal-text','/erp/btor',320,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m4_procurement','Procurement','Purchasing goods and services from requisition to delivery','ERP','Operations','cart-check','/erp/procurement',330,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m5_suppliers','Suppliers','Supplier onboarding, compliance and performance','ERP','Operations','building-gear','/erp/suppliers',340,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m6_invoices','Invoices','Supplier invoice capture, matching and payables','ERP','Finance','receipt','/erp/invoices',350,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m7_payments','Payments','Outgoing payments, reimbursements and advances','ERP','Finance','credit-card','/erp/payments',360,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m8_bank_reconciliation','Bank Reconciliation','Bank and M-Pesa statement reconciliation','ERP','Finance','bank','/erp/bank-reconciliation',370,TRUE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('m9_reports_dashboards','Reports and Executive Dashboards','Operational and financial reports and dashboards','ERP','Reporting','bar-chart-line','/erp/reports',380,TRUE,'["view","export","administer"]'),
 ('m10_audit_log','Audit Log Viewer','Read-only audit activity and controlled exports','System','Administration','clock-history','/erp/system/audit',390,TRUE,'["view","export"]'),
 ('m11_system_settings','System Settings','Application-wide settings and configuration','System','Administration','tools','/erp/system/settings',400,TRUE,'["view","edit","administer"]'),
 ('erp_notifications','Notifications','Personal notifications and delivery status','ERP','My Workspace','envelope','/erp/notifications',25,TRUE,'["view","edit"]')
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, module_group=EXCLUDED.module_group, navigation_group=EXCLUDED.navigation_group,
  icon=EXCLUDED.icon, route_path=EXCLUDED.route_path, sort_order=EXCLUDED.sort_order,
  is_active=TRUE, available_actions=EXCLUDED.available_actions, updated_at=NOW();

-- Move existing system grants to the canonical M10/M11 entries.
INSERT INTO erp_user_permissions (user_id,module_code,actions,record_scope,granted_by)
SELECT user_id, CASE module_code WHEN 'sys_audit' THEN 'm10_audit_log' ELSE 'm11_system_settings' END,
       actions,record_scope,granted_by
FROM erp_user_permissions WHERE module_code IN ('sys_audit','sys_settings')
ON CONFLICT (user_id,module_code) DO UPDATE SET actions=EXCLUDED.actions,record_scope=EXCLUDED.record_scope,granted_by=EXCLUDED.granted_by,updated_at=NOW();

INSERT INTO erp_role_template_permissions (role_template_id,module_code,actions,record_scope)
SELECT role_template_id, CASE module_code WHEN 'sys_audit' THEN 'm10_audit_log' ELSE 'm11_system_settings' END,
       actions,record_scope
FROM erp_role_template_permissions WHERE module_code IN ('sys_audit','sys_settings')
ON CONFLICT (role_template_id,module_code) DO UPDATE SET actions=EXCLUDED.actions,record_scope=EXCLUDED.record_scope;

UPDATE erp_modules SET is_active=FALSE,updated_at=NOW() WHERE code IN ('sys_audit','sys_settings');

DELETE FROM erp_role_template_permissions p USING erp_role_templates r
WHERE p.role_template_id=r.id AND r.code='finance_manager' AND p.module_code='m11_system_settings';

DELETE FROM erp_user_permissions p USING erp_user_role_assignments a, erp_role_templates r
WHERE p.user_id=a.user_id AND a.role_template_id=r.id AND r.code='finance_manager' AND p.module_code='m11_system_settings';

INSERT INTO erp_modules (code,name,description,module_group,navigation_group,icon,route_path,sort_order,is_active,available_actions)
VALUES
 ('future_hr_management','HR Management','Future extension point: staff records, leave and personnel records','ERP','Operations','people','/erp/future/hr',800,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('future_payroll','Payroll','Future extension point: payroll processing and statutory reports','ERP','Finance','cash-stack','/erp/future/payroll',810,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('future_inventory_management','Inventory Management','Future extension point: stock, receipts, issues and reorder alerts','ERP','Operations','boxes','/erp/future/inventory',820,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('future_asset_register','Asset Register','Future extension point: organizational asset custody and lifecycle','ERP','Operations','pc-display','/erp/future/assets',830,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('future_monitoring_evaluation','Monitoring and Evaluation','Future extension point: indicators, outputs and donor reporting','ERP','Reporting','clipboard-data','/erp/future/monitoring',840,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]'),
 ('future_surveillance_operations_support','Surveillance Operations Support','Future extension point: field logistics only; no patient or case data','ERP','Operations','radar','/erp/future/surveillance-operations',850,FALSE,'["view","create","edit","submit","approve","reject","cancel","export","administer"]')
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, module_group=EXCLUDED.module_group,
  navigation_group=EXCLUDED.navigation_group, icon=EXCLUDED.icon, route_path=EXCLUDED.route_path, sort_order=EXCLUDED.sort_order,
  is_active=FALSE, available_actions=EXCLUDED.available_actions, updated_at=NOW();

UPDATE erp_modules SET navigation_group = CASE
  WHEN code IN ('erp_workspace','erp_approvals','erp_notifications') THEN 'My Workspace'
  WHEN code = 'cms' THEN 'Digital & Content'
  WHEN code IN ('erp_documents','m1_grants_projects_budgets','m2_travel_requisitions','m3_btor','m4_procurement','m5_suppliers') THEN 'Operations'
  WHEN code IN ('m6_invoices','m7_payments','m8_bank_reconciliation') THEN 'Finance'
  WHEN code IN ('m9_reports_dashboards','future_monitoring_evaluation') THEN 'Reporting'
  WHEN module_group = 'System' OR code LIKE 'sys_%' THEN 'Administration'
  ELSE COALESCE(NULLIF(navigation_group,''),'Operations') END;

-- Notifications are a personal shared service available to every active ERP user.
INSERT INTO erp_role_template_permissions (role_template_id,module_code,actions,record_scope)
SELECT id,'erp_notifications','["view","edit"]'::jsonb,'own' FROM erp_role_templates WHERE is_active=TRUE
ON CONFLICT (role_template_id,module_code) DO NOTHING;

INSERT INTO erp_user_permissions (user_id,module_code,actions,record_scope)
SELECT id,'erp_notifications','["view","edit"]'::jsonb,'own' FROM erp_users WHERE status='active'
ON CONFLICT (user_id,module_code) DO NOTHING;
