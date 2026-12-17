const db = require('../db');

const ALL_ACTIONS = ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'publish', 'archive', 'cancel', 'export', 'administer'];
const CMS_ACTIONS = [...new Set([...ALL_ACTIONS, 'unpublish'])];

const CMS_SECTIONS = [
  { code: 'heroes', name: 'Homepage Heroes', route_path: '/erp/cms/heroes', icon: 'images' },
  { code: 'news', name: 'News & Insights', route_path: '/erp/cms/news', icon: 'newspaper' },
  { code: 'partners', name: 'Partners', route_path: '/erp/cms/partners', icon: 'building' },
  { code: 'careers_jobs', name: 'Careers / Jobs', route_path: '/erp/cms/careers-jobs', icon: 'inbox' },
  { code: 'resources', name: 'Resources', route_path: '/erp/cms/resources', icon: 'file-earmark-pdf' },
  { code: 'career', name: 'Career', route_path: '/erp/cms/career', icon: 'signpost-split' },
  { code: 'job_adverts', name: 'Job Adverts', route_path: '/erp/cms/job-adverts', icon: 'briefcase' },
  { code: 'leadership_team', name: 'Leadership & Team', route_path: '/erp/cms/team', icon: 'people' },
];

const CMS_FULL_GRANTS = Object.fromEntries(CMS_SECTIONS.map((s) => [s.code, { actions: CMS_ACTIONS, record_scope: 'all' }]));

