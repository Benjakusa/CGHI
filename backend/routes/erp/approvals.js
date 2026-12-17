const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, requireAnyModulePermission } = require('../../middleware/erpAuth');
const { processDecisionWithLifecycle } = require('../../services/approvalLifecycle');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/queue', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT ar.*, u.full_name AS requester_name, u.email AS requester_email,
              wf.name AS workflow_name, d.name AS department_name
       FROM erp_approval_requests ar
       JOIN erp_users u ON u.id = ar.requester_user_id
       JOIN erp_approval_workflows wf ON wf.id = ar.workflow_id
       LEFT JOIN erp_departments d ON d.id = ar.department_id
       WHERE ar.current_approver_user_id = $1 AND ar.status = 'pending'
       ORDER BY ar.submitted_at ASC`,
      [req.erpUser.id],
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.get('/requests', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const scope = req.permissionScope;
    const clauses = [];
    const params = [];
    if (scope === 'own') {
      params.push(req.erpUser.id);
      clauses.push(`(ar.requester_user_id = $${params.length} OR ar.current_approver_user_id = $${params.length})`);
    } else if (scope === 'department' && req.erpUser.department_id) {
      params.push(req.erpUser.department_id, req.erpUser.id);
      clauses.push(`(ar.department_id = $${params.length - 1} OR ar.requester_user_id = $${params.length} OR ar.current_approver_user_id = $${params.length})`);
    }
    if (req.query.status) {
      params.push(req.query.status);
      clauses.push(`ar.status = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(
      `SELECT ar.*, req_u.full_name AS requester_name, app_u.full_name AS current_approver_name, wf.name AS workflow_name
       FROM erp_approval_requests ar
       JOIN erp_users req_u ON req_u.id = ar.requester_user_id
       LEFT JOIN erp_users app_u ON app_u.id = ar.current_approver_user_id
       JOIN erp_approval_workflows wf ON wf.id = ar.workflow_id
       ${where}
       ORDER BY ar.submitted_at DESC LIMIT 200`,
      params,
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.get('/requests/:id', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const item = await db.get(
      `SELECT ar.*, req_u.full_name AS requester_name, app_u.full_name AS current_approver_name, wf.name AS workflow_name
       FROM erp_approval_requests ar
       JOIN erp_users req_u ON req_u.id = ar.requester_user_id
       LEFT JOIN erp_users app_u ON app_u.id = ar.current_approver_user_id
       JOIN erp_approval_workflows wf ON wf.id = ar.workflow_id
       WHERE ar.id = $1`,
      [req.params.id],
    );
    if (!item) return res.status(404).json({ error: 'Approval request not found.' });
    const actions = await db.all(
      `SELECT aa.*, u.full_name AS actor_name, du.full_name AS delegated_from_name
       FROM erp_approval_actions aa
       JOIN erp_users u ON u.id = aa.actor_user_id
       LEFT JOIN erp_users du ON du.id = aa.delegated_from_user_id
       WHERE aa.request_id = $1 ORDER BY aa.created_at ASC, aa.id ASC`,
      [item.id],
    );
    const steps = await db.all(
      'SELECT * FROM erp_approval_steps WHERE workflow_id = $1 ORDER BY step_order ASC',
      [item.workflow_id],
    );
    res.json({ ...item, actions, steps });
  } catch (e) { next(e); }
});

