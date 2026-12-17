const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission } = require('../../middleware/erpAuth');
const { submitForApproval } = require('../../services/approvalEngine');
const { nextDocumentNumber } = require('../../services/numberingService');
const { calculateTaxAmount, getActiveTaxByCode, roundMoney } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('m6_invoices', 'view'), async (_req, res, next) => {
  try {
    const [invoices, taxRates, openPos] = await Promise.all([
      db.all(
        `SELECT inv.*, s.legal_name AS supplier_name, s.supplier_code, po.po_number, grn.grn_number,
                p.project_code, g.grant_code, bl.budget_code,
                GREATEST(0, inv.net_payable - inv.amount_paid)::numeric AS outstanding_balance,
                GREATEST(0, (CURRENT_DATE - inv.due_date))::int AS days_overdue
         FROM erp_invoices inv
         JOIN erp_suppliers s ON s.id = inv.supplier_id
         LEFT JOIN erp_purchase_orders po ON po.id = inv.po_id
         LEFT JOIN erp_grns grn ON grn.id = inv.grn_id
         JOIN erp_projects p ON p.id = inv.project_id
         JOIN erp_grants g ON g.id = inv.grant_id
         JOIN erp_budget_lines bl ON bl.id = inv.budget_line_id
         ORDER BY inv.created_at DESC LIMIT 200`,
      ),
      db.all('SELECT code, name, tax_type, rate_percent, calculation_mode, is_confirmed FROM erp_tax_rates WHERE is_active = TRUE ORDER BY code ASC'),
      db.all(
        `SELECT po.id, po.po_number, po.supplier_id, po.project_id, po.grant_id, po.budget_line_id, po.total_amount, po.currency, po.status,
                s.legal_name AS supplier_name,
                (SELECT g.id FROM erp_grns g WHERE g.po_id = po.id AND g.status IN ('accepted','partial') ORDER BY g.id DESC LIMIT 1) AS latest_grn_id,
                (SELECT g.grn_number FROM erp_grns g WHERE g.po_id = po.id AND g.status IN ('accepted','partial') ORDER BY g.id DESC LIMIT 1) AS latest_grn_number
         FROM erp_purchase_orders po
         JOIN erp_suppliers s ON s.id = po.supplier_id
         WHERE po.status IN ('issued','partially_delivered','delivered')
         ORDER BY po.created_at DESC`,
      ),
    ]);

    const ageing = { current: 0, '1_30': 0, '31_60': 0, '61_90': 0, over_90: 0 };
    for (const inv of invoices) {
      const bal = Number(inv.outstanding_balance || 0);
      if (bal <= 0 || ['cancelled', 'rejected', 'paid'].includes(inv.status)) continue;
      const d = Number(inv.days_overdue || 0);
      if (d <= 0) ageing.current += bal;
      else if (d <= 30) ageing['1_30'] += bal;
      else if (d <= 60) ageing['31_60'] += bal;
      else if (d <= 90) ageing['61_90'] += bal;
      else ageing.over_90 += bal;
    }

    res.json({
      kpis: {
        totalInvoices: invoices.length,
        exceptionsCount: invoices.filter((i) => i.status === 'exception').length,
        approvedUnpaid: invoices.filter((i) => ['approved', 'scheduled', 'partially_paid'].includes(i.status)).reduce((s, i) => s + Number(i.outstanding_balance || 0), 0),
        overdueCount: invoices.filter((i) => Number(i.outstanding_balance) > 0 && Number(i.days_overdue) > 0 && !['paid', 'cancelled', 'rejected'].includes(i.status)).length,
      },
      ageing,
      invoices,
      taxRates,
      openPos,
    });
  } catch (e) { next(e); }
});