const MODULES = [
  // ERP Core
  { code: 'erp_workspace', name: 'ERP Workspace', description: 'Personal ERP home, tasks, notifications and recent activity', module_group: 'ERP', icon: 'house-door', route_path: '/erp', sort_order: 10, available_actions: ['view'], dependencies: [] },
  { code: 'erp_approvals', name: 'Approvals Queue', description: 'Centralized approval inbox, workflow history and delegations', module_group: 'ERP', icon: 'check-circle-fill', route_path: '/erp/approvals', sort_order: 20, available_actions: ['view', 'approve', 'reject', 'cancel', 'administer'], dependencies: ['erp_workspace'] },
  { code: 'erp_notifications', name: 'Notifications', description: 'Personal notifications and delivery status', module_group: 'ERP', icon: 'envelope', route_path: '/erp/notifications', sort_order: 25, available_actions: ['view', 'edit'], dependencies: ['erp_workspace'] },
  { code: 'erp_search', name: 'Global Search', description: 'Cross-module authorized search across ERP and CMS records', module_group: 'ERP', icon: 'search', route_path: '/erp/search', sort_order: 28, available_actions: ['view'], dependencies: ['erp_workspace'] },
  { code: 'erp_documents', name: 'Private Documents', description: 'Access-controlled private document repository and versions', module_group: 'ERP', icon: 'file-earmark-text', route_path: '/erp/documents', sort_order: 30, available_actions: ['view', 'create', 'edit', 'administer'], dependencies: ['erp_workspace'] },

  // CMS is a single module; the registry entry carries its independently permissioned sections.
  { code: 'cms', name: 'CMS', description: 'Website content management inside CGP ERP', module_group: 'CMS', icon: 'window-stack', route_path: '/erp/cms', sort_order: 100, available_actions: CMS_ACTIONS, dependencies: [], sections: CMS_SECTIONS },

  // M1-M11 core ERP catalog; business screens are delivered by the approved module phases.
  { code: 'm1_grants_projects_budgets', name: 'Grants, Projects and Budgets', description: 'Donors, grants, projects, activities and budgets', module_group: 'ERP', icon: 'cash-coin', route_path: '/erp/grants', sort_order: 300, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm2_travel_requisitions', name: 'Travel Requisitions', description: 'Official staff, consultant and partner travel', module_group: 'ERP', icon: 'airplane', route_path: '/erp/travel', sort_order: 310, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm3_btor', name: 'Back-to-Office Reports (BTOR)', description: 'Travel outcomes, actual expenses and settlements', module_group: 'ERP', icon: 'journal-text', route_path: '/erp/btor', sort_order: 320, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm4_procurement', name: 'Procurement', description: 'Purchasing goods and services from requisition to delivery', module_group: 'ERP', icon: 'cart-check', route_path: '/erp/procurement', sort_order: 330, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm5_suppliers', name: 'Suppliers', description: 'Supplier onboarding, compliance and performance', module_group: 'ERP', icon: 'building-gear', route_path: '/erp/suppliers', sort_order: 340, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm6_invoices', name: 'Invoices', description: 'Supplier invoice capture, matching and payables', module_group: 'ERP', icon: 'receipt', route_path: '/erp/invoices', sort_order: 350, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm7_payments', name: 'Payments', description: 'Outgoing payments, reimbursements and advances', module_group: 'ERP', icon: 'credit-card', route_path: '/erp/payments', sort_order: 360, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'future_payroll', name: 'Payroll', description: 'Sensitive employee payroll processing and statutory reporting', module_group: 'ERP', icon: 'cash-stack', route_path: '/erp/payroll', sort_order: 365, available_actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'export', 'administer'], dependencies: [], is_active: true },
  { code: 'm12_income_expenses', name: 'Income & Expenses', description: 'Cash-basis income, expenses, budgets and commitments analysis', module_group: 'ERP', icon: 'graph-up-arrow', route_path: '/erp/income-expenses', sort_order: 366, available_actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'export', 'administer'], dependencies: [] },
  { code: 'm8_bank_reconciliation', name: 'Bank Reconciliation', description: 'Bank and M-Pesa statement reconciliation', module_group: 'ERP', icon: 'bank', route_path: '/erp/bank-reconciliation', sort_order: 370, available_actions: ALL_ACTIONS, dependencies: [] },
  { code: 'm9_reports_dashboards', name: 'Reports and Executive Dashboards', description: 'Operational and financial reports and dashboards', module_group: 'ERP', icon: 'bar-chart-line', route_path: '/erp/reports', sort_order: 380, available_actions: ['view', 'export', 'administer'], dependencies: [] },
  { code: 'm10_audit_log', name: 'Audit Log Viewer', description: 'Read-only audit activity and controlled exports', module_group: 'System', icon: 'clock-history', route_path: '/erp/system/audit', sort_order: 390, available_actions: ['view', 'export'], dependencies: [] },
  { code: 'm11_system_settings', name: 'System Settings', description: 'Application-wide settings and configuration', module_group: 'System', icon: 'tools', route_path: '/erp/system/settings', sort_order: 400, available_actions: ['view', 'edit', 'administer'], dependencies: [] },

  // Registered extension points remain inactive until separately approved.
  ...[
    ['future_hr_management', 'HR Management', 'Staff records, leave and personnel records', 'people', '/erp/future/hr'],
    ['future_inventory_management', 'Inventory Management', 'Stock, receipts, issues and reorder alerts', 'boxes', '/erp/future/inventory'],
    ['future_asset_register', 'Asset Register', 'Organizational asset custody and lifecycle', 'pc-display', '/erp/future/assets'],
    ['future_monitoring_evaluation', 'Monitoring and Evaluation', 'Indicators, outputs and donor reporting', 'clipboard-data', '/erp/future/monitoring'],
    ['future_surveillance_operations_support', 'Surveillance Operations Support', 'Field logistics only; no patient or case data', 'radar', '/erp/future/surveillance-operations'],
  ].map(([code, name, description, icon, route_path], i) => ({ code, name, description, module_group: 'ERP', icon, route_path, sort_order: 800 + i * 10, available_actions: ALL_ACTIONS, dependencies: [], is_active: false })),

  // System Administration
  { code: 'sys_users', name: 'User Management', description: 'Manage staff accounts, profiles, 2FA and granular permissions', module_group: 'System', icon: 'person-badge', route_path: '/erp/system/users', sort_order: 200, available_actions: ['view', 'create', 'edit', 'administer'], dependencies: [] },
  { code: 'sys_roles', name: 'Roles & Permissions', description: 'Configure reusable permission templates', module_group: 'System', icon: 'shield-check', route_path: '/erp/system/roles', sort_order: 210, available_actions: ['view', 'create', 'edit', 'administer'], dependencies: ['sys_users'] },
  { code: 'sys_modules', name: 'Module Registry', description: 'Inspect and configure registered ERP, CMS and System modules', module_group: 'System', icon: 'diagram-3', route_path: '/erp/system/modules', sort_order: 220, available_actions: ['view', 'edit', 'administer'], dependencies: [] },
  { code: 'sys_approval_workflows', name: 'Approval Workflows', description: 'Configure approval stages, approver assignments and monetary thresholds', module_group: 'System', icon: 'diagram-3', route_path: '/erp/system/approval-workflows', sort_order: 225, available_actions: ['view', 'create', 'edit', 'administer'], dependencies: [] },
  { code: 'sys_security', name: 'Security & 2FA', description: 'Two-factor authentication, active sessions, login attempts and password policy', module_group: 'System', icon: 'shield-check', route_path: '/erp/security/2fa', sort_order: 228, available_actions: ['view', 'edit', 'administer'], dependencies: [] },
];

