const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { submitForApproval } = require('../../services/approvalEngine');
const { nextDocumentNumber } = require('../../services/numberingService');
const { roundMoney } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('m7_payments', 'view'), async (_req, res, next) => {
  try {
    const [payments, advances, accounts, pettyCashTxns, payableInvoices] = await Promise.all([
      db.all(
        `SELECT pay.*, fa.account_name, fa.account_type, p.project_code, g.grant_code,
                req_u.full_name AS requester_name, exec_u.full_name AS paid_by_name
         FROM erp_payments pay
         LEFT JOIN erp_financial_accounts fa ON fa.id = pay.financial_account_id
         LEFT JOIN erp_projects p ON p.id = pay.project_id
         LEFT JOIN erp_grants g ON g.id = pay.grant_id
         JOIN erp_users req_u ON req_u.id = pay.requester_user_id
         LEFT JOIN erp_users exec_u ON exec_u.id = pay.paid_by
         ORDER BY pay.created_at DESC LIMIT 200`,
      ),
      db.all(
        `SELECT adv.*, u.full_name AS staff_name, tr.tr_number, b.btor_number, p.project_code,
                GREATEST(0, adv.original_amount - adv.amount_retired)::numeric AS outstanding_balance
         FROM erp_staff_advances adv
         JOIN erp_users u ON u.id = adv.staff_user_id
         LEFT JOIN erp_travel_requisitions tr ON tr.id = adv.travel_requisition_id
         LEFT JOIN erp_btor_reports b ON b.id = adv.btor_id
         LEFT JOIN erp_projects p ON p.id = adv.project_id
         ORDER BY adv.created_at DESC`,
      ),
      db.all(
        `SELECT fa.*, u.full_name AS custodian_name
         FROM erp_financial_accounts fa
         LEFT JOIN erp_users u ON u.id = fa.custodian_user_id
         WHERE fa.is_active = TRUE
         ORDER BY fa.account_type, fa.account_name`,
      ),
      db.all(
        `SELECT pc.*, fa.account_name, u.full_name AS recorded_by_name
         FROM erp_petty_cash_txns pc
         JOIN erp_financial_accounts fa ON fa.id = pc.financial_account_id
         JOIN erp_users u ON u.id = pc.recorded_by
         ORDER BY pc.created_at DESC LIMIT 100`,
      ),
      db.all(
        `SELECT inv.id, inv.inv_number, inv.supplier_id, inv.supplier_invoice_number, inv.net_payable, inv.amount_paid,
                inv.currency, s.legal_name AS supplier_name, GREATEST(0, inv.net_payable - inv.amount_paid)::numeric AS remaining
         FROM erp_invoices inv
         JOIN erp_suppliers s ON s.id = inv.supplier_id
         WHERE inv.status IN ('approved','scheduled','partially_paid') AND inv.net_payable > inv.amount_paid
         ORDER BY inv.due_date ASC`,
      ),
    ]);

    res.json({
      kpis: {
        awaitingApproval: payments.filter((p) => p.status === 'pending_approval').length,
        readyToExecute: payments.filter((p) => ['approved', 'scheduled'].includes(p.status)).length,
        paidCount: payments.filter((p) => ['paid', 'reconciled'].includes(p.status)).length,
        outstandingAdvancesTotal: advances.filter((a) => ['outstanding', 'partially_retired'].includes(a.status)).reduce((s, a) => s + Number(a.outstanding_balance || 0), 0),
        pettyCashBalance: accounts.filter((a) => a.account_type === 'petty_cash').reduce((s, a) => s + Number(a.current_balance || 0), 0),
      },
      payments,
      advances,
      accounts,
      pettyCashTxns,
      payableInvoices,
    });
  } catch (e) { next(e); }
});

