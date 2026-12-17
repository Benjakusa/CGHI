const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, getPermissionScope } = require('../../middleware/erpAuth');
const { checkBudgetLine } = require('../../services/budgetEngine');
const { submitForApproval } = require('../../services/approvalEngine');
const { nextDocumentNumber } = require('../../services/numberingService');
const { getSetting, roundMoney } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

async function resolveSourcingMethod(totalAmount, isEmergency = false) {
  if (isEmergency) return 'emergency';
  const bands = await getSetting('procurement_value_bands', { direct_purchase_max: 50000, three_quotations_max: 500000 });
  const amt = Number(totalAmount || 0);
  if (amt <= Number(bands.direct_purchase_max || 50000)) return 'direct_purchase';
  if (amt <= Number(bands.three_quotations_max || 500000)) return 'three_quotations';
  return 'formal_tender';
}

function buildScopeSql(req, alias = 'pr') {
  const scope = getPermissionScope(req.permissions, 'm4_procurement');
  if (scope === 'all') return { sql: '', params: [] };
  if (scope === 'department' && req.erpUser.department_id) {
    return { sql: `AND (${alias}.department_id = $1 OR ${alias}.requester_user_id = $2)`, params: [req.erpUser.department_id, req.erpUser.id] };
  }
  return { sql: `AND ${alias}.requester_user_id = $1`, params: [req.erpUser.id] };
}

router.get('/overview', requireModulePermission('m4_procurement', 'view'), async (req, res, next) => {
  try {
    const scope = buildScopeSql(req, 'pr');
    const [requisitions, quotations, purchaseOrders, grns, approvedSuppliers] = await Promise.all([
      db.all(
        `SELECT pr.*, u.full_name AS requester_name, d.name AS department_name,
                p.project_code, p.name AS project_name, g.grant_code, bl.budget_code
         FROM erp_purchase_requisitions pr
         JOIN erp_users u ON u.id = pr.requester_user_id
         LEFT JOIN erp_departments d ON d.id = pr.department_id
         JOIN erp_projects p ON p.id = pr.project_id
         JOIN erp_grants g ON g.id = pr.grant_id
         JOIN erp_budget_lines bl ON bl.id = pr.budget_line_id
         WHERE 1=1 ${scope.sql}
         ORDER BY pr.created_at DESC LIMIT 200`,
        scope.params,
      ),
      db.all(
        `SELECT q.*, s.legal_name AS supplier_name, s.supplier_code, pr.pr_number
         FROM erp_quotations q
         JOIN erp_suppliers s ON s.id = q.supplier_id
         JOIN erp_purchase_requisitions pr ON pr.id = q.pr_id
         ORDER BY q.pr_id DESC, q.total_quoted ASC`,
      ),
      db.all(
        `SELECT po.*, s.legal_name AS supplier_name, pr.pr_number, p.project_code, g.grant_code
         FROM erp_purchase_orders po
         JOIN erp_suppliers s ON s.id = po.supplier_id
         JOIN erp_purchase_requisitions pr ON pr.id = po.pr_id
         JOIN erp_projects p ON p.id = po.project_id
         JOIN erp_grants g ON g.id = po.grant_id
         ORDER BY po.created_at DESC LIMIT 200`,
      ),
      db.all(
        `SELECT g.*, po.po_number, s.legal_name AS supplier_name, u.full_name AS receiver_name
         FROM erp_grns g
         JOIN erp_purchase_orders po ON po.id = g.po_id
         JOIN erp_suppliers s ON s.id = g.supplier_id
         JOIN erp_users u ON u.id = g.received_by
         ORDER BY g.created_at DESC LIMIT 200`,
      ),
      db.all("SELECT id, supplier_code, legal_name, category, payment_preference FROM erp_suppliers WHERE status IN ('approved','preferred') ORDER BY legal_name ASC"),
    ]);

    const openPOs = purchaseOrders.filter((po) => ['issued', 'partially_delivered'].includes(po.status));
    const receivedNotInvoiced = purchaseOrders.filter((po) => po.status === 'delivered');
    res.json({
      kpis: {
        requisitionsCount: requisitions.length,
        openPOsCount: openPOs.length,
        receivedNotInvoicedCount: receivedNotInvoiced.length,
        grnsCount: grns.length,
      },
      requisitions,
      quotations,
      purchaseOrders,
      grns,
      approvedSuppliers,
    });
  } catch (e) { next(e); }
});

