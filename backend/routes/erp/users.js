const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, sanitizeUserForClient } = require('../../middleware/erpAuth');
const { applyRoleTemplateToUser } = require('../../services/erpSeed');
const { logAudit } = require('../../services/auditService');
const { notifyUser } = require('../../services/notificationService');
const { validatePermissionGrant } = require('../../services/moduleRegistry');

const router = express.Router();

router.use(requireErpAuth());

async function countActiveSuperAdmins(client = db, excludeUserId = null) {
  const res = excludeUserId
    ? await client.query("SELECT COUNT(*)::int AS c FROM erp_users WHERE is_super_admin = TRUE AND status = 'active' AND id <> $1", [excludeUserId])
    : await client.query("SELECT COUNT(*)::int AS c FROM erp_users WHERE is_super_admin = TRUE AND status = 'active'");
  return res.rows[0].c;
}

/* ---------- Reference lists for user forms ---------- */
router.get('/departments', requireModulePermission('sys_users', 'view'), async (req, res, next) => {
  try {
    res.json(await db.all('SELECT * FROM erp_departments ORDER BY name ASC'));
  } catch (e) { next(e); }
});

router.get('/locations', requireModulePermission('sys_users', 'view'), async (req, res, next) => {
  try {
    res.json(await db.all('SELECT * FROM erp_locations ORDER BY name ASC'));
  } catch (e) { next(e); }
});

/* ---------- Role Templates ---------- */
router.get('/roles', requireModulePermission('sys_roles', 'view'), async (req, res, next) => {
  try {
    const templates = await db.all('SELECT * FROM erp_role_templates ORDER BY name ASC');
    const perms = await db.all('SELECT * FROM erp_role_template_permissions');
    const byRole = new Map();
    for (const p of perms) {
      if (!byRole.has(p.role_template_id)) byRole.set(p.role_template_id, []);
      byRole.get(p.role_template_id).push(p);
    }
    res.json(templates.map((t) => ({ ...t, permissions: byRole.get(t.id) || [] })));
  } catch (e) { next(e); }
});