function getNavigationGroup(module) {
  if (['erp_workspace', 'erp_approvals', 'erp_notifications', 'erp_search'].includes(module.code)) return 'MAIN';
  if (['sys_users', 'sys_roles', 'sys_modules', 'sys_approval_workflows', 'sys_security'].includes(module.code)) return 'SYSTEM ADMINISTRATION';
  if (module.code === 'cms' || module.module_group === 'CMS') return 'CONTENT MANAGEMENT (CMS)';
  if (module.code === 'm1_grants_projects_budgets') return 'PROGRAMME MANAGEMENT';
  if (['m2_travel_requisitions', 'm3_btor'].includes(module.code)) return 'TRAVEL MANAGEMENT';
  if (['m4_procurement', 'm5_suppliers'].includes(module.code)) return 'PROCUREMENT MANAGEMENT';
  if (['m6_invoices', 'm7_payments', 'future_payroll', 'm12_income_expenses', 'm8_bank_reconciliation'].includes(module.code)) return 'FINANCIAL MANAGEMENT';
  if (['m9_reports_dashboards', 'm10_audit_log'].includes(module.code)) return 'REPORTING & GOVERNANCE';
  if (module.code === 'm11_system_settings') return 'CONFIGURATION';
  return 'Operations';
}

const ROLE_TEMPLATES = [
  {
    code: 'super_admin',
    name: 'Super Administrator',
    description: 'Full system, module, user and CMS administration. Cannot approve business documents without explicit workflow step assignment.',
    is_system: true,
    require_2fa: true,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_approvals', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_documents', actions: ['view', 'create', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'm12_income_expenses', actions: ['view', 'export', 'administer'], record_scope: 'all' },
      { module_code: 'cms', actions: CMS_ACTIONS, record_scope: 'all', cms_sections: CMS_FULL_GRANTS },
      { module_code: 'sys_users', actions: ['view', 'create', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'sys_roles', actions: ['view', 'create', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'sys_modules', actions: ['view', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'sys_approval_workflows', actions: ['view', 'create', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'sys_security', actions: ['view', 'edit', 'administer'], record_scope: 'all' },
      { module_code: 'm10_audit_log', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm11_system_settings', actions: ['view', 'edit', 'administer'], record_scope: 'all' },
    ],
  },
  {
    code: 'cms_editor',
    name: 'CMS Content Manager',
    description: 'Manages public website content modules (CMS) inside the ERP without access to ERP finance or system admin.',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'own' },
      { module_code: 'cms', actions: ['view', 'create', 'edit', 'publish', 'unpublish', 'archive', 'export'], record_scope: 'all', cms_sections: Object.fromEntries(CMS_SECTIONS.map((s) => [s.code, { actions: ['view', 'create', 'edit', 'publish', 'unpublish', 'archive', 'export'], record_scope: 'all' }])) },
    ],
  },
  {
    code: 'executive',
    name: 'Executive',
    description: 'Organizational oversight and executive approvals',
    is_system: true,
    require_2fa: true,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_approvals', actions: ['view', 'approve', 'reject'], record_scope: 'all' },
      { module_code: 'erp_documents', actions: ['view'], record_scope: 'all' },
      { module_code: 'm1_grants_projects_budgets', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm2_travel_requisitions', actions: ['view', 'approve', 'reject'], record_scope: 'all' },
      { module_code: 'm3_btor', actions: ['view'], record_scope: 'all' },
      { module_code: 'm4_procurement', actions: ['view', 'approve', 'reject'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm12_income_expenses', actions: ['view', 'export'], record_scope: 'all' },
    ],
  },
  {
    code: 'finance_manager',
    name: 'Finance Manager',
    description: 'Finance oversight, approvals, settings and reconciliation sign-off',
    is_system: true,
    require_2fa: true,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_approvals', actions: ['view', 'approve', 'reject'], record_scope: 'all' },
      { module_code: 'erp_documents', actions: ['view', 'create', 'edit'], record_scope: 'all' },
      { module_code: 'm1_grants_projects_budgets', actions: ['view', 'create', 'edit', 'export'], record_scope: 'all' },
      { module_code: 'm6_invoices', actions: ['view', 'create', 'edit', 'approve', 'reject', 'export'], record_scope: 'all' },
      { module_code: 'm7_payments', actions: ['view', 'create', 'edit', 'approve', 'reject', 'export'], record_scope: 'all' },
      { module_code: 'future_payroll', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'export', 'administer'], record_scope: 'all' },
      { module_code: 'm12_income_expenses', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'export', 'administer'], record_scope: 'all' },
      { module_code: 'm8_bank_reconciliation', actions: ['view', 'create', 'edit', 'approve', 'export'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'all' },
    ],
  },
  {
    code: 'finance_officer',
    name: 'Finance Officer',
    description: 'Financial operations, invoice capture, payment execution and reconciliation',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_approvals', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'department' },
      { module_code: 'm1_grants_projects_budgets', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm6_invoices', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm7_payments', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'future_payroll', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm12_income_expenses', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm8_bank_reconciliation', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'department' },
    ],
  },
  {
    code: 'project_manager',
    name: 'Project Manager',
    description: 'Project budget management and project-level operational approvals',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'project' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'project' },
      { module_code: 'erp_approvals', actions: ['view', 'approve', 'reject'], record_scope: 'project' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'project' },
      { module_code: 'm1_grants_projects_budgets', actions: ['view', 'create', 'edit', 'export'], record_scope: 'project' },
      { module_code: 'm2_travel_requisitions', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject'], record_scope: 'project' },
      { module_code: 'm3_btor', actions: ['view', 'approve', 'reject'], record_scope: 'project' },
      { module_code: 'm4_procurement', actions: ['view', 'create', 'submit', 'approve', 'reject'], record_scope: 'project' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'project' },
      { module_code: 'm12_income_expenses', actions: ['view', 'export'], record_scope: 'project' },
    ],
  },
  {
    code: 'project_officer',
    name: 'Project Officer',
    description: 'Project activity execution and request submission',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'team' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'team' },
      { module_code: 'm1_grants_projects_budgets', actions: ['view'], record_scope: 'project' },
      { module_code: 'm2_travel_requisitions', actions: ['view', 'create', 'edit', 'submit'], record_scope: 'own' },
      { module_code: 'm3_btor', actions: ['view', 'create', 'edit', 'submit'], record_scope: 'own' },
      { module_code: 'm4_procurement', actions: ['view', 'create', 'edit', 'submit'], record_scope: 'team' },
    ],
  },
  {
    code: 'procurement_manager',
    name: 'Procurement Manager',
    description: 'Procurement oversight, sourcing validation and PO approvals',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_approvals', actions: ['view', 'approve', 'reject'], record_scope: 'all' },
      { module_code: 'erp_documents', actions: ['view', 'create', 'edit'], record_scope: 'all' },
      { module_code: 'm4_procurement', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'export'], record_scope: 'all' },
      { module_code: 'm5_suppliers', actions: ['view', 'create', 'edit', 'approve', 'reject', 'export'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'all' },
    ],
  },
  {
    code: 'procurement_officer',
    name: 'Procurement Officer',
    description: 'Requisitions, quotations, PO drafting and GRN recording',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'department' },
      { module_code: 'm4_procurement', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm5_suppliers', actions: ['view', 'create', 'edit', 'submit', 'export'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'department' },
    ],
  },
  {
    code: 'department_manager',
    name: 'Department Manager',
    description: 'Department-level oversight and reporting-manager approvals',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'department' },
      { module_code: 'erp_approvals', actions: ['view', 'approve', 'reject'], record_scope: 'department' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'department' },
      { module_code: 'm2_travel_requisitions', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject'], record_scope: 'department' },
      { module_code: 'm3_btor', actions: ['view', 'create', 'edit', 'submit', 'approve', 'reject'], record_scope: 'department' },
    ],
  },
  {
    code: 'staff_member',
    name: 'Staff Member',
    description: 'Standard staff member with own-record access',
    is_system: true,
    require_2fa: false,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'own' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'own' },
      { module_code: 'erp_documents', actions: ['view', 'create'], record_scope: 'own' },
      { module_code: 'm2_travel_requisitions', actions: ['view', 'create', 'edit', 'submit'], record_scope: 'own' },
      { module_code: 'm3_btor', actions: ['view', 'create', 'edit', 'submit'], record_scope: 'own' },
      { module_code: 'future_payroll', actions: ['view', 'export'], record_scope: 'own' },
    ],
  },
  {
    code: 'auditor',
    name: 'Auditor',
    description: 'Read-only access to audit trail and authorized organizational records',
    is_system: true,
    require_2fa: true,
    permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_search', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_approvals', actions: ['view'], record_scope: 'all' },
      { module_code: 'erp_documents', actions: ['view'], record_scope: 'all' },
      { module_code: 'm9_reports_dashboards', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm10_audit_log', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'future_payroll', actions: ['view', 'export'], record_scope: 'all' },
      { module_code: 'm12_income_expenses', actions: ['view', 'export'], record_scope: 'all' },
    ],
  },
];

