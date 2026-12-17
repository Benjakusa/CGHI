const { hasPermission } = require('../middleware/erpAuth');

const SIDEBAR_GROUPS = [
  {
    key: 'MAIN',
    label: 'MAIN',
    items: [
      { key: 'dashboard_overview', label: 'Dashboard Overview', icon: 'speedometer2', route: '/erp', moduleCode: 'erp_workspace', action: 'view', alwaysVisible: true },
      { key: 'notifications', label: 'Notifications', icon: 'envelope', route: '/erp/notifications', moduleCode: 'erp_notifications', action: 'view', badgeKey: 'unreadNotifications' },
      { key: 'global_search', label: 'Global Search', icon: 'search', route: '/erp/search', moduleCode: 'erp_search', action: 'view' },
    ],
  },
  {
    key: 'SYSTEM ADMINISTRATION',
    label: 'SYSTEM ADMINISTRATION',
    items: [
      { key: 'user_management', label: 'User Management', icon: 'person-badge', route: '/erp/system/users', moduleCode: 'sys_users', action: 'view' },
      { key: 'roles_permissions', label: 'Roles & Permissions', icon: 'shield-check', route: '/erp/system/roles', moduleCode: 'sys_roles', action: 'view' },
      { key: 'module_registry', label: 'Module Registry', icon: 'diagram-3', route: '/erp/system/modules', moduleCode: 'sys_modules', action: 'view' },
      { key: 'approval_workflows', label: 'Approval Workflows', icon: 'check-circle-fill', route: '/erp/system/approval-workflows', moduleCode: 'sys_approval_workflows', action: 'view', badgeKey: 'unconfirmedWorkflows' },
      { key: 'security_2fa', label: 'Security & 2FA', icon: 'shield-check', route: '/erp/security/2fa', moduleCode: 'sys_security', action: 'view' },
    ],
  },
  {
    key: 'CONTENT MANAGEMENT (CMS)',
    label: 'CONTENT MANAGEMENT (CMS)',
    items: [
      { key: 'cms_overview', label: 'CMS Overview', icon: 'globe', route: '/erp/cms', moduleCode: 'cms', action: 'view' },
      { key: 'cms_heroes', label: 'Homepage Heroes', icon: 'images', route: '/erp/cms/heroes', moduleCode: 'cms_heroes', cmsSection: 'heroes', action: 'view' },
      { key: 'cms_news', label: 'News & Insights', icon: 'newspaper', route: '/erp/cms/news', moduleCode: 'cms_news', cmsSection: 'news', action: 'view' },
      { key: 'cms_partners', label: 'Partners', icon: 'building', route: '/erp/cms/partners', moduleCode: 'cms_partners', cmsSection: 'partners', action: 'view' },
      { key: 'cms_careers_jobs', label: 'Careers / Jobs', icon: 'inbox', route: '/erp/cms/careers-jobs', moduleCode: 'cms_enquiries', cmsSection: 'careers_jobs', action: 'view' },
      { key: 'cms_resources', label: 'Resources', icon: 'file-earmark-pdf', route: '/erp/cms/resources', moduleCode: 'cms_resources', cmsSection: 'resources', action: 'view' },
      { key: 'cms_career', label: 'Career', icon: 'briefcase-fill', route: '/erp/cms/career', moduleCode: 'cms', cmsSection: 'career', action: 'view' },
      { key: 'cms_job_adverts', label: 'Job Adverts', icon: 'briefcase', route: '/erp/cms/job-adverts', moduleCode: 'cms_careers', cmsSection: 'job_adverts', action: 'view' },
      { key: 'cms_team', label: 'Leadership & Team', icon: 'people', route: '/erp/cms/team', moduleCode: 'cms_team', cmsSection: 'leadership_team', action: 'view' },
    ],
  },
  {
    key: 'PROGRAMME MANAGEMENT',
    label: 'PROGRAMME MANAGEMENT',
    items: [
      { key: 'grants_projects_budgets', label: 'Grants, Projects & Budgets', icon: 'cash-stack', route: '/erp/grants', moduleCode: 'm1_grants_projects_budgets', action: 'view' },
    ],
  },
  {
    key: 'TRAVEL MANAGEMENT',
    label: 'TRAVEL MANAGEMENT',
    items: [
      { key: 'travel_requisitions', label: 'Travel Requisitions', icon: 'geo-alt', route: '/erp/travel', moduleCode: 'm2_travel_requisitions', action: 'view' },
      { key: 'btor', label: 'Back-to-Office Reports (BTOR)', icon: 'journal-text', route: '/erp/btor', moduleCode: 'm3_btor', action: 'view' },
    ],
  },
  {
    key: 'PROCUREMENT MANAGEMENT',
    label: 'PROCUREMENT MANAGEMENT',
    items: [
      { key: 'procurement', label: 'Procurement', icon: 'clipboard-data', route: '/erp/procurement', moduleCode: 'm4_procurement', action: 'view' },
      { key: 'suppliers', label: 'Suppliers', icon: 'buildings-fill', route: '/erp/suppliers', moduleCode: 'm5_suppliers', action: 'view' },
    ],
  },
  {
    key: 'FINANCIAL MANAGEMENT',
    label: 'FINANCIAL MANAGEMENT',
    items: [
      { key: 'invoices', label: 'Invoices', icon: 'file-earmark-text', route: '/erp/invoices', moduleCode: 'm6_invoices', action: 'view' },
      { key: 'payments', label: 'Payments', icon: 'cash-stack', route: '/erp/payments', moduleCode: 'm7_payments', action: 'view' },
      { key: 'payroll', label: 'Payroll', icon: 'people-fill', route: '/erp/payroll', moduleCode: 'future_payroll', action: 'view' },
      { key: 'income_expenses', label: 'Income & Expenses', icon: 'graph-up-arrow', route: '/erp/income-expenses', moduleCode: 'm12_income_expenses', action: 'view' },
      { key: 'bank_reconciliation', label: 'Bank Reconciliation', icon: 'bank', route: '/erp/bank-reconciliation', moduleCode: 'm8_bank_reconciliation', action: 'view' },
    ],
  },
  {
    key: 'REPORTING & GOVERNANCE',
    label: 'REPORTING & GOVERNANCE',
    items: [
      { key: 'reports_dashboards', label: 'Reports & Executive Dashboards', icon: 'graph-up-arrow', route: '/erp/reports', moduleCode: 'm9_reports_dashboards', action: 'view' },
      { key: 'audit_log', label: 'Audit Log', icon: 'clock-history', route: '/erp/system/audit', moduleCode: 'm10_audit_log', action: 'view' },
    ],
  },
  {
    key: 'CONFIGURATION',
    label: 'CONFIGURATION',
    items: [
      { key: 'system_settings', label: 'System Settings', icon: 'tools', route: '/erp/system/settings', moduleCode: 'm11_system_settings', action: 'view' },
    ],
  },
  {
    key: 'ACCOUNT',
    label: 'ACCOUNT',
    items: [
      { key: 'my_profile', label: 'My Profile', icon: 'person', route: '/erp/account/profile', alwaysVisible: true },
      { key: 'change_password', label: 'Change Password', icon: 'person-fill-check', route: '/erp/account/password', alwaysVisible: true },
      { key: 'logout', label: 'Logout', icon: 'box-arrow-right', route: '#logout', actionType: 'logout', alwaysVisible: true },
    ],
  },
];