router.post('/', requireModulePermission('m6_invoices', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.supplier_id || !b.supplier_invoice_number || !b.due_date) {
      return res.status(400).json({ error: 'Supplier, supplier invoice number, and due date are required.' });
    }
    const supplier = await db.get('SELECT * FROM erp_suppliers WHERE id = $1', [b.supplier_id]);
    if (!supplier || !['approved', 'preferred'].includes(supplier.status)) {
      return res.status(400).json({ error: 'Invoices require an approved or preferred supplier.' });
    }
    const dup = await db.get(
      'SELECT inv_number FROM erp_invoices WHERE supplier_id = $1 AND LOWER(supplier_invoice_number) = LOWER($2)',
      [supplier.id, String(b.supplier_invoice_number).trim()],
    );
    if (dup) {
      return res.status(409).json({ error: `Duplicate supplier invoice blocked: already recorded as ${dup.inv_number}.` });
    }

    let projectId = b.project_id ? Number(b.project_id) : null;
    let grantId = b.grant_id ? Number(b.grant_id) : null;
    let budgetLineId = b.budget_line_id ? Number(b.budget_line_id) : null;
    let departmentId = b.department_id ? Number(b.department_id) : null;
    let po = null;
    let grn = null;

    if (b.po_id) {
      po = await db.get('SELECT * FROM erp_purchase_orders WHERE id = $1', [b.po_id]);
      if (!po) return res.status(400).json({ error: 'Linked Purchase Order not found.' });
      projectId = po.project_id;
      grantId = po.grant_id;
      budgetLineId = po.budget_line_id;
      departmentId = po.department_id;
      if (b.grn_id) grn = await db.get('SELECT * FROM erp_grns WHERE id = $1 AND po_id = $2', [b.grn_id, po.id]);
      else grn = await db.get("SELECT * FROM erp_grns WHERE po_id = $1 AND status IN ('accepted','partial') ORDER BY id DESC LIMIT 1", [po.id]);
    } else {
      if (!String(b.non_po_justification || '').trim()) {
        return res.status(400).json({ error: 'Non-PO invoices require an explicit justification and project/budget line.' });
      }
      const line = await db.get('SELECT * FROM erp_budget_lines WHERE id = $1', [budgetLineId]);
      if (!line) return res.status(400).json({ error: 'Valid budget line is required for non-PO invoice.' });
      projectId = line.project_id;
      grantId = line.grant_id;
    }

    const subtotal = roundMoney(b.subtotal_amount || 0);
    if (subtotal <= 0) return res.status(400).json({ error: 'Invoice subtotal must be greater than zero.' });

    let vatAmount = 0;
    let grossAmount = subtotal;
    if (b.vat_rate_code) {
      const vatRule = await getActiveTaxByCode(b.vat_rate_code, b.invoice_date);
      if (vatRule) {
        const calc = calculateTaxAmount({ amount: subtotal, ratePercent: vatRule.rate_percent, calculationMode: vatRule.calculation_mode });
        vatAmount = calc.taxAmount;
        grossAmount = calc.grossAmount;
      }
    }
    let whtAmount = 0;
    if (b.wht_rate_code) {
      const whtRule = await getActiveTaxByCode(b.wht_rate_code, b.invoice_date);
      if (whtRule) {
        const netBase = roundMoney(grossAmount - vatAmount);
        whtAmount = roundMoney(netBase * (Number(whtRule.rate_percent) / 100));
      }
    }
    const netPayable = roundMoney(grossAmount - whtAmount);

    // Automated 3-way matching engine
    let matchStatus = 'non_po_justified';
    let matchNotes = 'Authorized non-PO invoice.';
    let invStatus = 'matched';
    if (po) {
      if (!grn || grn.status === 'rejected') {
        matchStatus = 'variance_exception';
        matchNotes = 'Missing accepted Goods Received Note / Service Confirmation for this PO.';
        invStatus = 'exception';
      } else if (Math.abs(grossAmount - Number(po.total_amount)) > 1) {
        matchStatus = 'variance_exception';
        matchNotes = `Amount variance: Invoice ${grossAmount} vs PO ${po.total_amount}.`;
        invStatus = 'exception';
      } else {
        matchStatus = 'matched';
        matchNotes = `Matched against ${po.po_number} and ${grn.grn_number}.`;
        invStatus = 'matched';
      }
    }

    const invNum = await nextDocumentNumber('INV');
    const row = await db.get(
      `INSERT INTO erp_invoices
         (inv_number, supplier_invoice_number, supplier_id, po_id, grn_id, project_id, grant_id, budget_line_id, department_id,
          invoice_date, due_date, currency, description, items, subtotal_amount, vat_rate_code, vat_amount,
          wht_rate_code, wht_amount, gross_amount, net_payable, three_way_match_status, match_notes, non_po_justification, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) RETURNING *`,
      [
        invNum, String(b.supplier_invoice_number).trim(), supplier.id, po?.id || null, grn?.id || null,
        projectId, grantId, budgetLineId, departmentId, b.invoice_date || new Date().toISOString().slice(0, 10), b.due_date,
        b.currency || po?.currency || 'KES', b.description || '', JSON.stringify(b.items || []), subtotal,
        b.vat_rate_code || '', vatAmount, b.wht_rate_code || '', whtAmount, grossAmount, netPayable,
        matchStatus, matchNotes, b.non_po_justification || '', invStatus, req.erpUser.id,
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm6_invoices', recordType: 'invoice', recordId: String(row.id), recordNumber: row.inv_number, action: 'create', newValues: { gross_amount: grossAmount, net_payable: netPayable, three_way_match_status: matchStatus } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/:id/resolve-exception', requireModulePermission('m6_invoices', 'edit'), async (req, res, next) => {
  try {
    if (!hasPermission(req.permissions, 'm6_invoices', 'approve') && !hasPermission(req.permissions, 'm6_invoices', 'administer')) {
      return res.status(403).json({ error: 'Resolving a 3-way matching exception requires M6 approve or administer authorization.' });
    }
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'Exception resolution justification is required.' });
    const row = await db.get(
      "UPDATE erp_invoices SET three_way_match_status = 'matched', match_notes = $1, status = 'matched', updated_at = NOW() WHERE id = $2 AND status = 'exception' RETURNING *",
      [`Exception approved (${req.erpUser.full_name}): ${reason}`, req.params.id],
    );
    if (!row) return res.status(404).json({ error: 'Exception invoice not found.' });
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm6_invoices', recordType: 'invoice', recordId: String(row.id), recordNumber: row.inv_number, action: 'exception_resolved', reason });
    res.json(row);
  } catch (e) { next(e); }
});

router.post('/:id/submit', requireModulePermission('m6_invoices', 'submit'), async (req, res, next) => {
  try {
    const inv = await db.get('SELECT * FROM erp_invoices WHERE id = $1', [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
    if (inv.status === 'exception') {
      return res.status(422).json({ error: `Cannot submit unmatched invoice (${inv.match_notes}). Resolve exception first.` });
    }
    if (!['captured', 'matched', 'returned'].includes(inv.status)) {
      return res.status(409).json({ error: `Cannot submit invoice in status "${inv.status}".` });
    }
    const approvalReq = await submitForApproval({
      documentType: 'invoice',
      documentId: inv.id,
      documentNumber: inv.inv_number,
      moduleCode: 'm6_invoices',
      title: `Invoice ${inv.inv_number} (${inv.supplier_invoice_number})`,
      requester: req.erpUser,
      departmentId: inv.department_id,
      projectId: inv.project_id,
      amount: inv.net_payable,
      currency: inv.currency,
      req,
    });
    const updated = await db.get(
      "UPDATE erp_invoices SET status = 'pending_approval', approval_request_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [approvalReq.id, inv.id],
    );
    res.json({ invoice: updated, approvalRequest: approvalReq });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

module.exports = router;