router.post('/roles', requireModulePermission('sys_roles', 'create'), async (req, res, next) => {
  try {
    const { code, name, description = '', require_2fa = false, permissions = [] } = req.body || {};
    if (!code || !name) return res.status(400).json({ error: 'Role code and name are required.' });
    const created = await db.withTransaction(async (client) => {
      const tpl = (await client.query(
        `INSERT INTO erp_role_templates (code, name, description, is_system, require_2fa)
         VALUES ($1,$2,$3,FALSE,$4) RETURNING *`,
        [String(code).toLowerCase().trim(), String(name).trim(), description, Boolean(require_2fa)],
      )).rows[0];
      for (const p of permissions) {
        const grant = await validatePermissionGrant(client, p);
        await client.query(
          `INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
           VALUES ($1,$2,$3,$4,$5)`,
          [tpl.id, grant.module_code, JSON.stringify(grant.actions), grant.record_scope, JSON.stringify(grant.cms_sections)],
        );
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_roles', recordType: 'erp_role_template',
        recordId: String(tpl.id), recordNumber: tpl.code, action: 'create', newValues: { tpl, permissions },
      });
      return tpl;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

router.put('/roles/:id', requireModulePermission('sys_roles', 'edit'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_role_templates WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Role template not found.' });
    const { name, description, require_2fa, is_active, permissions } = req.body || {};

    // Note: Editing a role template does NOT silently modify existing user permissions (Section 4.2).
    const updated = await db.withTransaction(async (client) => {
      const tpl = (await client.query(
        `UPDATE erp_role_templates
         SET name = COALESCE($1, name),
             description = COALESCE($2, description),
             require_2fa = COALESCE($3, require_2fa),
             is_active = COALESCE($4, is_active),
             updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [name ?? null, description ?? null, require_2fa ?? null, is_active ?? null, existing.id],
      )).rows[0];
      if (Array.isArray(permissions)) {
        await client.query('DELETE FROM erp_role_template_permissions WHERE role_template_id = $1', [existing.id]);
        for (const p of permissions) {
          const grant = await validatePermissionGrant(client, p);
          await client.query(
            `INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
             VALUES ($1,$2,$3,$4,$5)`,
            [existing.id, grant.module_code, JSON.stringify(grant.actions), grant.record_scope, JSON.stringify(grant.cms_sections)],
          );
        }
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_roles', recordType: 'erp_role_template',
        recordId: String(existing.id), recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: { tpl, permissions },
      });
      return tpl;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/roles/:id/clone', requireModulePermission('sys_roles', 'create'), async (req, res, next) => {
  try {
    const source = await db.get('SELECT * FROM erp_role_templates WHERE id = $1', [req.params.id]);
    if (!source) return res.status(404).json({ error: 'Source role template not found.' });
    const rawCode = String(req.body?.code || `${source.code}_copy`).toLowerCase().trim().replace(/[^a-z0-9_]+/g, '_');
    const name = String(req.body?.name || `${source.name} (Copy)`).trim();
    if (!rawCode || !name) return res.status(400).json({ error: 'Role code and name are required.' });

    const created = await db.withTransaction(async (client) => {
      const tpl = (await client.query(
        `INSERT INTO erp_role_templates (code, name, description, is_system, require_2fa)
         VALUES ($1,$2,$3,FALSE,$4) RETURNING *`,
        [rawCode, name, req.body?.description ?? source.description, req.body?.require_2fa !== undefined ? Boolean(req.body.require_2fa) : Boolean(source.require_2fa)],
      )).rows[0];
      const sourcePerms = (await client.query(
        'SELECT module_code, actions, record_scope, cms_sections FROM erp_role_template_permissions WHERE role_template_id = $1',
        [source.id],
      )).rows;
      for (const p of sourcePerms) {
        await client.query(
          `INSERT INTO erp_role_template_permissions (role_template_id, module_code, actions, record_scope, cms_sections)
           VALUES ($1,$2,$3,$4,$5)`,
          [tpl.id, p.module_code, JSON.stringify(p.actions), p.record_scope, JSON.stringify(p.cms_sections || {})],
        );
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_roles', recordType: 'erp_role_template',
        recordId: String(tpl.id), recordNumber: tpl.code, action: 'clone',
        newValues: { cloned_from: source.id, code: tpl.code, name: tpl.name },
      });
      return tpl;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

/* ---------- Users ---------- */
router.get('/users', requireModulePermission('sys_users', 'view'), async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const departmentId = req.query.department_id ? Number(req.query.department_id) : null;
    const roleCode = String(req.query.role || '').trim();
    const sortBy = ['full_name', 'email', 'status', 'last_login_at', 'id'].includes(req.query.sort) ? req.query.sort : 'id';
    const sortDir = String(req.query.dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const clauses = [];
    const params = [];
    if (q) {
      params.push(`%${q}%`);
      clauses.push(`(LOWER(u.full_name) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length} OR LOWER(COALESCE(u.staff_number,'')) LIKE $${params.length} OR LOWER(COALESCE(u.job_title,'')) LIKE $${params.length})`);
    }
    if (status) {
      params.push(status);
      clauses.push(`u.status = $${params.length}`);
    }
    if (departmentId) {
      params.push(departmentId);
      clauses.push(`u.department_id = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderCol = sortBy === 'id' ? 'u.id' : `u.${sortBy}`;

    const users = await db.all(
      `SELECT u.*, d.name AS department_name, l.name AS location_name, m.full_name AS manager_name
       FROM erp_users u
       LEFT JOIN erp_departments d ON d.id = u.department_id
       LEFT JOIN erp_locations l ON l.id = u.location_id
       LEFT JOIN erp_users m ON m.id = u.manager_user_id
       ${where}
       ORDER BY ${orderCol} ${sortDir} NULLS LAST`,
      params,
    );
    const permRows = await db.all('SELECT * FROM erp_user_permissions');
    const permsByUser = new Map();
    for (const p of permRows) {
      if (!permsByUser.has(p.user_id)) permsByUser.set(p.user_id, {});
      permsByUser.get(p.user_id)[p.module_code] = { actions: p.actions, record_scope: p.record_scope, sections: p.cms_sections || {} };
    }
    const roleRows = await db.all(
      `SELECT DISTINCT ON (ura.user_id) ura.user_id, rt.id AS role_template_id, rt.code AS role_code, rt.name AS role_name
       FROM erp_user_role_assignments ura
       JOIN erp_role_templates rt ON rt.id = ura.role_template_id
       ORDER BY ura.user_id, ura.assigned_at DESC, ura.id DESC`,
    );
    const roleByUser = new Map(roleRows.map((r) => [r.user_id, r]));
    let mapped = users.map((u) => ({
      ...sanitizeUserForClient(u, permsByUser.get(u.id) || {}),
      manager_name: u.manager_name || null,
      latest_role: roleByUser.get(u.id) || null,
    }));
    if (roleCode) {
      mapped = mapped.filter((u) => u.latest_role?.role_code === roleCode);
    }

    if (req.query.paginated === 'true' || req.query.page !== undefined) {
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 20));
      const total = mapped.length;
      const items = mapped.slice((page - 1) * pageSize, page * pageSize);
      return res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
    }
    res.json(mapped);
  } catch (e) { next(e); }
});

router.get('/users/:id/activity', requireModulePermission('sys_users', 'view'), async (req, res, next) => {
  try {
    const target = await db.get('SELECT id, full_name, email, last_login_at, status FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const logs = await db.all(
      `SELECT id, created_at, actor_name, actor_email, module_code, module_section, record_type, record_id, record_number, action, reason, ip_address
       FROM erp_audit_logs
       WHERE actor_user_id = $1 OR (record_type IN ('erp_user','erp_user_permissions','erp_session','totp_2fa') AND record_id = $2)
       ORDER BY created_at DESC, id DESC LIMIT 50`,
      [target.id, String(target.id)],
    );
    res.json({ user: target, logs });
  } catch (e) { next(e); }
});

router.post('/users', requireModulePermission('sys_users', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.email || !b.full_name || !b.password) {
      return res.status(400).json({ error: 'Full name, email, and initial password are required.' });
    }
    if (String(b.password).length < 10) {
      return res.status(400).json({ error: 'Initial password must be at least 10 characters.' });
    }
    const email = String(b.email).toLowerCase().trim();
    const hash = bcrypt.hashSync(String(b.password), 10);

    const created = await db.withTransaction(async (client) => {
      let tpl = null;
      if (b.role_template_id) {
        tpl = (await client.query('SELECT * FROM erp_role_templates WHERE id = $1', [b.role_template_id])).rows[0];
        if (!tpl) {
          const err = new Error('Selected role template not found.');
          err.status = 400;
          throw err;
        }
      }
      const isSuperAdmin = Boolean(b.is_super_admin || tpl?.code === 'super_admin');
      const require2fa = isSuperAdmin || Boolean(b.require_2fa || tpl?.require_2fa);

      const user = (await client.query(
        `INSERT INTO erp_users
           (staff_number, email, password_hash, full_name, job_title, phone,
            department_id, manager_user_id, location_id, staff_grade,
            status, access_expires_at, is_super_admin, require_2fa, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [
          b.staff_number || null,
          email,
          hash,
          String(b.full_name).trim(),
          b.job_title || '',
          b.phone || '',
          b.department_id || null,
          b.manager_user_id || null,
          b.location_id || null,
          b.staff_grade || 'standard',
          b.status === 'invited' ? 'invited' : 'active',
          b.access_expires_at || null,
          isSuperAdmin,
          require2fa,
          req.erpUser.id,
        ],
      )).rows[0];

      if (tpl) {
        await applyRoleTemplateToUser(client, user.id, tpl.id, req.erpUser.id);
      }
      if (Array.isArray(b.permissions)) {
        await client.query('DELETE FROM erp_user_permissions WHERE user_id = $1', [user.id]);
        for (const p of b.permissions) {
          const grant = await validatePermissionGrant(client, p);
          await client.query(
            `INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope, granted_by, cms_sections)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [user.id, grant.module_code, JSON.stringify(grant.actions), grant.record_scope, req.erpUser.id, JSON.stringify(grant.cms_sections)],
          );
        }
      }

      await notifyUser(client, {
        userId: user.id,
        eventType: 'user_invited',
        moduleCode: 'sys_users',
        title: 'Welcome to CGP ERP',
        message: `Your CGP ERP account has been created by ${req.erpUser.full_name}.`,
        recordType: 'erp_user',
        recordId: user.id,
        actionUrl: '/erp/login',
        sendEmail: true,
        templateCode: 'user_invited',
        templateVars: { action_url: '/erp/login' },
      });

      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user',
        recordId: String(user.id), recordNumber: user.staff_number || user.email,
        action: 'create', newValues: { email: user.email, full_name: user.full_name, is_super_admin: isSuperAdmin, role_template_id: tpl?.id || null },
      });
      return user;
    });

    res.status(201).json(sanitizeUserForClient(created));
  } catch (e) { next(e); }
});

