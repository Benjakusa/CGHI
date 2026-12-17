const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission } = require('../../middleware/erpAuth');
const { nextDocumentNumber } = require('../../services/numberingService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('m5_suppliers', 'view'), async (_req, res, next) => {
  try {
    const [suppliers, expiringDocs, bankChanges, contracts, evaluations] = await Promise.all([
      db.all(
        `SELECT s.*, u.full_name AS approved_by_name,
                (SELECT ROUND(AVG((e.quality_score + e.delivery_score + e.quantity_score + e.compliance_score + e.communication_score) / 5.0), 2)
                 FROM erp_supplier_evaluations e WHERE e.supplier_id = s.id) AS avg_rating,
                (SELECT COUNT(*)::int FROM erp_supplier_documents sd WHERE sd.supplier_id = s.id AND sd.expiry_date IS NOT NULL AND sd.expiry_date <= CURRENT_DATE + INTERVAL '60 days') AS expiring_docs_count
         FROM erp_suppliers s
         LEFT JOIN erp_users u ON u.id = s.approved_by
         ORDER BY s.legal_name ASC`,
      ),
      db.all(
        `SELECT sd.*, s.legal_name AS supplier_name, s.supplier_code
         FROM erp_supplier_documents sd
         JOIN erp_suppliers s ON s.id = sd.supplier_id
         WHERE sd.expiry_date IS NOT NULL AND sd.expiry_date <= CURRENT_DATE + INTERVAL '60 days'
         ORDER BY sd.expiry_date ASC`,
      ),
      db.all(
        `SELECT bc.*, s.legal_name AS supplier_name, su.full_name AS submitted_by_name, ru.full_name AS reviewed_by_name
         FROM erp_supplier_bank_changes bc
         JOIN erp_suppliers s ON s.id = bc.supplier_id
         JOIN erp_users su ON su.id = bc.submitted_by
         LEFT JOIN erp_users ru ON ru.id = bc.reviewed_by
         ORDER BY bc.created_at DESC LIMIT 50`,
      ),
      db.all(
        `SELECT c.*, s.legal_name AS supplier_name
         FROM erp_supplier_contracts c
         JOIN erp_suppliers s ON s.id = c.supplier_id
         ORDER BY c.end_date ASC`,
      ),
      db.all(
        `SELECT e.*, s.legal_name AS supplier_name, u.full_name AS evaluator_name
         FROM erp_supplier_evaluations e
         JOIN erp_suppliers s ON s.id = e.supplier_id
         LEFT JOIN erp_users u ON u.id = e.evaluated_by
         ORDER BY e.created_at DESC LIMIT 50`,
      ),
    ]);
    res.json({ suppliers, expiringDocs, bankChanges, contracts, evaluations });
  } catch (e) { next(e); }
});

router.post('/', requireModulePermission('m5_suppliers', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.legal_name) return res.status(400).json({ error: 'Legal supplier name is required.' });
    const code = String(b.supplier_code || await nextDocumentNumber('SUP')).trim().toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_suppliers
         (supplier_code, legal_name, trading_name, registration_number, category, physical_address, postal_address,
          contact_person, email, phone, tax_pin, bank_name, bank_branch, bank_account_holder, bank_account_number,
          payment_preference, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'submitted',$17)
       RETURNING *`,
      [
        code, String(b.legal_name).trim(), b.trading_name || '', b.registration_number || '',
        b.category || 'goods_services', b.physical_address || '', b.postal_address || '',
        b.contact_person || '', b.email || '', b.phone || '', b.tax_pin || '',
        b.bank_name || '', b.bank_branch || '', b.bank_account_holder || '', b.bank_account_number || '',
        b.payment_preference || 'bank_transfer', req.erpUser.id,
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm5_suppliers', recordType: 'erp_supplier', recordId: String(row.id), recordNumber: row.supplier_code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/:id/status', requireModulePermission('m5_suppliers', 'view'), async (req, res, next) => {
  try {
    const { status } = req.body || {};
    const target = await db.get('SELECT * FROM erp_suppliers WHERE id = $1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'Supplier not found.' });
    const allowed = ['draft', 'submitted', 'verification', 'pending_approval', 'approved', 'preferred', 'suspended', 'blacklisted', 'inactive'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid supplier status.' });

    if (['approved', 'preferred'].includes(status) && !hasPermission(req.permissions, 'm5_suppliers', 'approve')) {
      return res.status(403).json({ error: 'Forbidden: approving a supplier requires m5_suppliers approve permission.' });
    }
    if (['approved', 'preferred'].includes(status) && Number(target.created_by) === Number(req.erpUser.id)) {
      return res.status(403).json({ error: 'Separation of duties violation: supplier creator cannot self-approve supplier.' });
    }
    if (!['approved', 'preferred'].includes(status) && !hasPermission(req.permissions, 'm5_suppliers', 'edit') && !hasPermission(req.permissions, 'm5_suppliers', 'reject')) {
      return res.status(403).json({ error: 'Forbidden: missing supplier status edit/reject permission.' });
    }

    const row = await db.get(
      `UPDATE erp_suppliers
       SET status = $1,
           approved_by = CASE WHEN $1 IN ('approved','preferred') THEN $2 ELSE approved_by END,
           updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [status, req.erpUser.id, target.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm5_suppliers', recordType: 'erp_supplier', recordId: String(target.id), recordNumber: target.supplier_code, action: `status_${status}`, previousValues: { status: target.status }, newValues: { status } });
    res.json(row);
  } catch (e) { next(e); }
});