function checkItemAuthorized(item, { activeModuleCodes, permissions }) {
  if (item.alwaysVisible) return true;
  if (item.cmsSection) {
    if (!activeModuleCodes.has('cms')) return false;
    const cmsPerm = permissions?.cms;
    const secPerm = cmsPerm?.sections?.[item.cmsSection];
    return Boolean(cmsPerm?.actions?.includes('view') && secPerm?.actions?.includes('view'));
  }
  if (!activeModuleCodes.has(item.moduleCode)) return false;
  return hasPermission(permissions, item.moduleCode, item.action || 'view');
}

function resolveDashboardProfile(user, permissions) {
  if (user?.is_super_admin) return 'super_admin';
  const tpl = user?.role_template_code;
  if (tpl === 'executive') return 'executive';
  if (tpl === 'finance_manager' || tpl === 'finance_officer') return 'finance';
  if (tpl === 'project_manager' || tpl === 'project_officer') return 'project_manager';
  if (tpl === 'procurement_manager' || tpl === 'procurement_officer') return 'procurement';
  if (tpl === 'auditor') return 'auditor';
  if (tpl === 'cms_editor') return 'cms_editor';

  // Fallback inference strictly from actual module permissions
  if (hasPermission(permissions, 'm10_audit_log', 'view') && !hasPermission(permissions, 'm6_invoices', 'create')) return 'auditor';
  if (hasPermission(permissions, 'm6_invoices', 'view') || hasPermission(permissions, 'm7_payments', 'view') || hasPermission(permissions, 'm8_bank_reconciliation', 'view')) return 'finance';
  if (hasPermission(permissions, 'm4_procurement', 'view') || hasPermission(permissions, 'm5_suppliers', 'view')) return 'procurement';
  if (hasPermission(permissions, 'm1_grants_projects_budgets', 'view')) {
    return hasPermission(permissions, 'erp_approvals', 'approve') ? 'executive' : 'project_manager';
  }
  if (hasPermission(permissions, 'cms', 'view')) return 'cms_editor';
  return 'staff';
}

function buildSidebarForUser({ registryModules, permissions, user, badges = {} }) {
  const activeModuleCodes = new Set(registryModules.filter((m) => m.is_active !== false).map((m) => m.code));
  const groups = [];

  for (const group of SIDEBAR_GROUPS) {
    const visibleItems = group.items
      .filter((item) => checkItemAuthorized(item, { activeModuleCodes, permissions }))
      .map((item) => ({
        key: item.key,
        label: item.label,
        icon: item.icon,
        route: item.route,
        moduleCode: item.moduleCode || null,
        cmsSection: item.cmsSection || null,
        actionType: item.actionType || 'link',
        pending: Boolean(item.pending),
        badgeCount: item.badgeKey
          ? Number(badges[item.badgeKey] || 0) + (item.badgeKey === 'unreadNotifications' ? Number(badges.unreadChatMessages || 0) : 0)
          : 0,
      }));

    if (visibleItems.length > 0) {
      groups.push({
        key: group.key,
        label: group.label,
        items: visibleItems,
      });
    }
  }

  return {
    groups,
    profileType: resolveDashboardProfile(user, permissions),
  };
}

module.exports = {
  SIDEBAR_GROUPS,
  buildSidebarForUser,
  resolveDashboardProfile,
};