router.put('/users/:id', requireModulePermission('sys_users', 'edit'), async (req, res, next) => {
  try {
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const b = req.body || {};

    const nextIsSuper = b.is_super_admin !== undefined ? Boolean(b.is_super_admin) : target.is_super_admin;
    if (target.is_super_admin && !nextIsSuper && target.status === 'active') {
      const remaining = await countActiveSuperAdmins(db, target.id);
      if (remaining < 2) {
        return res.status(400).json({ error: 'Policy violation: system must maintain at least two active Super Administrators.' });
      }
    }

    const nextRequire2fa = nextIsSuper ? true : (b.require_2fa !== undefined ? Boolean(b.require_2fa) : target.require_2fa);

    const updated = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `UPDATE erp_users
         SET full_name = COALESCE($1, full_name),
             job_title = COALESCE($2, job_title),
             phone = COALESCE($3, phone),
             department_id = $4,
             manager_user_id = $5,
             location_id = $6,
             staff_grade = COALESCE($7, staff_grade),
             access_expires_at = $8,
             is_super_admin = $9,
             require_2fa = $10,
             updated_at = NOW()
         WHERE id = $11 RETURNING *`,
        [
          b.full_name ?? null,
          b.job_title ?? null,
          b.phone ?? null,
          b.department_id !== undefined ? b.department_id : target.department_id,
          b.manager_user_id !== undefined ? b.manager_user_id : target.manager_user_id,
          b.location_id !== undefined ? b.location_id : target.location_id,
          b.staff_grade ?? null,
          b.access_expires_at !== undefined ? b.access_expires_at : target.access_expires_at,
          nextIsSuper,
          nextRequire2fa,
          target.id,
        ],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user',
        recordId: String(target.id), recordNumber: target.email, action: 'update',
        previousValues: target, newValues: row,
      });
      return row;
    });
    res.json(sanitizeUserForClient(updated));
  } catch (e) { next(e); }
});