router.post('/:id/documents', requireModulePermission('m5_suppliers', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.doc_type) return res.status(400).json({ error: 'Document type is required.' });
    const row = await db.get(
      `INSERT INTO erp_supplier_documents (supplier_id, doc_type, document_number, issue_date, expiry_date, document_id, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.params.id, b.doc_type, b.document_number || '', b.issue_date || null, b.expiry_date || null, b.document_id || null, b.notes || ''],
    );
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/:id/bank-change', requireModulePermission('m5_suppliers', 'edit'), async (req, res, next) => {
  try {
    const supplier = await db.get('SELECT * FROM erp_suppliers WHERE id = $1', [req.params.id]);
    if (!supplier) return res.status(404).json({ error: 'Supplier not found.' });
    const b = req.body || {};
    if (!b.new_bank_name || !b.new_account_holder || !b.new_account_number || !b.reason) {
      return res.status(400).json({ error: 'Bank name, account holder, account number, and change reason are required.' });
    }
    const row = await db.get(
      `INSERT INTO erp_supplier_bank_changes
         (supplier_id, previous_details, new_bank_name, new_bank_branch, new_account_holder, new_account_number, reason, status, submitted_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_approval',$8) RETURNING *`,
      [
        supplier.id,
        JSON.stringify({ bank_name: supplier.bank_name, bank_branch: supplier.bank_branch, bank_account_holder: supplier.bank_account_holder, bank_account_number: supplier.bank_account_number }),
        b.new_bank_name, b.new_bank_branch || '', b.new_account_holder, b.new_account_number, b.reason, req.erpUser.id,
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm5_suppliers', recordType: 'supplier_bank_change', recordId: String(row.id), recordNumber: supplier.supplier_code, action: 'bank_change_submitted', newValues: { new_bank_name: b.new_bank_name } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/bank-changes/:changeId/decision', requireModulePermission('m5_suppliers', 'approve'), async (req, res, next) => {
  try {
    const { decision } = req.body || {};
    if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Decision must be approve or reject.' });
    const chg = await db.get('SELECT * FROM erp_supplier_bank_changes WHERE id = $1', [req.params.changeId]);
    if (!chg) return res.status(404).json({ error: 'Bank change request not found.' });
    if (chg.status !== 'pending_approval') return res.status(409).json({ error: `Already ${chg.status}.` });
    if (Number(chg.submitted_by) === Number(req.erpUser.id)) {
      return res.status(403).json({ error: 'Separation of duties violation: the person who submits supplier bank changes cannot verify or approve them.' });
    }
    const updated = await db.withTransaction(async (client) => {
      const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
      const row = (await client.query(
        'UPDATE erp_supplier_bank_changes SET status = $1, reviewed_by = $2, reviewed_at = NOW() WHERE id = $3 RETURNING *',
        [nextStatus, req.erpUser.id, chg.id],
      )).rows[0];
      if (nextStatus === 'approved') {
        await client.query(
          `UPDATE erp_suppliers
           SET bank_name = $1, bank_branch = $2, bank_account_holder = $3, bank_account_number = $4, updated_at = NOW()
           WHERE id = $5`,
          [chg.new_bank_name, chg.new_bank_branch, chg.new_account_holder, chg.new_account_number, chg.supplier_id],
        );
      }
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm5_suppliers', recordType: 'supplier_bank_change', recordId: String(chg.id), action: `bank_change_${nextStatus}`, previousValues: chg.previous_details });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/:id/evaluations', requireModulePermission('m5_suppliers', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const row = await db.get(
      `INSERT INTO erp_supplier_evaluations (supplier_id, po_id, quality_score, delivery_score, quantity_score, compliance_score, communication_score, notes, evaluated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.params.id, b.po_id || null, Number(b.quality_score || 5), Number(b.delivery_score || 5), Number(b.quantity_score || 5), Number(b.compliance_score || 5), Number(b.communication_score || 5), b.notes || '', req.erpUser.id],
    );
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/:id/contracts', requireModulePermission('m5_suppliers', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.start_date || !b.end_date) return res.status(400).json({ error: 'Start and end dates are required.' });
    const contractNum = String(b.contract_number || await nextDocumentNumber('CTR')).toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_supplier_contracts (supplier_id, contract_number, contract_type, contract_value, currency, start_date, end_date, renewal_conditions, department_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active') RETURNING *`,
      [req.params.id, contractNum, b.contract_type || 'framework', Number(b.contract_value || 0), b.currency || 'KES', b.start_date, b.end_date, b.renewal_conditions || '', b.department_id || null],
    );
    res.status(201).json(row);
  } catch (e) { next(e); }
});

module.exports = router;