router.post('/requests/:id/decision', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const { decision, comment = '' } = req.body || {};
    const request = await db.get('SELECT module_code,requester_user_id FROM erp_approval_requests WHERE id=$1',[req.params.id]);
    if (!request) return res.status(404).json({ error: 'Approval request not found.' });
    const requiredAction = decision === 'approve' ? 'approve' : (['reject','return'].includes(decision) ? 'reject' : null);
    if (requiredAction && !req.permissions?.[request.module_code]?.actions?.includes(requiredAction)) {
      return res.status(403).json({ error: `Forbidden: missing ${requiredAction} permission for ${request.module_code}.` });
    }
    if (request.module_code === 'future_payroll' && Number(request.requester_user_id) === Number(req.erpUser.id)) {
      return res.status(403).json({ error: 'The payroll preparer cannot approve their own run.' });
    }
    if (['approve'].includes(decision)) {
      const actions = req.permissions?.erp_approvals?.actions || [];
      if (!actions.includes('approve')) {
        return res.status(403).json({ error: 'Forbidden: missing approve permission.' });
      }
    }
    if (['reject', 'return'].includes(decision)) {
      const actions = req.permissions?.erp_approvals?.actions || [];
      if (!actions.includes('reject') && !actions.includes('approve')) {
        return res.status(403).json({ error: 'Forbidden: missing reject permission.' });
      }
    }
    const updated = await processDecisionWithLifecycle({
      requestId: Number(req.params.id),
      actor: req.erpUser,
      decision,
      comment,
      req,
    });
    res.json(updated);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

/* ---------- Workflows configuration ---------- */
router.get('/workflows', requireAnyModulePermission([['sys_approval_workflows', 'view'], ['m11_system_settings', 'view']]), async (req, res, next) => {
  try {
    const workflows = await db.all('SELECT * FROM erp_approval_workflows ORDER BY document_type ASC, id ASC');
    const steps = await db.all(
      `SELECT s.*, u.full_name AS approver_user_name
       FROM erp_approval_steps s
       LEFT JOIN erp_users u ON u.id = s.approver_user_id
       ORDER BY s.step_order ASC`,
    );
    const byWf = new Map();
    for (const s of steps) {
      if (!byWf.has(s.workflow_id)) byWf.set(s.workflow_id, []);
      byWf.get(s.workflow_id).push(s);
    }
    res.json(workflows.map((w) => ({ ...w, steps: byWf.get(w.id) || [] })));
  } catch (e) { next(e); }
});

router.post('/workflows', requireAnyModulePermission([['sys_approval_workflows', 'create'], ['m11_system_settings', 'edit']]), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.code || !b.name || !b.document_type) {
      return res.status(400).json({ error: 'Workflow code, name, and document_type are required.' });
    }
    const created = await db.withTransaction(async (client) => {
      const wf = (await client.query(
        `INSERT INTO erp_approval_workflows
           (code, name, document_type, department_id, project_id, min_amount, max_amount, currency, is_confirmed, is_active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          b.code, b.name, b.document_type, b.department_id || null, b.project_id || null,
          b.min_amount ?? null, b.max_amount ?? null, b.currency || 'KES',
          Boolean(b.is_confirmed), b.is_active !== false, req.erpUser.id,
        ],
      )).rows[0];
      const steps = Array.isArray(b.steps) ? b.steps : [];
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        await client.query(
          `INSERT INTO erp_approval_steps
             (workflow_id, step_order, step_name, approver_type, approver_user_id, approver_role_code, min_amount, escalation_hours, allow_delegation)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [wf.id, s.step_order || (i + 1), s.step_name || `Step ${i + 1}`, s.approver_type, s.approver_user_id || null, s.approver_role_code || null, s.min_amount ?? null, s.escalation_hours || 48, s.allow_delegation !== false],
        );
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_approval_workflows', recordType: 'erp_approval_workflow',
        recordId: String(wf.id), recordNumber: wf.code, action: 'create', newValues: { wf, steps },
      });
      return wf;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

router.put('/workflows/:id', requireAnyModulePermission([['sys_approval_workflows', 'edit'], ['m11_system_settings', 'edit']]), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_approval_workflows WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Workflow not found.' });
    const b = req.body || {};

    const updated = await db.withTransaction(async (client) => {
      const wf = (await client.query(
        `UPDATE erp_approval_workflows
         SET name = COALESCE($1, name),
             min_amount = $2,
             max_amount = $3,
             currency = COALESCE($4, currency),
             is_confirmed = COALESCE($5, is_confirmed),
             is_active = COALESCE($6, is_active),
             updated_at = NOW()
         WHERE id = $7 RETURNING *`,
        [b.name ?? null, b.min_amount !== undefined ? b.min_amount : existing.min_amount, b.max_amount !== undefined ? b.max_amount : existing.max_amount, b.currency ?? null, b.is_confirmed ?? null, b.is_active ?? null, existing.id],
      )).rows[0];
      if (Array.isArray(b.steps)) {
        await client.query('DELETE FROM erp_approval_steps WHERE workflow_id = $1', [existing.id]);
        for (let i = 0; i < b.steps.length; i++) {
          const s = b.steps[i];
          await client.query(
            `INSERT INTO erp_approval_steps
               (workflow_id, step_order, step_name, approver_type, approver_user_id, approver_role_code, min_amount, escalation_hours, allow_delegation)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [existing.id, s.step_order || (i + 1), s.step_name || `Step ${i + 1}`, s.approver_type, s.approver_user_id || null, s.approver_role_code || null, s.min_amount ?? null, s.escalation_hours || 48, s.allow_delegation !== false],
          );
        }
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_approval_workflows', recordType: 'erp_approval_workflow',
        recordId: String(existing.id), recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: wf,
      });
      return wf;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.get('/approver-options', requireAnyModulePermission([['sys_approval_workflows', 'view'], ['m11_system_settings', 'view']]), async (req, res, next) => {
  try {
    const [users, roles] = await Promise.all([
      db.all("SELECT id, full_name, email, job_title, is_super_admin FROM erp_users WHERE status = 'active' ORDER BY full_name ASC"),
      db.all('SELECT code, name FROM erp_role_templates WHERE is_active = TRUE ORDER BY name ASC'),
    ]);
    res.json({ users, roles });
  } catch (e) { next(e); }
});

/* ---------- Delegations ---------- */
router.get('/delegations', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT d.*, du.full_name AS delegator_name, de.full_name AS delegate_name
       FROM erp_approval_delegations d
       JOIN erp_users du ON du.id = d.delegator_user_id
       JOIN erp_users de ON de.id = d.delegate_user_id
       WHERE d.delegator_user_id = $1 OR d.delegate_user_id = $1 OR $2 = TRUE
       ORDER BY d.created_at DESC`,
      [req.erpUser.id, req.permissionScope === 'all'],
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/delegations', requireModulePermission('erp_approvals', 'view'), async (req, res, next) => {
  try {
    const { delegate_user_id, document_type = null, starts_at, ends_at, reason = '' } = req.body || {};
    if (!delegate_user_id || !starts_at || !ends_at) {
      return res.status(400).json({ error: 'Delegate user, start time, and end time are required.' });
    }
    if (Number(delegate_user_id) === Number(req.erpUser.id)) {
      return res.status(400).json({ error: 'You cannot delegate approvals to yourself.' });
    }
    const created = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `INSERT INTO erp_approval_delegations (delegator_user_id, delegate_user_id, document_type, starts_at, ends_at, reason)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.erpUser.id, delegate_user_id, document_type, starts_at, ends_at, reason],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'erp_approvals', recordType: 'erp_approval_delegation',
        recordId: String(row.id), action: 'create', newValues: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

module.exports = router;