for (const role of ROLE_TEMPLATES) {
  role.permissions.push({ module_code: 'erp_notifications', actions: ['view', 'edit'], record_scope: 'own' });
}

async function applyRoleTemplateToUser(client, userId, roleTemplateId, grantedByUserId = null) {
  const tplPerms = (await client.query(
    'SELECT module_code, actions, record_scope, cms_sections FROM erp_role_template_permissions WHERE role_template_id = $1',
    [roleTemplateId],
  )).rows;

  await client.query('DELETE FROM erp_user_permissions WHERE user_id = $1', [userId]);
  for (const p of tplPerms) {
    await client.query(
      `INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope, granted_by, cms_sections)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id, module_code) DO UPDATE SET
         actions = EXCLUDED.actions,
         record_scope = EXCLUDED.record_scope,
         cms_sections = EXCLUDED.cms_sections,
         granted_by = EXCLUDED.granted_by,
         updated_at = NOW()`,
      [userId, p.module_code, JSON.stringify(p.actions), p.record_scope, grantedByUserId, JSON.stringify(p.cms_sections || {})],
    );
  }
  await client.query(
    'INSERT INTO erp_user_role_assignments (user_id, role_template_id, assigned_by) VALUES ($1,$2,$3)',
    [userId, roleTemplateId, grantedByUserId],
  );
}

