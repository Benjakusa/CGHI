const express = require('express');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { queryAuditLogs, logAudit } = require('../../services/auditService');
const db = require('../../db');

const router = express.Router();
router.use(requireErpAuth());

router.get('/modules', requireModulePermission('sys_audit', 'view'), async (req, res, next) => {
  try {
    res.json(await db.all('SELECT code, name, sections FROM erp_modules WHERE is_active = TRUE ORDER BY sort_order, code'));
  } catch (e) { next(e); }
});

router.get('/', requireModulePermission('sys_audit', 'view'), async (req, res, next) => {
  try {
    const result = await queryAuditLogs({
      moduleCode: req.query.moduleCode,
      action: req.query.action,
      recordType: req.query.recordType,
      recordNumber: req.query.recordNumber,
      actorUserId: req.query.actorUserId,
      search: req.query.search,
      fromDate: req.query.fromDate,
      toDate: req.query.toDate,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (e) { next(e); }
});

router.get('/export', requireModulePermission('sys_audit', 'export'), async (req, res, next) => {
  try {
    const { rows } = await queryAuditLogs({ ...req.query, limit: 500, offset: 0 });
    await logAudit(db, {
      actor: req.erpUser, req, moduleCode: 'sys_audit', recordType: 'audit_export',
      recordId: String(rows.length), action: 'export_csv',
      newValues: { row_count: rows.length },
    });

    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['id', 'created_at', 'actor_email', 'actor_name', 'ip_address', 'module_code', 'module_section', 'record_type', 'record_id', 'record_number', 'action', 'reason'];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([r.id, r.created_at, r.actor_email, r.actor_name, r.ip_address, r.module_code, r.module_section, r.record_type, r.record_id, r.record_number, r.action, r.reason].map(esc).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cgp-erp-audit-${Date.now()}.csv"`);
    res.send(lines.join('\n'));
  } catch (e) { next(e); }
});

// Explicitly reject any mutation attempts on the audit log API
router.all('*', (req, res) => {
  res.status(405).json({ error: 'Audit logs are read-only and immutable.' });
});

module.exports = router;
