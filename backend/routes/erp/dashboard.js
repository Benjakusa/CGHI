const express = require('express');
const db = require('../../db');
const { requireErpAuth, hasPermission, getPermissionScope } = require('../../middleware/erpAuth');
const { resolveDashboardProfile } = require('../../services/sidebarBuilder');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', async (req, res, next) => {
  try {
    const user = req.erpUser;
    const perms = req.permissions;
    const profileType = resolveDashboardProfile(user, perms);

    const activeModules = await db.all(
      'SELECT code, name, description, module_group, navigation_group, icon, route_path, sort_order FROM erp_modules WHERE is_active = TRUE ORDER BY sort_order ASC',
    );
    const accessibleModules = activeModules.filter((m) => hasPermission(perms, m.code, 'view'));

    const pendingModuleCodes = new Set([
      'm1_grants_projects_budgets',
      'm2_travel_requisitions',
      'm3_btor',
      'm4_procurement',
      'm5_suppliers',
      'm6_invoices',
      'm7_payments',
      'm8_bank_reconciliation',
    ]);
    const pendingModules = accessibleModules
      .filter((m) => pendingModuleCodes.has(m.code))
      .map((m) => ({
        code: m.code,
        name: m.name,
        description: m.description,
        route_path: m.route_path,
        navigation_group: m.navigation_group,
        actions: perms[m.code]?.actions || [],
        record_scope: perms[m.code]?.record_scope || 'own',
        status: 'Pending',
      }));

    // Common user workspace items
    const canViewNotifs = hasPermission(perms, 'erp_notifications', 'view');
    const canViewApprovals = hasPermission(perms, 'erp_approvals', 'view');

    const [unreadNotifications, recentNotifications, myRequests, assignedApprovals, ownDocsCount] = await Promise.all([
      canViewNotifs
        ? db.get('SELECT COUNT(*)::int AS c FROM erp_notifications WHERE user_id = $1 AND is_read = FALSE', [user.id]).then((r) => r?.c || 0)
        : 0,
      canViewNotifs
        ? db.all('SELECT id, event_type, module_code, title, message, action_url, is_read, created_at FROM erp_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 6', [user.id])
        : [],
      db.all(
        `SELECT ar.id, ar.document_type, ar.document_number, ar.title AS document_title, ar.amount, ar.currency, ar.status, ar.submitted_at, wf.name AS workflow_name
         FROM erp_approval_requests ar
         JOIN erp_approval_workflows wf ON wf.id = ar.workflow_id
         WHERE ar.requester_user_id = $1
         ORDER BY ar.submitted_at DESC LIMIT 8`,
        [user.id],
      ),
      canViewApprovals
        ? db.all(
          `SELECT ar.id, ar.document_type, ar.document_number, ar.title AS document_title, ar.amount, ar.currency, ar.status, ar.submitted_at,
                  req_u.full_name AS requester_name, wf.name AS workflow_name
           FROM erp_approval_requests ar
           JOIN erp_users req_u ON req_u.id = ar.requester_user_id
           JOIN erp_approval_workflows wf ON wf.id = ar.workflow_id
           WHERE ar.current_approver_user_id = $1 AND ar.status = 'pending'
           ORDER BY ar.submitted_at ASC LIMIT 10`,
          [user.id],
        )
        : [],
      hasPermission(perms, 'erp_documents', 'view')
        ? db.get('SELECT COUNT(*)::int AS c FROM erp_documents WHERE uploaded_by = $1', [user.id]).then((r) => r?.c || 0)
        : 0,
    ]);

    // Scope-respecting recent audit activity
    let recentActivity = [];
    if (hasPermission(perms, 'm10_audit_log', 'view')) {
      const auditScope = getPermissionScope(perms, 'm10_audit_log');
      if (auditScope === 'all') {
        recentActivity = await db.all(
          `SELECT id, created_at, actor_name, actor_email, module_code, module_section, record_type, record_id, record_number, action, reason
           FROM erp_audit_logs ORDER BY created_at DESC, id DESC LIMIT 10`,
        );
      } else {
        recentActivity = await db.all(
          `SELECT id, created_at, actor_name, actor_email, module_code, module_section, record_type, record_id, record_number, action, reason
           FROM erp_audit_logs WHERE actor_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 10`,
          [user.id],
        );
      }
    } else {
      recentActivity = await db.all(
        `SELECT id, created_at, actor_name, actor_email, module_code, module_section, record_type, record_id, record_number, action, reason
         FROM erp_audit_logs WHERE actor_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 8`,
        [user.id],
      );
    }

    // CMS summary only if user can view active CMS module
    let cmsSummary = null;
    const cmsActive = activeModules.some((m) => m.code === 'cms');
    if (cmsActive && hasPermission(perms, 'cms', 'view')) {
      const countPair = async (table) => {
        const row = await db.get(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE published = 1)::int AS published FROM ${table}`);
        return row || { total: 0, published: 0 };
      };
      const [heroes, news, partners, jobs, resources, team, applications, enquiries] = await Promise.all([
        countPair('heroes'),
        countPair('news'),
        countPair('partners'),
        countPair('jobs'),
        countPair('resources'),
        db.get('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE published = 1)::int AS published FROM team_members').then((r) => ({ total: r?.total || 0, published: r?.published || 0 })),
        db.get('SELECT COUNT(*)::int AS total FROM job_applications').then((r) => r?.total || 0),
        db.get("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'new')::int AS unread FROM contact_messages").then((r) => r || { total: 0, unread: 0 }),
      ]);
      cmsSummary = { heroes, news, partners, jobs, resources, team, applications, enquiries };
    }

    // System administration summary (gated strictly)
    let systemSummary = null;
    if (hasPermission(perms, 'sys_users', 'view') && hasPermission(perms, 'sys_modules', 'view')) {
      const [userRows, approvalRows, security, workflowCounts] = await Promise.all([
        db.all('SELECT status, COUNT(*)::int AS count FROM erp_users GROUP BY status ORDER BY status'),
        db.all('SELECT status, COUNT(*)::int AS count FROM erp_approval_requests GROUP BY status ORDER BY status'),
        db.get(
          `SELECT
             (SELECT COUNT(*)::int FROM erp_users WHERE is_super_admin = TRUE AND status = 'active') AS active_super_admins,
             (SELECT COUNT(*)::int FROM erp_users WHERE is_super_admin = TRUE AND status = 'active' AND require_2fa = TRUE AND totp_enabled = FALSE) AS super_admins_missing_totp,
             (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND locked_until > NOW()) AS locked_accounts,
             (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND access_expires_at > NOW() AND access_expires_at <= NOW() + INTERVAL '7 days') AS access_expiring_soon`,
        ),
        db.get(
          `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_confirmed = TRUE)::int AS confirmed
           FROM erp_approval_workflows WHERE is_active = TRUE`,
        ),
      ]);
      const usersByStatus = Object.fromEntries(userRows.map((r) => [r.status, r.count]));
      const approvalsByStatus = Object.fromEntries(approvalRows.map((r) => [r.status, r.count]));
      systemSummary = {
        users: {
          total: Object.values(usersByStatus).reduce((s, n) => s + n, 0),
          active: usersByStatus.active || 0,
          invited: usersByStatus.invited || 0,
          suspended: usersByStatus.suspended || 0,
          deactivated: usersByStatus.deactivated || 0,
          byStatus: usersByStatus,
        },
        activeModules: activeModules.length,
        approvalsByStatus,
        security: { ...security, needsSecondSuperAdmin: Number(security?.active_super_admins || 0) < 2 },
        workflows: workflowCounts || { total: 0, confirmed: 0 },
      };
    }

    // Scoped approval stats for Executive / Finance / PM / Auditor / Procurement
    let approvalStats = null;
    if (canViewApprovals || hasPermission(perms, 'm9_reports_dashboards', 'view')) {
      const scope = getPermissionScope(perms, canViewApprovals ? 'erp_approvals' : 'm9_reports_dashboards');
      if (scope === 'all') {
        const rows = await db.all('SELECT status, COUNT(*)::int AS count FROM erp_approval_requests GROUP BY status');
        approvalStats = Object.fromEntries(rows.map((r) => [r.status, r.count]));
      } else if (scope === 'department' && user.department_id) {
        const rows = await db.all(
          'SELECT status, COUNT(*)::int AS count FROM erp_approval_requests WHERE department_id = $1 OR requester_user_id = $2 OR current_approver_user_id = $2 GROUP BY status',
          [user.department_id, user.id],
        );
        approvalStats = Object.fromEntries(rows.map((r) => [r.status, r.count]));
      } else {
        const rows = await db.all(
          'SELECT status, COUNT(*)::int AS count FROM erp_approval_requests WHERE requester_user_id = $1 OR current_approver_user_id = $1 GROUP BY status',
          [user.id],
        );
        approvalStats = Object.fromEntries(rows.map((r) => [r.status, r.count]));
      }
    }

    // Auditor-specific metrics (if m10_audit_log:view)
    let auditorSummary = null;
    if (hasPermission(perms, 'm10_audit_log', 'view')) {
      const scope = getPermissionScope(perms, 'm10_audit_log');
      if (scope === 'all') {
        const [totalAudit, last24h, byModule] = await Promise.all([
          db.get('SELECT COUNT(*)::int AS c FROM erp_audit_logs').then((r) => r?.c || 0),
          db.get("SELECT COUNT(*)::int AS c FROM erp_audit_logs WHERE created_at > NOW() - INTERVAL '24 hours'").then((r) => r?.c || 0),
          db.all('SELECT module_code, COUNT(*)::int AS count FROM erp_audit_logs GROUP BY module_code ORDER BY count DESC LIMIT 8'),
        ]);
        auditorSummary = { totalAudit, last24h, byModule };
      }
    }

    // Live operational metrics from M1–M8 tables scoped to the user's permissions
    const operationalSummary = {};
    if (hasPermission(perms, 'm1_grants_projects_budgets', 'view')) {
      const m1 = await db.get(
        `SELECT
           (SELECT COALESCE(SUM(award_amount), 0)::numeric FROM erp_grants WHERE status = 'active') AS awarded_funding,
           (SELECT COALESCE(SUM(actual_amount), 0)::numeric FROM erp_grant_tranches) AS funding_received,
           (SELECT COALESCE(SUM(approved_amount), 0)::numeric FROM erp_budget_lines) AS approved_budget,
           (SELECT COALESCE(SUM(amount), 0)::numeric FROM erp_financial_postings WHERE entry_kind = 'actual') AS actual_expenditure,
           GREATEST(0, COALESCE((SELECT SUM(amount) FILTER (WHERE entry_kind = 'commitment') - COALESCE(SUM(amount) FILTER (WHERE entry_kind = 'commitment_release'), 0) FROM erp_financial_postings), 0))::numeric AS commitments,
           (SELECT COUNT(*)::int FROM erp_projects WHERE status = 'active') AS active_projects,
           (SELECT COUNT(*)::int FROM erp_grants WHERE status = 'active' AND end_date <= CURRENT_DATE + INTERVAL '90 days') AS grants_expiring_90d`,
      );
      operationalSummary.grants = {
        awardedFunding: Number(m1?.awarded_funding || 0),
        fundingReceived: Number(m1?.funding_received || 0),
        approvedBudget: Number(m1?.approved_budget || 0),
        actualExpenditure: Number(m1?.actual_expenditure || 0),
        commitments: Number(m1?.commitments || 0),
        availableBudget: Number(m1?.approved_budget || 0) - Number(m1?.actual_expenditure || 0) - Number(m1?.commitments || 0),
        activeProjects: m1?.active_projects || 0,
        grantsExpiring90d: m1?.grants_expiring_90d || 0,
      };
    }

    if (hasPermission(perms, 'm2_travel_requisitions', 'view') || hasPermission(perms, 'm3_btor', 'view')) {
      const trScope = getPermissionScope(perms, 'm2_travel_requisitions');
      const ownOnly = trScope === 'own';
      const m2 = await db.get(
        `SELECT
           (SELECT COUNT(*)::int FROM erp_travel_requisitions tr WHERE ($1 = FALSE OR tr.requester_user_id = $2 OR tr.traveler_user_id = $2)) AS total_trips,
           (SELECT COUNT(*)::int FROM erp_travel_requisitions tr WHERE tr.status IN ('approved','advance_processing','advance_paid','in_progress') AND ($1 = FALSE OR tr.requester_user_id = $2 OR tr.traveler_user_id = $2)) AS active_trips,
           (SELECT COUNT(*)::int FROM erp_btor_reports b WHERE b.status IN ('draft','returned') AND ($1 = FALSE OR b.traveler_user_id = $2)) AS btors_due,
           (SELECT COUNT(*)::int FROM erp_btor_reports b WHERE b.status IN ('draft','returned') AND b.due_date < CURRENT_DATE AND ($1 = FALSE OR b.traveler_user_id = $2)) AS btors_overdue,
           (SELECT COALESCE(SUM(original_amount - amount_retired), 0)::numeric FROM erp_staff_advances adv WHERE adv.status IN ('outstanding','partially_retired') AND ($1 = FALSE OR adv.staff_user_id = $2)) AS outstanding_advances`,
        [ownOnly, user.id],
      );
      operationalSummary.travel = {
        totalTrips: m2?.total_trips || 0,
        activeTrips: m2?.active_trips || 0,
        btorsDue: m2?.btors_due || 0,
        btorsOverdue: m2?.btors_overdue || 0,
        outstandingAdvances: Number(m2?.outstanding_advances || 0),
      };
    }

    if (hasPermission(perms, 'm4_procurement', 'view') || hasPermission(perms, 'm5_suppliers', 'view')) {
      const m4 = await db.get(
        `SELECT
           (SELECT COUNT(*)::int FROM erp_purchase_requisitions) AS total_prs,
           (SELECT COUNT(*)::int FROM erp_purchase_orders WHERE status IN ('issued','partially_delivered')) AS open_pos,
           (SELECT COUNT(*)::int FROM erp_purchase_orders WHERE status = 'delivered') AS received_not_invoiced,
           (SELECT COUNT(*)::int FROM erp_suppliers WHERE status IN ('approved','preferred')) AS approved_suppliers,
           (SELECT COUNT(*)::int FROM erp_supplier_documents WHERE expiry_date IS NOT NULL AND expiry_date <= CURRENT_DATE + INTERVAL '60 days') AS expiring_supplier_docs`,
      );
      operationalSummary.procurement = {
        totalRequisitions: m4?.total_prs || 0,
        openPOs: m4?.open_pos || 0,
        receivedNotInvoiced: m4?.received_not_invoiced || 0,
        approvedSuppliers: m4?.approved_suppliers || 0,
        expiringSupplierDocs: m4?.expiring_supplier_docs || 0,
      };
    }

    if (hasPermission(perms, 'm6_invoices', 'view') || hasPermission(perms, 'm7_payments', 'view') || hasPermission(perms, 'm8_bank_reconciliation', 'view')) {
      const m6 = await db.get(
        `SELECT
           (SELECT COUNT(*)::int FROM erp_invoices WHERE status = 'exception') AS matching_exceptions,
           (SELECT COALESCE(SUM(net_payable - amount_paid), 0)::numeric FROM erp_invoices WHERE status IN ('approved','scheduled','partially_paid')) AS payables_unpaid,
           (SELECT COUNT(*)::int FROM erp_payments WHERE status IN ('approved','scheduled')) AS payments_ready,
           (SELECT COALESCE(SUM(current_balance), 0)::numeric FROM erp_financial_accounts WHERE is_active = TRUE) AS cash_position,
           (SELECT COUNT(*)::int FROM erp_bank_statement_lines WHERE match_status IN ('unmatched','exception')) AS unreconciled_lines`,
      );
      operationalSummary.finance = {
        matchingExceptions: m6?.matching_exceptions || 0,
        payablesUnpaid: Number(m6?.payables_unpaid || 0),
        paymentsReady: m6?.payments_ready || 0,
        cashPosition: Number(m6?.cash_position || 0),
        unreconciledLines: m6?.unreconciled_lines || 0,
      };
    }

    res.json({
      generatedAt: new Date().toISOString(),
      profileType,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        job_title: user.job_title,
        department_name: user.department_name || null,
        location_name: user.location_name || null,
        role_template_code: user.role_template_code || null,
        role_template_name: user.role_template_name || null,
        is_super_admin: Boolean(user.is_super_admin),
        totp_enabled: Boolean(user.totp_enabled),
      },
      unreadNotifications,
      recentNotifications,
      assignedApprovals,
      myRequests,
      ownDocumentsCount: ownDocsCount,
      recentActivity,
      accessibleModules,
      pendingModules: [],
      operationalSummary,
      approvalStats,
      cmsSummary,
      systemSummary,
      auditorSummary,
    });
  } catch (e) { next(e); }
});

module.exports = router;