async function seedErpFoundation() {
  return db.withTransaction(async (client) => {
    // 1. Departments & Locations
    const departments = [
      ['EXEC', 'Executive & Governance', 'Institutional leadership and governance'],
      ['SURV', 'Epidemic Intelligence & Surveillance', 'Public health intelligence and surveillance operations'],
      ['FIN', 'Finance & Administration', 'Financial management, grants, payments and compliance'],
      ['PROC', 'Procurement & Supply Chain', 'Sourcing, supplier management and purchasing'],
      ['OPS', 'Operations & Field Programs', 'Program delivery and field coordination'],
      ['COMMS', 'Communications & Digital CMS', 'Public communications and website publishing'],
    ];
    for (const [code, name, desc] of departments) {
      await client.query(
        `INSERT INTO erp_departments (code, name, description)
         VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING`,
        [code, name, desc],
      );
    }

    const locations = [
      ['NBO-HQ', 'Nairobi HQ (Westlands)', 'hq', 'Nairobi', 'Kenya'],
      ['KE-FIELD', 'Kenya Regional Field Operations', 'field_site', '', 'Kenya'],
    ];
    for (const [code, name, locType, county, country] of locations) {
      await client.query(
        `INSERT INTO erp_locations (code, name, location_type, county, country)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (code) DO NOTHING`,
        [code, name, locType, county, country],
      );
    }

    // 2. Module Registry
    for (const m of MODULES) {
      await client.query(
        `INSERT INTO erp_modules (code, name, description, module_group, navigation_group, icon, route_path, sort_order, is_active, available_actions, dependencies, sections)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           module_group = EXCLUDED.module_group,
           navigation_group = EXCLUDED.navigation_group,
           icon = EXCLUDED.icon,
           route_path = EXCLUDED.route_path,
           sort_order = EXCLUDED.sort_order,
           available_actions = EXCLUDED.available_actions,
           dependencies = EXCLUDED.dependencies,
           sections = EXCLUDED.sections,
           updated_at = NOW()`,
        [m.code, m.name, m.description, m.module_group, getNavigationGroup(m), m.icon, m.route_path, m.sort_order, m.is_active !== false, JSON.stringify(m.available_actions), JSON.stringify(m.dependencies), JSON.stringify(m.sections || [])],
      );
    }

    // 3. Role Templates (seeded idempotently without altering user permissions on existing users)
    for (const tpl of ROLE_TEMPLATES) {
      const existingTpl = (await client.query('SELECT id FROM erp_role_templates WHERE code = $1', [tpl.code])).rows[0];
      let tplId;
      if (!existingTpl) {
        tplId = (await client.query(
          `INSERT INTO erp_role_templates (code, name, description, is_system, require_2fa)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [tpl.code, tpl.name, tpl.description, tpl.is_system, tpl.require_2fa],
        )).rows[0].id;
        for (const p of tpl.permissions) {
          await client.query(
          `INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT (role_template_id, module_code) DO UPDATE SET
               actions = EXCLUDED.actions, record_scope = EXCLUDED.record_scope, cms_sections = EXCLUDED.cms_sections`,
            [tplId, p.module_code, JSON.stringify(p.actions), p.record_scope, JSON.stringify(p.cms_sections || {})],
          );
        }
      }
    }

    // Super Administrators receive explicit grants for active registry modules
    // and registered future extension points. Future modules remain inactive,
    // so these grants do not expose them until they are activated. Approval
    // authority is still assigned independently by the approval engine.
    const superAdminTemplateId = (await client.query(
      "SELECT id FROM erp_role_templates WHERE code = 'super_admin' AND is_active = TRUE",
    )).rows[0]?.id;
    if (superAdminTemplateId) {
      await client.query("DELETE FROM erp_role_template_permissions WHERE role_template_id=$1 AND module_code='future_payroll'", [superAdminTemplateId]);
      const activeModules = (await client.query(
        "SELECT code, available_actions, sections FROM erp_modules WHERE (is_active = TRUE OR code LIKE 'future_%') AND code NOT IN ('future_payroll','m12_income_expenses')",
      )).rows;
      for (const module of activeModules) {
        const actions = (Array.isArray(module.available_actions) ? module.available_actions : ['view'])
          .filter((action) => module.code !== 'future_payroll' || action !== 'approve');
        const sections = module.code === 'cms'
          ? Object.fromEntries((Array.isArray(module.sections) ? module.sections : []).map((section) => [
            section.code,
            { actions, record_scope: 'all' },
          ]))
          : {};
        await client.query(
          `INSERT INTO erp_role_template_permissions
             (role_template_id, module_code, actions, record_scope, cms_sections)
           VALUES ($1,$2,$3,'all',$4)
           ON CONFLICT (role_template_id, module_code) DO UPDATE SET
             actions = EXCLUDED.actions,
             record_scope = EXCLUDED.record_scope,
             cms_sections = EXCLUDED.cms_sections`,
          [superAdminTemplateId, module.code, JSON.stringify(actions), JSON.stringify(sections)],
        );
      }
    }

    // 4. Bridge existing admins -> erp_users (if not yet bridged)
    const superAdminTpl = (await client.query("SELECT id FROM erp_role_templates WHERE code = 'super_admin'")).rows[0];
    const execDept = (await client.query("SELECT id FROM erp_departments WHERE code = 'EXEC'")).rows[0];
    const hqLoc = (await client.query("SELECT id FROM erp_locations WHERE code = 'NBO-HQ'")).rows[0];

    const legacyAdmins = (await client.query('SELECT * FROM admins ORDER BY id ASC')).rows;
    for (const adm of legacyAdmins) {
      const existingUser = (await client.query('SELECT id FROM erp_users WHERE admin_id = $1 OR email = $2', [adm.id, adm.email.toLowerCase()])).rows[0];
      if (!existingUser) {
        const created = (await client.query(
          `INSERT INTO erp_users
             (admin_id, staff_number, email, password_hash, full_name, job_title,
              department_id, location_id, status, is_super_admin, require_2fa)
           VALUES ($1,$2,$3,$4,$5,'Super Administrator',$6,$7,'active',TRUE,TRUE)
           RETURNING id`,
          [adm.id, `CGP-ADM-${String(adm.id).padStart(3, '0')}`, adm.email.toLowerCase(), adm.password_hash, adm.name || 'CGP Administrator', execDept?.id || null, hqLoc?.id || null],
        )).rows[0];
        if (superAdminTpl) {
          await applyRoleTemplateToUser(client, created.id, superAdminTpl.id, null);
        }
      }
    }
    const superAdmins = (await client.query("SELECT id FROM erp_users WHERE is_super_admin=TRUE AND status='active'")).rows;
    for (const admin of superAdmins) {
      await client.query(
        `INSERT INTO erp_user_permissions(user_id,module_code,actions,record_scope,granted_by,cms_sections)
         VALUES($1,'m12_income_expenses','[\"view\",\"export\",\"administer\"]'::jsonb,'all',NULL,'{}'::jsonb)
         ON CONFLICT(user_id,module_code) DO NOTHING`,
        [admin.id],
      );
    }

    // 5. Currencies (KES default + USD, EUR, GBP)
    const currencies = [
      ['KES', 'Kenyan Shilling', 'KES', 2, true],
      ['USD', 'US Dollar', '$', 2, false],
      ['EUR', 'Euro', '€', 2, false],
      ['GBP', 'British Pound', '£', 2, false],
    ];
    for (const [code, name, symbol, decimals, isDefault] of currencies) {
      await client.query(
        `INSERT INTO erp_currencies (code, name, symbol, decimal_places, is_default, is_active)
         VALUES ($1,$2,$3,$4,$5,TRUE) ON CONFLICT (code) DO NOTHING`,
        [code, name, symbol, decimals, isDefault],
      );
    }

    // 6. Provisional Financial Year (July-June, marked provisional pending CGP confirmation)
    await client.query(
      `INSERT INTO erp_financial_years (code, name, start_date, end_date, is_active, is_closed, is_provisional)
       VALUES ('FY2026-27', 'FY 2026/2027 (Provisional July–June)', '2026-07-01', '2027-06-30', TRUE, FALSE, TRUE)
       ON CONFLICT (code) DO NOTHING`,
    );

    // 7. Provisional Kenya Tax Rules (editable, marked is_confirmed=false until CGP confirms)
    const taxSeeds = [
      ['KE-VAT-STD', 'Kenya VAT Standard (Pending Confirmation)', 'vat', 16.0, 'exclusive', '2026-01-01', false, 'Provisional Kenya standard VAT rate; confirm applicability before invoice posting'],
      ['KE-VAT-ZERO', 'Zero-Rated / Donor Exempt VAT', 'vat', 0.0, 'exclusive', '2026-01-01', true, 'Zero-rated tax category'],
      ['KE-WHT-CONSULT', 'Kenya Withholding Tax - Consultancy/Services (Pending Confirmation)', 'wht', 5.0, 'exclusive', '2026-01-01', false, 'Provisional Kenya resident professional/consultancy WHT; confirm with Finance'],
    ];
    for (const [code, name, type, rate, mode, eff, confirmed, notes] of taxSeeds) {
      await client.query(
        `INSERT INTO erp_tax_rates (code, name, tax_type, rate_percent, calculation_mode, effective_from, is_active, is_confirmed, notes)
         VALUES ($1,$2,$3,$4,$5,$6::date,TRUE,$7,$8) ON CONFLICT (code) DO NOTHING`,
        [code, name, type, rate, mode, eff, confirmed, notes],
      );
    }

    // 8. Number Sequences
    const seriesList = ['TR', 'BTOR', 'PR', 'PO', 'INV', 'PAY', 'INC'];
    for (const s of seriesList) {
      await client.query(
        `INSERT INTO erp_number_sequences (series_code, prefix, fiscal_year_code, last_number, padding)
         VALUES ($1,$1,'FY2026-27',0,4) ON CONFLICT (series_code, fiscal_year_code) DO NOTHING`,
        [s],
      );
    }

    // 9. Provisional Approval Workflows (unconfirmed until CGP defines thresholds & approvers)
    const wfSeeds = [
      ['WF-TR-DEFAULT', 'Travel Requisition Approval (Pending CGP Confirmation)', 'travel_requisition'],
      ['WF-PR-DEFAULT', 'Purchase Requisition Approval (Pending CGP Confirmation)', 'purchase_requisition'],
      ['WF-PO-DEFAULT', 'Purchase Order Approval (Pending CGP Confirmation)', 'purchase_order'],
      ['WF-INV-DEFAULT', 'Supplier Invoice Approval (Pending CGP Confirmation)', 'invoice'],
      ['WF-PAY-DEFAULT', 'Payment Voucher Approval (Pending CGP Confirmation)', 'payment_request'],
      ['WF-PAYROLL-DEFAULT', 'Payroll Approval (Pending Finance Configuration)', 'payroll_run'],
      ['WF-INC-DEFAULT', 'Other Income Approval (Pending Finance Configuration)', 'income_entry'],
    ];
    for (const [code, name, docType] of wfSeeds) {
      await client.query(
        `INSERT INTO erp_approval_workflows (code, name, document_type, currency, is_confirmed, is_active)
         VALUES ($1,$2,$3,'KES',FALSE,TRUE) ON CONFLICT (code) DO NOTHING`,
        [code, name, docType],
      );
    }

    // 10. System Settings
    const settingsSeeds = [
      ['organization_profile', 'organization', { name: 'Center for Global Health & Pandemic Intelligence', abbr: 'CGHPI', default_currency: 'KES', location: 'Westlands, Nairobi, Kenya', clinical_data_prohibited: true }, 'Core organization details', true],
      ['financial_policy', 'financial', { default_currency: 'KES', supported_currencies: ['KES', 'USD', 'EUR', 'GBP'], provisional_fy: 'July–June', budget_warning_threshold_pct: 80, block_over_budget: true }, 'Kenya financial defaults (FY pending confirmation)', false],
      ['approval_policy', 'approvals', { block_incomplete_workflows: true, thresholds_confirmed: false, default_escalation_hours: 48 }, 'Approval engine policy; thresholds pending CGP confirmation', false],
      ['document_policy', 'documents', { max_file_size_mb: 10, allowed_extensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.csv', '.xlsx', '.docx', '.doc', '.txt'] }, 'Private document upload constraints', true],
      ['travel_policy', 'travel', { btor_deadline_working_days: 5, per_diem_rates_confirmed: false }, 'Travel & BTOR compliance defaults', false],
    ];
    for (const [key, cat, val, desc, confirmed] of settingsSeeds) {
      await client.query(
        `INSERT INTO erp_system_settings (setting_key, category, value_json, description, is_confirmed)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (setting_key) DO NOTHING`,
        [key, cat, JSON.stringify(val), desc, confirmed],
      );
    }

    // 11. Email Templates
    const emailTemplates = [
      ['approval_assigned', 'Approval Assigned', 'Action Required: {{document_number}} awaiting your approval', '<p>Hello {{recipient_name}},</p><p>{{message}}</p><p>Open in CGP ERP: {{action_url}}</p>', 'Hello {{recipient_name}},\n\n{{message}}\n\nOpen: {{action_url}}'],
      ['approval_approved', 'Request Approved', 'Approved: {{document_number}}', '<p>Hello {{recipient_name}},</p><p>{{message}}</p>', 'Hello {{recipient_name}},\n\n{{message}}'],
      ['approval_rejected', 'Request Rejected', 'Rejected: {{document_number}}', '<p>Hello {{recipient_name}},</p><p>{{message}}</p><p>Reason: {{reason}}</p>', 'Hello {{recipient_name}},\n\n{{message}}\nReason: {{reason}}'],
      ['approval_returned', 'Request Returned for Correction', 'Returned for Correction: {{document_number}}', '<p>Hello {{recipient_name}},</p><p>{{message}}</p><p>Reason: {{reason}}</p>', 'Hello {{recipient_name}},\n\n{{message}}\nReason: {{reason}}'],
      ['user_invited', 'ERP Account Invitation', 'Welcome to CGP ERP', '<p>Hello {{recipient_name}},</p><p>Your CGP ERP account has been created. Please sign in at {{action_url}}.</p>', 'Hello {{recipient_name}}, your CGP ERP account has been created. Sign in at {{action_url}}.'],
    ];
    for (const [code, name, subj, html, txt] of emailTemplates) {
      await client.query(
        `INSERT INTO erp_email_templates (code, name, subject_template, body_html_template, body_text_template)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (code) DO NOTHING`,
        [code, name, subj, html, txt],
      );
    }
  });
}

module.exports = {
  ALL_ACTIONS,
  MODULES,
  ROLE_TEMPLATES,
  applyRoleTemplateToUser,
  seedErpFoundation,
};
