const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { processEmailOutboxBatch } = require('../../services/notificationService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('erp_notifications', 'view'), async (req, res, next) => {
  try {
    const unreadOnly = req.query.unread === 'true';
    const eventType = String(req.query.type || '').trim();
    const clauses = ['user_id = $1'];
    const params = [req.erpUser.id];
    if (unreadOnly) clauses.push('is_read = FALSE');
    if (eventType) {
      params.push(eventType);
      clauses.push(`event_type = $${params.length}`);
    }
    const rows = await db.all(
      `SELECT * FROM erp_notifications
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC LIMIT 150`,
      params,
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/:id/read', requireModulePermission('erp_notifications', 'edit'), async (req, res, next) => {
  try {
    const r = await db.run(
      'UPDATE erp_notifications SET is_read = TRUE, read_at = NOW() WHERE id = $1 AND user_id = $2',
      [req.params.id, req.erpUser.id],
    );
    if (!r.changes) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/read-all', requireModulePermission('erp_notifications', 'edit'), async (req, res, next) => {
  try {
    await db.run('UPDATE erp_notifications SET is_read = TRUE, read_at = NOW() WHERE user_id = $1 AND is_read = FALSE', [req.erpUser.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- Email Outbox & Templates (System Settings admins) ---------- */
router.get('/outbox', requireModulePermission('sys_settings', 'view'), async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM erp_email_outbox ORDER BY created_at DESC LIMIT 100');
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/outbox/process', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const results = await processEmailOutboxBatch({ limit: 25 });
    res.json({ processed: results.length, results });
  } catch (e) { next(e); }
});

router.get('/templates', requireModulePermission('sys_settings', 'view'), async (req, res, next) => {
  try {
    res.json(await db.all('SELECT * FROM erp_email_templates ORDER BY code ASC'));
  } catch (e) { next(e); }
});

router.put('/templates/:code', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_email_templates WHERE code = $1', [req.params.code]);
    if (!existing) return res.status(404).json({ error: 'Template not found.' });
    const { subject_template, body_html_template, body_text_template, is_active } = req.body || {};
    const updated = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `UPDATE erp_email_templates
         SET subject_template = COALESCE($1, subject_template),
             body_html_template = COALESCE($2, body_html_template),
             body_text_template = COALESCE($3, body_text_template),
             is_active = COALESCE($4, is_active),
             updated_by = $5,
             updated_at = NOW()
         WHERE code = $6 RETURNING *`,
        [subject_template ?? null, body_html_template ?? null, body_text_template ?? null, is_active ?? null, req.erpUser.id, existing.code],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_email_template',
        recordId: existing.code, recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: row,
      });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

module.exports = router;
