const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, sanitizeUserForClient, hasPermission } = require('../../middleware/erpAuth');
const { logAudit } = require('../../services/auditService');
const { buildSidebarForUser } = require('../../services/sidebarBuilder');

const router = express.Router();

router.get('/bootstrap', requireErpAuth(), async (req, res, next) => {
  try {
    const registryModules = await db.all('SELECT * FROM erp_modules WHERE is_active = TRUE ORDER BY sort_order ASC, code ASC');
    const authorizedModules = registryModules.filter((m) => hasPermission(req.permissions, m.code, 'view'));

    const unreadNotifs = hasPermission(req.permissions, 'erp_notifications', 'view')
      ? ((await db.get(
        'SELECT COUNT(*)::int AS c FROM erp_notifications WHERE user_id = $1 AND is_read = FALSE',
        [req.erpUser.id],
      ))?.c || 0)
      : 0;

    const unreadChatMessages = hasPermission(req.permissions, 'erp_notifications', 'view')
      ? ((await db.get(
        `SELECT COUNT(*)::int AS c FROM erp_chat_messages m
         JOIN erp_chat_members cm ON cm.conversation_id = m.conversation_id
         WHERE cm.user_id = $1 AND m.sender_user_id <> $1 AND m.created_at > cm.last_read_at`,
        [req.erpUser.id],
      ))?.c || 0)
      : 0;

    const pendingApprovals = hasPermission(req.permissions, 'erp_approvals', 'view')
      ? ((await db.get(
        "SELECT COUNT(*)::int AS c FROM erp_approval_requests WHERE current_approver_user_id = $1 AND status = 'pending'",
        [req.erpUser.id],
      ))?.c || 0)
      : 0;

    const unconfirmedRules = (await db.get(
      `SELECT
         (SELECT COUNT(*)::int FROM erp_approval_workflows WHERE is_active = TRUE AND is_confirmed = FALSE) AS workflows,
         (SELECT COUNT(*)::int FROM erp_tax_rates WHERE is_active = TRUE AND is_confirmed = FALSE) AS taxes,
         (SELECT COUNT(*)::int FROM erp_financial_years WHERE is_active = TRUE AND is_provisional = TRUE) AS fy`,
    )) || { workflows: 0, taxes: 0, fy: 0 };

    const activeSuperAdmins = (await db.get(
      "SELECT COUNT(*)::int AS c FROM erp_users WHERE is_super_admin = TRUE AND status = 'active'",
    ))?.c || 0;

    const badges = {
      unreadNotifications: unreadNotifs,
      unreadChatMessages,
      pendingApprovals,
      unconfirmedWorkflows: unconfirmedRules.workflows || 0,
    };

    const builtSidebar = buildSidebarForUser({
      registryModules,
      permissions: req.permissions,
      user: req.erpUser,
      badges,
    });

    res.json({
      user: sanitizeUserForClient(req.erpUser, req.permissions),
      registryModules,
      modules: authorizedModules,
      sidebar: builtSidebar.groups,
      profileType: builtSidebar.profileType,
      badges,
      compliance: {
        activeSuperAdmins,
        needsSecondSuperAdmin: activeSuperAdmins < 2,
        pendingConfirmations: unconfirmedRules,
      },
    });
  } catch (e) { next(e); }
});

router.get('/dashboard/overview', requireErpAuth(), requireModulePermission('sys_users', 'view'), requireModulePermission('sys_modules', 'view'), async (req, res, next) => {
  try {
    const [userRows, activeModules, approvalRows, security] = await Promise.all([
      db.all("SELECT status, COUNT(*)::int AS count FROM erp_users GROUP BY status ORDER BY status"),
      db.get('SELECT COUNT(*)::int AS count FROM erp_modules WHERE is_active = TRUE'),
      db.all("SELECT status, COUNT(*)::int AS count FROM erp_approval_requests GROUP BY status ORDER BY status"),
      db.get(
        `SELECT
           (SELECT COUNT(*)::int FROM erp_users WHERE is_super_admin = TRUE AND status = 'active') AS active_super_admins,
           (SELECT COUNT(*)::int FROM erp_users WHERE is_super_admin = TRUE AND status = 'active' AND require_2fa = TRUE AND totp_enabled = FALSE) AS super_admins_missing_totp,
           (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND locked_until > NOW()) AS locked_accounts,
           (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND access_expires_at > NOW() AND access_expires_at <= NOW() + INTERVAL '7 days') AS access_expiring_soon`,
      ),
    ]);

    const approvalsByStatus = Object.fromEntries(approvalRows.map((r) => [r.status, r.count]));
    const usersByStatus = Object.fromEntries(userRows.map((r) => [r.status, r.count]));
    const pendingApprovals = approvalsByStatus.pending || 0;
    const assignedApprovals = hasPermission(req.permissions, 'erp_approvals', 'view')
      ? ((await db.get("SELECT COUNT(*)::int AS count FROM erp_approval_requests WHERE status = 'pending' AND current_approver_user_id = $1", [req.erpUser.id]))?.count || 0)
      : 0;
    const unreadNotifications = hasPermission(req.permissions, 'erp_notifications', 'view')
      ? ((await db.get('SELECT COUNT(*)::int AS count FROM erp_notifications WHERE user_id = $1 AND is_read = FALSE', [req.erpUser.id]))?.count || 0)
      : 0;
    const recentActivity = hasPermission(req.permissions, 'm10_audit_log', 'view')
      ? await db.all(
        `SELECT id, created_at, actor_name, actor_email, module_code, module_section,
                record_type, record_id, record_number, action, reason
         FROM erp_audit_logs ORDER BY created_at DESC, id DESC LIMIT 8`,
      )
      : [];

    const totalUsers = Object.values(usersByStatus).reduce((sum, count) => sum + count, 0);
    res.json({
      generatedAt: new Date().toISOString(),
      users: { total: totalUsers, active: usersByStatus.active || 0, invited: usersByStatus.invited || 0, suspended: usersByStatus.suspended || 0, deactivated: usersByStatus.deactivated || 0, byStatus: usersByStatus },
      activeModules: activeModules?.count || 0,
      approvals: { pending: pendingApprovals, assignedToMe: assignedApprovals, byStatus: approvalsByStatus },
      security: { ...security, needsSecondSuperAdmin: Number(security?.active_super_admins || 0) < 2 },
      unreadNotifications,
      recentActivity,
    });
  } catch (e) { next(e); }
});

router.get('/modules', requireErpAuth(), requireModulePermission('sys_modules', 'view'), async (req, res, next) => {
  try {
    const modules = await db.all('SELECT * FROM erp_modules ORDER BY sort_order ASC, code ASC');
    res.json(modules);
  } catch (e) { next(e); }
});

router.put('/modules/:code', requireErpAuth(), requireModulePermission('sys_modules', 'edit'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_modules WHERE code = $1', [req.params.code]);
    if (!existing) return res.status(404).json({ error: 'Module not found.' });

    const { name, description, is_active, sort_order } = req.body || {};
    const updated = await db.withTransaction(async (client) => {
      const r = (await client.query(
        `UPDATE erp_modules
         SET name = COALESCE($1, name),
             description = COALESCE($2, description),
             is_active = COALESCE($3, is_active),
             sort_order = COALESCE($4, sort_order),
             updated_at = NOW()
         WHERE code = $5 RETURNING *`,
        [name ?? null, description ?? null, is_active ?? null, sort_order ?? null, req.params.code],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_modules', recordType: 'erp_module',
        recordId: existing.code, recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: r,
      });
      return r;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

module.exports = router;