router.post('/', requireModulePermission('m7_payments', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.payment_type || !b.justification) {
      return res.status(400).json({ error: 'Payment type and justification are required.' });
    }
    if (b.payment_type === 'payroll_batch') {
      return res.status(400).json({ error: 'Payroll batches must be posted from the approved Payroll run.' });
    }
    let supplierId = b.supplier_id ? Number(b.supplier_id) : null;
    let staffUserId = b.staff_user_id ? Number(b.staff_user_id) : null;
    let payeeType = b.payee_type || (b.invoice_id ? 'supplier' : 'staff');
    let payeeName = String(b.payee_name || '').trim();
    let projectId = b.project_id ? Number(b.project_id) : null;
    let grantId = b.grant_id ? Number(b.grant_id) : null;
    let budgetLineId = b.budget_line_id ? Number(b.budget_line_id) : null;
    let departmentId = b.department_id ? Number(b.department_id) : null;
    let sourceType = b.source_type || 'direct';
    let sourceId = b.source_id ? Number(b.source_id) : null;
    let sourceNumber = b.source_number || '';
    let currency = b.currency || 'KES';
    let amount = roundMoney(b.amount || 0);

    if (b.invoice_id) {
      const inv = await db.get('SELECT inv.*, s.legal_name, s.status AS supplier_status, s.payment_preference FROM erp_invoices inv JOIN erp_suppliers s ON s.id = inv.supplier_id WHERE inv.id = $1', [b.invoice_id]);
      if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
      if (!['approved', 'scheduled', 'partially_paid'].includes(inv.status)) {
        return res.status(409).json({ error: `Invoice must be approved before creating payment (status "${inv.status}").` });
      }
      if (['suspended', 'blacklisted'].includes(inv.supplier_status)) {
        return res.status(422).json({ error: `Supplier is ${inv.supplier_status}; payments blocked.` });
      }
      const pendingBankChange = await db.get(
        "SELECT submitted_by FROM erp_supplier_bank_changes WHERE supplier_id = $1 AND status = 'pending_approval' LIMIT 1",
        [inv.supplier_id],
      );
      if (pendingBankChange && Number(pendingBankChange.submitted_by) === Number(req.erpUser.id)) {
        return res.status(403).json({ error: 'Separation of duties violation: supplier bank editor cannot initiate payment during pending bank review.' });
      }
      const remaining = roundMoney(Number(inv.net_payable) - Number(inv.amount_paid));
      amount = b.amount ? roundMoney(b.amount) : remaining;
      if (amount <= 0 || amount > remaining) {
        return res.status(400).json({ error: `Payment amount (${amount}) must be > 0 and <= remaining balance (${remaining}).` });
      }
      supplierId = inv.supplier_id;
      payeeType = 'supplier';
      payeeName = inv.legal_name;
      projectId = inv.project_id;
      grantId = inv.grant_id;
      budgetLineId = inv.budget_line_id;
      departmentId = inv.department_id;
      sourceType = 'invoice';
      sourceId = inv.id;
      sourceNumber = inv.inv_number;
      currency = inv.currency;
    }

    if (amount <= 0 || !payeeName) {
      return res.status(400).json({ error: 'Valid payee name and positive amount are required.' });
    }

    const payNumber = await nextDocumentNumber('PAY');
    const row = await db.get(
      `INSERT INTO erp_payments
         (pay_number, payment_type, payee_type, supplier_id, staff_user_id, payee_name, source_type, source_id, source_number,
          invoice_id, travel_requisition_id, project_id, grant_id, budget_line_id, department_id, amount, currency,
          payment_method, financial_account_id, requester_user_id, justification, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'draft')
       RETURNING *`,
      [
        payNumber, b.payment_type, payeeType, supplierId, staffUserId, payeeName, sourceType, sourceId, sourceNumber,
        b.invoice_id || null, b.travel_requisition_id || null, projectId, grantId, budgetLineId, departmentId,
        amount, currency, b.payment_method || 'bank_transfer', b.financial_account_id || null,
        req.erpUser.id, String(b.justification).trim(),
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm7_payments', recordType: 'payment_request', recordId: String(row.id), recordNumber: row.pay_number, action: 'create', newValues: { amount, payeeName } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/:id/submit', requireModulePermission('m7_payments', 'submit'), async (req, res, next) => {
  try {
    const pay = await db.get('SELECT * FROM erp_payments WHERE id = $1', [req.params.id]);
    if (!pay) return res.status(404).json({ error: 'Payment not found.' });
    if (pay.status !== 'draft') return res.status(409).json({ error: `Cannot submit payment in status "${pay.status}".` });
    const approvalReq = await submitForApproval({
      documentType: 'payment_request',
      documentId: pay.id,
      documentNumber: pay.pay_number,
      moduleCode: 'm7_payments',
      title: `Payment ${pay.pay_number}: ${pay.payee_name}`,
      requester: req.erpUser,
      departmentId: pay.department_id,
      projectId: pay.project_id,
      amount: pay.amount,
      currency: pay.currency,
      req,
    });
    const updated = await db.get(
      "UPDATE erp_payments SET status = 'pending_approval', approval_request_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [approvalReq.id, pay.id],
    );
    res.json({ payment: updated, approvalRequest: approvalReq });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/:id/execute', requireModulePermission('m7_payments', 'edit'), async (req, res, next) => {
  try {
    const pay = await db.get('SELECT * FROM erp_payments WHERE id = $1', [req.params.id]);
    if (!pay) return res.status(404).json({ error: 'Payment voucher not found.' });
    if (!['approved', 'scheduled', 'failed'].includes(pay.status)) {
      return res.status(409).json({ error: `Payment cannot be executed from status "${pay.status}".` });
    }
    // Enforce Separation of Duties: Requester, Approver, and Payer must be distinct individuals when requester != system
    if (Number(pay.requester_user_id) === Number(req.erpUser.id)) {
      return res.status(403).json({ error: 'Separation of duties violation: payment requester cannot execute the payment.' });
    }
    if (pay.approval_request_id) {
      const approvers = await db.all("SELECT actor_user_id FROM erp_approval_actions WHERE request_id = $1 AND action = 'approve'", [pay.approval_request_id]);
      if (approvers.some((a) => Number(a.actor_user_id) === Number(req.erpUser.id))) {
        return res.status(403).json({ error: 'Separation of duties violation: payment approver cannot execute the same payment.' });
      }
    }
    const b = req.body || {};
    if (!b.financial_account_id || !String(b.external_reference || '').trim()) {
      return res.status(400).json({ error: 'Financial account and external bank / M-Pesa transaction reference are required.' });
    }

    const updated = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `UPDATE erp_payments
         SET status = 'paid',
             financial_account_id = $1,
             external_reference = $2,
             paid_at = COALESCE($3::timestamptz, NOW()),
             paid_by = $4,
             updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [Number(b.financial_account_id), String(b.external_reference).trim(), b.paid_at || null, req.erpUser.id, pay.id],
      )).rows[0];

      await client.query('UPDATE erp_financial_accounts SET current_balance = current_balance - $1 WHERE id = $2', [pay.amount, Number(b.financial_account_id)]);

      if (pay.invoice_id) {
        const inv = (await client.query('SELECT * FROM erp_invoices WHERE id = $1 FOR UPDATE', [pay.invoice_id])).rows[0];
        if (inv) {
          const newPaid = roundMoney(Number(inv.amount_paid) + Number(pay.amount));
          const invStatus = newPaid >= Number(inv.net_payable) ? 'paid' : 'partially_paid';
          await client.query('UPDATE erp_invoices SET amount_paid = $1, status = $2, updated_at = NOW() WHERE id = $3', [newPaid, invStatus, inv.id]);
        }
      }

      if (pay.payment_type === 'travel_advance' && pay.travel_requisition_id) {
        await client.query("UPDATE erp_travel_requisitions SET status = 'advance_paid', updated_at = NOW() WHERE id = $1 AND status IN ('approved','advance_processing')", [pay.travel_requisition_id]);
        await client.query("UPDATE erp_staff_advances SET status = 'outstanding', issued_date = CURRENT_DATE, updated_at = NOW() WHERE payment_id = $1 OR travel_requisition_id = $2", [pay.id, pay.travel_requisition_id]);
      }

      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm7_payments', recordType: 'payment_request', recordId: String(pay.id), recordNumber: pay.pay_number, action: 'payment_executed', newValues: { external_reference: row.external_reference, amount: pay.amount } });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/petty-cash', requireModulePermission('m7_payments', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const amt = roundMoney(b.amount || 0);
    if (!b.financial_account_id || !b.txn_type || !b.description || amt <= 0) {
      return res.status(400).json({ error: 'Account, transaction type, description, and positive amount are required.' });
    }
    const txn = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `INSERT INTO erp_petty_cash_txns (financial_account_id, custodian_user_id, txn_type, description, amount, receipt_ref, project_id, txn_date, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::date, CURRENT_DATE),$9) RETURNING *`,
        [Number(b.financial_account_id), req.erpUser.id, b.txn_type, String(b.description).trim(), amt, b.receipt_ref || '', b.project_id || null, b.txn_date || null, req.erpUser.id],
      )).rows[0];
      const delta = b.txn_type === 'expense' ? -amt : amt;
      await client.query('UPDATE erp_financial_accounts SET current_balance = current_balance + $1 WHERE id = $2', [delta, Number(b.financial_account_id)]);
      return row;
    });
    res.status(201).json(txn);
  } catch (e) { next(e); }
});

module.exports = router;