router.post('/requisitions', requireModulePermission('m4_procurement', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.project_id || !b.budget_line_id || !b.justification) {
      return res.status(400).json({ error: 'Project, budget line, and justification are required.' });
    }
    const project = await db.get('SELECT * FROM erp_projects WHERE id = $1', [b.project_id]);
    if (!project || project.status !== 'active') {
      return res.status(400).json({ error: 'Purchase requisition requires an active project.' });
    }
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (!rawItems.length) {
      return res.status(400).json({ error: 'At least one requisition line item is required.' });
    }
    const items = rawItems.map((it) => {
      const qty = Math.max(0.01, Number(it.quantity || 1));
      const unitPrice = Math.max(0, Number(it.unit_price || 0));
      return {
        description: String(it.description || '').trim(),
        quantity: qty,
        unit: it.unit || 'Each',
        unit_price: roundMoney(unitPrice),
        line_total: roundMoney(qty * unitPrice),
      };
    });
    const totalAmount = roundMoney(items.reduce((s, it) => s + it.line_total, 0));
    const isEmergency = Boolean(b.is_emergency);
    if (isEmergency && !String(b.emergency_justification || '').trim()) {
      return res.status(400).json({ error: 'Emergency justification is mandatory for emergency procurement.' });
    }
    const method = await resolveSourcingMethod(totalAmount, isEmergency);
    const prNum = await nextDocumentNumber('PR');

    const row = await db.get(
      `INSERT INTO erp_purchase_requisitions
         (pr_number, requester_user_id, department_id, project_id, activity_id, grant_id, budget_line_id,
          category, procurement_method, is_emergency, emergency_justification, required_date, delivery_location,
          justification, items, total_amount, currency, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'draft') RETURNING *`,
      [
        prNum, req.erpUser.id, b.department_id || req.erpUser.department_id || project.department_id || null,
        project.id, b.activity_id || null, project.grant_id, Number(b.budget_line_id),
        b.category || 'goods', method, isEmergency, b.emergency_justification || '',
        b.required_date || null, b.delivery_location || 'Nairobi HQ', String(b.justification).trim(),
        JSON.stringify(items), totalAmount, b.currency || 'KES',
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm4_procurement', recordType: 'purchase_requisition', recordId: String(row.id), recordNumber: row.pr_number, action: 'create', newValues: { total_amount: totalAmount, method } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/requisitions/:id/submit', requireModulePermission('m4_procurement', 'submit'), async (req, res, next) => {
  try {
    const pr = await db.get('SELECT * FROM erp_purchase_requisitions WHERE id = $1', [req.params.id]);
    if (!pr) return res.status(404).json({ error: 'Purchase requisition not found.' });
    if (!['draft', 'returned'].includes(pr.status)) {
      return res.status(409).json({ error: `Cannot submit requisition from status "${pr.status}".` });
    }
    const budgetCheck = await checkBudgetLine(db, pr.budget_line_id, pr.total_amount);
    if (budgetCheck.blocked) {
      return res.status(422).json({ error: `Budget exceeded: ${pr.currency} ${budgetCheck.availableBudget} available vs ${pr.total_amount} required.` });
    }
    const project = await db.get('SELECT project_lead_user_id FROM erp_projects WHERE id = $1', [pr.project_id]);
    const approvalReq = await submitForApproval({
      documentType: 'purchase_requisition',
      documentId: pr.id,
      documentNumber: pr.pr_number,
      moduleCode: 'm4_procurement',
      title: `PR ${pr.pr_number}: ${pr.justification.slice(0, 60)}`,
      requester: req.erpUser,
      departmentId: pr.department_id,
      projectId: pr.project_id,
      amount: pr.total_amount,
      currency: pr.currency,
      explicitApprovers: { projectLeadUserId: project?.project_lead_user_id || null },
      req,
    });
    const updated = await db.get(
      "UPDATE erp_purchase_requisitions SET status = 'pending_approval', approval_request_id = $1, submitted_at = NOW(), updated_at = NOW() WHERE id = $2 RETURNING *",
      [approvalReq.id, pr.id],
    );
    res.json({ requisition: updated, approvalRequest: approvalReq, budgetWarning: budgetCheck.warning ? budgetCheck : null });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/requisitions/:id/quotations', requireModulePermission('m4_procurement', 'edit'), async (req, res, next) => {
  try {
    const pr = await db.get('SELECT * FROM erp_purchase_requisitions WHERE id = $1', [req.params.id]);
    if (!pr) return res.status(404).json({ error: 'Purchase requisition not found.' });
    if (!['approved', 'sourcing', 'evaluated'].includes(pr.status)) {
      return res.status(409).json({ error: `PR must be approved before recording quotations (currently "${pr.status}").` });
    }
    const b = req.body || {};
    const supplier = await db.get('SELECT * FROM erp_suppliers WHERE id = $1', [b.supplier_id]);
    if (!supplier || !['approved', 'preferred'].includes(supplier.status)) {
      return res.status(400).json({ error: 'Quotations require an approved or preferred supplier (suspended/blacklisted suppliers are blocked).' });
    }
    const row = await db.get(
      `INSERT INTO erp_quotations (pr_id, supplier_id, reference_number, total_quoted, currency, delivery_days, warranty_notes, payment_terms, technical_score, financial_score, committee_notes, conflict_declared, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [pr.id, supplier.id, b.reference_number || '', roundMoney(b.total_quoted || 0), b.currency || pr.currency, Number(b.delivery_days || 14), b.warranty_notes || '', b.payment_terms || 'Net 30', Number(b.technical_score || 0), Number(b.financial_score || 0), b.committee_notes || '', Boolean(b.conflict_declared), req.erpUser.id],
    );
    if (pr.status === 'approved') {
      await db.run("UPDATE erp_purchase_requisitions SET status = 'sourcing', updated_at = NOW() WHERE id = $1", [pr.id]);
    }
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/requisitions/:id/select-quotation', requireModulePermission('m4_procurement', 'edit'), async (req, res, next) => {
  try {
    const pr = await db.get('SELECT * FROM erp_purchase_requisitions WHERE id = $1', [req.params.id]);
    if (!pr) return res.status(404).json({ error: 'PR not found.' });
    const { quotation_id, justification } = req.body || {};
    if (!quotation_id || !String(justification || '').trim()) {
      return res.status(400).json({ error: 'Selected quotation and evaluation justification are required.' });
    }
    const quoteCount = (await db.get('SELECT COUNT(*)::int AS c FROM erp_quotations WHERE pr_id = $1', [pr.id]))?.c || 0;
    if (pr.procurement_method === 'three_quotations' && quoteCount < 3 && !req.body?.exception_approved) {
      return res.status(422).json({ error: `Sourcing rule: ${pr.procurement_method} requires at least 3 supplier quotations (currently ${quoteCount}).` });
    }
    const selected = await db.withTransaction(async (client) => {
      await client.query('UPDATE erp_quotations SET is_selected = FALSE WHERE pr_id = $1', [pr.id]);
      const q = (await client.query(
        'UPDATE erp_quotations SET is_selected = TRUE, selection_justification = $1 WHERE id = $2 AND pr_id = $3 RETURNING *',
        [String(justification).trim(), quotation_id, pr.id],
      )).rows[0];
      if (!q) throw Object.assign(new Error('Quotation not found on this PR.'), { status: 404 });
      await client.query("UPDATE erp_purchase_requisitions SET status = 'evaluated', updated_at = NOW() WHERE id = $1", [pr.id]);
      return q;
    });
    res.json(selected);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/requisitions/:id/issue-po', requireModulePermission('m4_procurement', 'create'), async (req, res, next) => {
  try {
    const pr = await db.get('SELECT * FROM erp_purchase_requisitions WHERE id = $1', [req.params.id]);
    if (!pr) return res.status(404).json({ error: 'Purchase requisition not found.' });
    if (!['approved', 'sourcing', 'evaluated'].includes(pr.status)) {
      return res.status(409).json({ error: `Cannot issue PO for PR in status "${pr.status}".` });
    }
    const selectedQuote = await db.get('SELECT * FROM erp_quotations WHERE pr_id = $1 AND is_selected = TRUE LIMIT 1', [pr.id]);
    const supplierId = req.body?.supplier_id || selectedQuote?.supplier_id;
    if (!supplierId) return res.status(400).json({ error: 'Select a winning quotation or supplier before issuing a PO.' });
    const supplier = await db.get('SELECT * FROM erp_suppliers WHERE id = $1', [supplierId]);
    if (!supplier || !['approved', 'preferred'].includes(supplier.status)) {
      return res.status(400).json({ error: 'Cannot issue PO to unapproved, suspended, or blacklisted supplier.' });
    }
    if (pr.procurement_method === 'three_quotations' && !selectedQuote && !req.body?.exception_approved) {
      return res.status(422).json({ error: 'Complete competitive quotation evaluation before issuing PO.' });
    }

    const po = await db.withTransaction(async (client) => {
      const poNumber = await nextDocumentNumber('PO', { client });
      const subtotal = selectedQuote ? Number(selectedQuote.total_quoted) : Number(pr.total_amount);
      const row = (await client.query(
        `INSERT INTO erp_purchase_orders
           (po_number, pr_id, quotation_id, supplier_id, project_id, grant_id, budget_line_id, department_id,
            items, subtotal_amount, tax_amount, total_amount, currency, delivery_location, delivery_deadline, payment_terms, issued_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [
          poNumber, pr.id, selectedQuote?.id || null, supplier.id, pr.project_id, pr.grant_id, pr.budget_line_id, pr.department_id,
          JSON.stringify(pr.items || []), subtotal, pr.currency, pr.delivery_location,
          req.body?.delivery_deadline || pr.required_date || null, selectedQuote?.payment_terms || 'Net 30', req.erpUser.id,
        ],
      )).rows[0];
      await client.query("UPDATE erp_purchase_requisitions SET status = 'po_issued', updated_at = NOW() WHERE id = $1", [pr.id]);
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm4_procurement', recordType: 'purchase_order', recordId: String(row.id), recordNumber: row.po_number, action: 'po_issued', newValues: { supplier_id: supplier.id, total_amount: subtotal } });
      return row;
    });
    res.status(201).json(po);
  } catch (e) { next(e); }
});

router.post('/purchase-orders/:id/grn', requireModulePermission('m4_procurement', 'edit'), async (req, res, next) => {
  try {
    const po = await db.get('SELECT * FROM erp_purchase_orders WHERE id = $1', [req.params.id]);
    if (!po) return res.status(404).json({ error: 'Purchase order not found.' });
    const pr = await db.get('SELECT requester_user_id FROM erp_purchase_requisitions WHERE id = $1', [po.pr_id]);
    if (pr && Number(pr.requester_user_id) === Number(req.erpUser.id) && !req.erpUser.is_super_admin) {
      return res.status(403).json({ error: 'Separation of duties violation: procurement requester cannot independently confirm delivery receipt.' });
    }
    const b = req.body || {};
    const status = ['accepted', 'partial', 'rejected'].includes(b.status) ? b.status : 'accepted';
    if (status === 'rejected' && !String(b.rejection_reason || '').trim()) {
      return res.status(400).json({ error: 'Rejection reason is mandatory when rejecting delivered goods/services.' });
    }
    const grn = await db.withTransaction(async (client) => {
      const grnNum = await nextDocumentNumber('GRN', { client });
      const row = (await client.query(
        `INSERT INTO erp_grns (grn_number, po_id, supplier_id, receipt_type, received_date, items, condition_notes, status, rejection_reason, received_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          grnNum, po.id, po.supplier_id, b.receipt_type === 'service' ? 'service' : 'goods',
          b.received_date || new Date().toISOString().slice(0, 10), JSON.stringify(b.items || po.items || []),
          b.condition_notes || '', status, b.rejection_reason || '', req.erpUser.id,
        ],
      )).rows[0];
      if (status !== 'rejected') {
        const nextPoStatus = status === 'partial' ? 'partially_delivered' : 'delivered';
        await client.query('UPDATE erp_purchase_orders SET status = $1, updated_at = NOW() WHERE id = $2', [nextPoStatus, po.id]);
        await client.query('UPDATE erp_purchase_requisitions SET status = $1, updated_at = NOW() WHERE id = $2', [nextPoStatus, po.pr_id]);
      }
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm4_procurement', recordType: 'grn', recordId: String(row.id), recordNumber: row.grn_number, action: `grn_${status}` });
      return row;
    });
    res.status(201).json(grn);
  } catch (e) { next(e); }
});

module.exports = router;