router.post('/users/:id/status', requireModulePermission('sys_users', 'edit'), async (req, res, next) => {
  try {
    const { status, reason = '' } = req.body || {};
    if (!['active', 'suspended', 'deactivated'].includes(status)) {
      return res.status(400).json({ error: 'Status must be active, suspended, or deactivated.' });
    }
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (Number(target.id) === Number(req.erpUser.id) && status !== 'active') {
      return res.status(400).json({ error: 'You cannot suspend or deactivate your own account.' });
    }
    if (target.is_super_admin && status !== 'active') {
      const remaining = await countActiveSuperAdmins(db, target.id);
      if (remaining < 2) {
        return res.status(400).json({ error: 'Policy violation: system must maintain at least two active Super Administrators.' });
      }
    }

    const updated = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `UPDATE erp_users
         SET status = $1,
             token_version = token_version + 1,
             updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [status, target.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user',
        recordId: String(target.id), recordNumber: target.email, action: `status_${status}`,
        previousValues: { status: target.status }, newValues: { status }, reason,
      });
      return row;
    });
    res.json(sanitizeUserForClient(updated));
  } catch (e) { next(e); }
});

router.post('/users/:id/reset-password', requireModulePermission('sys_users', 'administer'), async (req, res, next) => {
  try {
    const { newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 10) {
      return res.status(400).json({ error: 'New password must be at least 10 characters.' });
    }
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const hash = bcrypt.hashSync(String(newPassword), 10);

    await db.withTransaction(async (client) => {
      await client.query(
        'UPDATE erp_users SET password_hash = $1, token_version = token_version + 1, updated_at = NOW() WHERE id = $2',
        [hash, target.id],
      );
      if (target.admin_id) {
        await client.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [hash, target.admin_id]);
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user',
        recordId: String(target.id), recordNumber: target.email, action: 'admin_password_reset',
      });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/users/:id/apply-template', requireModulePermission('sys_users', 'edit'), async (req, res, next) => {
  try {
    const { role_template_id } = req.body || {};
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const tpl = await db.get('SELECT * FROM erp_role_templates WHERE id = $1', [role_template_id]);
    if (!tpl) return res.status(404).json({ error: 'Role template not found.' });

    const willBeSuper = tpl.code === 'super_admin';
    if (target.is_super_admin && !willBeSuper && target.status === 'active') {
      const remaining = await countActiveSuperAdmins(db, target.id);
      if (remaining < 2) {
        return res.status(400).json({ error: 'Policy violation: cannot demote below two active Super Administrators.' });
      }
    }

    await db.withTransaction(async (client) => {
      await applyRoleTemplateToUser(client, target.id, tpl.id, req.erpUser.id);
      await client.query(
        `UPDATE erp_users
         SET is_super_admin = $1,
             require_2fa = CASE WHEN $1 OR $2 THEN TRUE ELSE require_2fa END,
             token_version = token_version + 1,
             updated_at = NOW()
         WHERE id = $3`,
        [willBeSuper, Boolean(tpl.require_2fa), target.id],
      );
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user_permissions',
        recordId: String(target.id), recordNumber: target.email, action: 'apply_role_template',
        newValues: { role_template_id: tpl.id, role_code: tpl.code },
      });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.put('/users/:id/permissions', requireModulePermission('sys_users', 'edit'), async (req, res, next) => {
  try {
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const perms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];

    await db.withTransaction(async (client) => {
      const prev = (await client.query('SELECT module_code, actions, record_scope, cms_sections FROM erp_user_permissions WHERE user_id = $1', [target.id])).rows;
      await client.query('DELETE FROM erp_user_permissions WHERE user_id = $1', [target.id]);
      for (const p of perms) {
        const grant = await validatePermissionGrant(client, p);
        if (!grant.actions.length && !Object.keys(grant.cms_sections).length) continue;
        await client.query(
          `INSERT INTO erp_user_permissions (user_id, module_code, actions, record_scope, granted_by, cms_sections)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [target.id, grant.module_code, JSON.stringify(grant.actions), grant.record_scope, req.erpUser.id, JSON.stringify(grant.cms_sections)],
        );
      }
      await client.query('UPDATE erp_users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1', [target.id]);
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_users', recordType: 'erp_user_permissions',
        recordId: String(target.id), recordNumber: target.email, action: 'permissions_updated',
        previousValues: prev, newValues: perms,
      });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/users/:id', requireModulePermission('sys_users', 'administer'), async (req, res, next) => {
  try {
    if (!req.erpUser.is_super_admin) {
      return res.status(403).json({ error: 'Only Super Administrators may permanently delete user accounts.' });
    }
    const target = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (Number(target.id) === Number(req.erpUser.id)) {
      return res.status(400).json({ error: 'You cannot delete your own user account.' });
    }
    if (target.is_super_admin && target.status === 'active') {
      const remaining = await countActiveSuperAdmins(db, target.id);
      if (remaining < 2) {
        return res.status(400).json({ error: 'Policy violation: system must maintain at least two active Super Administrators.' });
      }
    }

    const reason = String(req.body?.reason || req.query?.reason || 'Deleted by Super Administrator').trim();
    await db.withTransaction(async (client) => {
      await client.query('UPDATE erp_departments SET head_user_id = NULL WHERE head_user_id = $1', [target.id]);
      await client.query('DELETE FROM erp_users WHERE id = $1', [target.id]);
      if (target.admin_id) {
        await client.query('DELETE FROM admins WHERE id = $1', [target.admin_id]);
      }
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'erp_user',
        recordId: String(target.id),
        recordNumber: target.email,
        action: 'delete_user',
        previousValues: {
          id: target.id,
          email: target.email,
          full_name: target.full_name,
          is_super_admin: target.is_super_admin,
          status: target.status,
        },
        reason,
      });
    });

    res.json({ ok: true, deletedUserId: target.id });
  } catch (e) {
    if (e.code === '23503') {
      return res.status(409).json({
        error: 'Cannot permanently delete this user because historical financial, approval, or operational records belong to them. Deactivate or suspend the account instead to revoke access while preserving audit history.',
      });
    }
    next(e);
  }
});

module.exports = router;
