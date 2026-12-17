const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission, getPermissionScope } = require('../../middleware/erpAuth');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

function csvEscape(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes('"') || s.includes(',') || s.includes('\n')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

async function generateReportPayload({ reportType, filters, user, perms }) {
  const scope = getPermissionScope(perms, 'm9_reports_dashboards');
  const dateFrom = filters.dateFrom || null;
  const dateTo = filters.dateTo || null;
  const status = filters.status || null;

  if (reportType === 'm12_income_expenses') {
    if (!hasPermission(perms,'m12_income_expenses','view')) throw Object.assign(new Error('Income & Expenses permission is required.'),{status:403});
    const ieScope=getPermissionScope(perms,'m12_income_expenses');
    const dateClause=(alias,params)=>{const parts=[];if(dateFrom){params.push(dateFrom);parts.push(`${alias} >= $${params.length}::date`);}if(dateTo){params.push(dateTo);parts.push(`${alias} <= $${params.length}::date`);}return parts.length?` AND ${parts.join(' AND ')}`:'';};
    const incomeParams=[];let incomeScope='';if(ieScope==='project'){incomeParams.push(user.id);incomeScope=' AND ie.project_id IN (SELECT id FROM erp_projects WHERE project_lead_user_id=$1)';}else if(ieScope==='department'){incomeParams.push(user.department_id||0);incomeScope=' AND ie.department_id=$1';}else if(ieScope==='own'){incomeParams.push(user.id);incomeScope=' AND ie.created_by=$1';}
    const manualDate=dateClause('ie.received_date',incomeParams);
    const manual=await db.all(`SELECT 'Income' AS section,source AS category,currency,SUM(COALESCE(converted_amount,amount))::numeric AS total FROM erp_income_entries ie WHERE status='received'${incomeScope}${manualDate} GROUP BY source,currency`,incomeParams);
    const grantParams=[];let grantScope='';if(ieScope==='project'){grantParams.push(user.id);grantScope=' AND EXISTS(SELECT 1 FROM erp_projects p WHERE p.grant_id=g.id AND p.project_lead_user_id=$1)';}else if(ieScope==='department'){grantParams.push(user.department_id||0);grantScope=' AND g.department_id=$1';}else if(ieScope==='own'){grantScope=' AND FALSE';}
    const grantDate=dateClause('t.actual_receipt_date',grantParams);
    const grantIncome=await db.all(`SELECT 'Income' AS section,'Grant receipt' AS category,t.currency,SUM(t.actual_amount)::numeric AS total FROM erp_grant_tranches t JOIN erp_grants g ON g.id=t.grant_id WHERE t.actual_amount>0 AND t.actual_receipt_date IS NOT NULL${grantScope}${grantDate} GROUP BY t.currency`,grantParams);
    const expenseParams=[];let expenseScope='';if(ieScope==='project'){expenseParams.push(user.id);expenseScope=' AND p.project_id IN (SELECT id FROM erp_projects WHERE project_lead_user_id=$1)';}else if(ieScope==='department'){expenseParams.push(user.department_id||0);expenseScope=' AND p.department_id=$1';}else if(ieScope==='own'){expenseParams.push(user.id);expenseScope=' AND p.requester_user_id=$1';}
    const expenseDate=dateClause('p.paid_at',expenseParams);
    const paymentExpenses=await db.all(`SELECT 'Expense' AS section,p.payment_type AS category,p.currency,SUM(p.amount)::numeric AS total FROM erp_payments p WHERE p.status IN ('paid','reconciled') AND p.payment_type<>'payroll_batch'${expenseScope}${expenseDate} GROUP BY p.payment_type,p.currency`,expenseParams);
    const extraParams=[];let extraScope='';if(ieScope==='department'){extraParams.push(user.department_id||0);extraScope=' AND d.department_id=$1';}else if(ieScope==='own'){extraParams.push(user.id);extraScope=' AND pc.recorded_by=$1';}else if(ieScope==='project'){extraParams.push(user.id);extraScope=' AND pc.project_id IN (SELECT id FROM erp_projects WHERE project_lead_user_id=$1)';}
    const pettyDate=dateClause('pc.txn_date',extraParams);
    const petty=await db.all(`SELECT 'Expense' AS section,'petty_cash' AS category,pc.currency,SUM(pc.amount)::numeric AS total FROM erp_petty_cash_txns pc LEFT JOIN erp_projects d ON d.id=pc.project_id WHERE pc.txn_type='expense'${extraScope}${pettyDate} GROUP BY pc.currency`,extraParams);
    const payrollParams=[];let payrollScope='';if(ieScope==='department'){payrollParams.push(user.department_id||0);payrollScope=' AND u.department_id=$1';}else if(ieScope==='own'){payrollParams.push(user.id);payrollScope=' AND r.prepared_by=$1';}else if(ieScope==='project'){payrollScope=' AND FALSE';}
    const payrollDate=dateClause('COALESCE(r.paid_at::date,r.period_end)',payrollParams);
    const payrollExpenses=await db.all(`SELECT 'Expense' AS section,'payroll' AS category,r.currency,SUM(r.total_net)::numeric AS total FROM erp_payroll_runs r JOIN erp_users u ON u.id=r.prepared_by WHERE r.status IN ('paid','closed')${payrollScope}${payrollDate} GROUP BY r.currency`,payrollParams);
    const rows=[...manual,...grantIncome,...paymentExpenses,...petty,...payrollExpenses];
    return {reportType,title:'Income & Expenses Cash Basis Summary',columns:['section','category','currency','total'],rows};
  }

  if (reportType === 'future_payroll_summary') {
    if (!hasPermission(perms,'future_payroll','view')) throw Object.assign(new Error('Payroll view permission is required.'),{status:403});
    if (getPermissionScope(perms,'future_payroll')==='own') throw Object.assign(new Error('Payroll summary is unavailable for own-payslip access.'),{status:403});
    const params=[];const clauses=[];if(dateFrom){params.push(dateFrom);clauses.push(`r.period_start >= $${params.length}::date`);}if(dateTo){params.push(dateTo);clauses.push(`r.period_end <= $${params.length}::date`);}if(status){params.push(status);clauses.push(`r.status=$${params.length}`);}const payrollScope=getPermissionScope(perms,'future_payroll');if(payrollScope==='department'){params.push(user.department_id||0);clauses.push(`i.department_id=$${params.length}`);}const where=clauses.length?`WHERE ${clauses.join(' AND ')}`:'';
    const rows=await db.all(`SELECT r.run_number,r.period_start,r.period_end,r.status,SUM(i.gross_pay)::numeric AS total_gross,SUM(i.total_deductions)::numeric AS total_deductions,SUM(i.employer_cost)::numeric AS total_employer_cost,SUM(i.net_pay)::numeric AS total_net,COUNT(i.id)::int AS employee_count FROM erp_payroll_runs r JOIN erp_payroll_items i ON i.run_id=r.id ${where} GROUP BY r.id ORDER BY r.period_start DESC`,params);
    return {reportType,title:'Payroll Run Summary',columns:['run_number','period_start','period_end','status','employee_count','total_gross','total_deductions','total_employer_cost','total_net'],rows};
  }

  if (reportType === 'cms_inventory') {
    if (!hasPermission(perms, 'cms', 'view')) {
      const err = new Error('Forbidden: CMS report requires CMS view permission.');
      err.status = 403;
      throw err;
    }
    const tables = [
      ['heroes', 'Homepage Heroes'],
      ['news', 'News & Insights'],
      ['partners', 'Partners'],
      ['jobs', 'Job Adverts'],
      ['resources', 'Resources'],
    ];
    const rows = [];
    for (const [tbl, label] of tables) {
      const r = await db.get(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE published = 1)::int AS published, COUNT(*) FILTER (WHERE published = 0)::int AS draft FROM ${tbl}`);
      rows.push({ section: label, total: r.total, published: r.published, draft: r.draft });
    }
    const team = await db.get('SELECT COUNT(*)::int AS total FROM team_members');
    rows.push({ section: 'Leadership & Team', total: team.total, published: team.total, draft: 0 });
    return {
      reportType,
      title: 'CMS Content Publication Inventory',
      columns: ['section', 'total', 'published', 'draft'],
      rows,
    };
  }

  if (reportType === 'user_access') {
    if (!hasPermission(perms, 'sys_users', 'view') && !(scope === 'all' && hasPermission(perms, 'm10_audit_log', 'view'))) {
      const err = new Error('Forbidden: User Access report requires User Management or organization-wide Auditor access.');
      err.status = 403;
      throw err;
    }
    const rows = await db.all(
      `SELECT u.id, u.staff_number, u.full_name, u.email, d.name AS department, u.status,
              u.is_super_admin, u.require_2fa, u.totp_enabled, u.last_login_at,
              (SELECT COUNT(*)::int FROM erp_user_permissions p WHERE p.user_id = u.id) AS module_count
       FROM erp_users u
       LEFT JOIN erp_departments d ON d.id = u.department_id
       ORDER BY u.full_name ASC`,
    );
    return {
      reportType,
      title: 'User Access & 2FA Compliance Report',
      columns: ['id', 'staff_number', 'full_name', 'email', 'department', 'status', 'is_super_admin', 'require_2fa', 'totp_enabled', 'module_count', 'last_login_at'],
      rows: status ? rows.filter((r) => r.status === status) : rows,
    };
  }

  if (reportType === 'audit_summary') {
    if (!hasPermission(perms, 'm10_audit_log', 'view')) {
      const err = new Error('Forbidden: Audit Summary report requires Audit Log permission.');
      err.status = 403;
      throw err;
    }
    const auditScope = getPermissionScope(perms, 'm10_audit_log');
    const clauses = [];
    const params = [];
    if (auditScope !== 'all') {
      params.push(user.id);
      clauses.push(`actor_user_id = $${params.length}`);
    }
    if (dateFrom) {
      params.push(dateFrom);
      clauses.push(`created_at >= $${params.length}::date`);
    }
    if (dateTo) {
      params.push(dateTo);
      clauses.push(`created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(
      `SELECT module_code, action, COUNT(*)::int AS event_count, MAX(created_at) AS last_event_at
       FROM erp_audit_logs ${where}
       GROUP BY module_code, action ORDER BY event_count DESC`,
      params,
    );
    return {
      reportType,
      title: 'Audit Activity Summary by Module & Action',
      columns: ['module_code', 'action', 'event_count', 'last_event_at'],
      rows,
    };
  }

  // Operational & Financial Reports (M1-M8) backed by real authoritative tables
  if (reportType === 'm1_budget_vs_actual') {
    if (!hasPermission(perms, 'm1_grants_projects_budgets', 'view') && scope !== 'all') {
      throw Object.assign(new Error('Forbidden: requires Grants & Budgets view permission.'), { status: 403 });
    }
    const rows = await db.all(
      `SELECT g.grant_code, p.project_code, p.name AS project_name, bl.budget_code, bl.cost_category, bl.currency,
              bl.approved_amount,
              COALESCE((SELECT SUM(fp.amount) FROM erp_financial_postings fp WHERE fp.budget_line_id = bl.id AND fp.entry_kind = 'actual'), 0)::numeric AS actual_expenditure,
              GREATEST(0, COALESCE((SELECT SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment') - COALESCE(SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment_release'), 0) FROM erp_financial_postings fp WHERE fp.budget_line_id = bl.id), 0))::numeric AS active_commitments
       FROM erp_budget_lines bl
       JOIN erp_projects p ON p.id = bl.project_id
       JOIN erp_grants g ON g.id = bl.grant_id
       ORDER BY g.grant_code, p.project_code, bl.budget_code`,
    );
    const enriched = rows.map((r) => ({
      ...r,
      available_balance: Number(r.approved_amount) - Number(r.actual_expenditure) - Number(r.active_commitments),
    }));
    return {
      reportType,
      title: 'Budget vs Actual & Commitments Register (M1)',
      columns: ['grant_code', 'project_code', 'project_name', 'budget_code', 'cost_category', 'currency', 'approved_amount', 'actual_expenditure', 'active_commitments', 'available_balance'],
      rows: enriched,
    };
  }

  if (reportType === 'm2_m3_travel_btor') {
    const rows = await db.all(
      `SELECT tr.tr_number, u.full_name AS traveler, tr.destination, tr.departure_date, tr.return_date,
              tr.estimated_total, tr.currency, tr.status AS travel_status, b.btor_number, b.total_actual_expense,
              b.settlement_type, b.settlement_amount, b.status AS btor_status
       FROM erp_travel_requisitions tr
       JOIN erp_users u ON u.id = tr.requester_user_id
       LEFT JOIN erp_btor_reports b ON b.travel_requisition_id = tr.id
       ${scope === 'own' ? 'WHERE tr.requester_user_id = $1 OR tr.traveler_user_id = $1' : ''}
       ORDER BY tr.created_at DESC LIMIT 200`,
      scope === 'own' ? [user.id] : [],
    );
    return {
      reportType,
      title: 'Travel & BTOR Compliance Register (M2/M3)',
      columns: ['tr_number', 'traveler', 'destination', 'departure_date', 'return_date', 'estimated_total', 'currency', 'travel_status', 'btor_number', 'total_actual_expense', 'settlement_type', 'settlement_amount', 'btor_status'],
      rows,
    };
  }

  if (reportType === 'm4_procurement_cycle') {
    const rows = await db.all(
      `SELECT pr.pr_number, pr.procurement_method, pr.total_amount, pr.currency, pr.status AS pr_status,
              po.po_number, s.legal_name AS supplier, po.total_amount AS po_amount, po.status AS po_status
       FROM erp_purchase_requisitions pr
       LEFT JOIN erp_purchase_orders po ON po.pr_id = pr.id
       LEFT JOIN erp_suppliers s ON s.id = po.supplier_id
       ORDER BY pr.created_at DESC LIMIT 200`,
    );
    return {
      reportType,
      title: 'Procurement Cycle & Purchase Orders Register (M4)',
      columns: ['pr_number', 'procurement_method', 'total_amount', 'currency', 'pr_status', 'po_number', 'supplier', 'po_amount', 'po_status'],
      rows,
    };
  }

  if (reportType === 'm6_ap_ageing') {
    const rows = await db.all(
      `SELECT inv.inv_number, s.legal_name AS supplier, inv.supplier_invoice_number, inv.invoice_date, inv.due_date,
              inv.currency, inv.gross_amount, inv.wht_amount, inv.net_payable, inv.amount_paid,
              GREATEST(0, inv.net_payable - inv.amount_paid)::numeric AS outstanding_balance,
              GREATEST(0, CURRENT_DATE - inv.due_date)::int AS days_overdue, inv.three_way_match_status, inv.status
       FROM erp_invoices inv
       JOIN erp_suppliers s ON s.id = inv.supplier_id
       ORDER BY inv.due_date ASC LIMIT 250`,
    );
    return {
      reportType,
      title: 'Accounts Payable & Invoice Ageing Register (M6)',
      columns: ['inv_number', 'supplier', 'supplier_invoice_number', 'invoice_date', 'due_date', 'currency', 'gross_amount', 'wht_amount', 'net_payable', 'amount_paid', 'outstanding_balance', 'days_overdue', 'three_way_match_status', 'status'],
      rows,
    };
  }

  if (reportType === 'm7_advances_payments') {
    const rows = await db.all(
      `SELECT pay.pay_number, pay.payment_type, pay.payee_name, pay.source_number, pay.amount, pay.currency,
              pay.payment_method, pay.external_reference, pay.status, pay.paid_at
       FROM erp_payments pay
       ORDER BY pay.created_at DESC LIMIT 250`,
    );
    return {
      reportType,
      title: 'Payments & Disbursement Register (M7)',
      columns: ['pay_number', 'payment_type', 'payee_name', 'source_number', 'amount', 'currency', 'payment_method', 'external_reference', 'status', 'paid_at'],
      rows,
    };
  }

  if (reportType === 'm8_bank_reconciliation') {
    const rows = await db.all(
      `SELECT b.batch_number, fa.account_name, b.period_label, b.opening_balance, b.closing_balance, b.status,
              (SELECT COUNT(*)::int FROM erp_bank_statement_lines l WHERE l.batch_id = b.id) AS total_lines,
              (SELECT COUNT(*)::int FROM erp_bank_statement_lines l WHERE l.batch_id = b.id AND l.match_status IN ('unmatched','exception')) AS unmatched_lines
       FROM erp_bank_statement_batches b
       JOIN erp_financial_accounts fa ON fa.id = b.financial_account_id
       ORDER BY b.created_at DESC`,
    );
    return {
      reportType,
      title: 'Bank & M-Pesa Reconciliation Summary (M8)',
      columns: ['batch_number', 'account_name', 'period_label', 'opening_balance', 'closing_balance', 'status', 'total_lines', 'unmatched_lines'],
      rows,
    };
  }

  // Default: approvals_summary (strictly scope-filtered)
  const effectiveScope = hasPermission(perms, 'erp_approvals', 'view') ? scope : 'own';
  const clauses = [];
  const params = [];
  if (effectiveScope === 'own') {
    params.push(user.id);
    clauses.push(`(ar.requester_user_id = $${params.length} OR ar.current_approver_user_id = $${params.length})`);
  } else if (effectiveScope === 'department' && user.department_id) {
    params.push(user.department_id, user.id);
    clauses.push(`(ar.department_id = $${params.length - 1} OR ar.requester_user_id = $${params.length} OR ar.current_approver_user_id = $${params.length})`);
  }
  if (status) {
    params.push(status);
    clauses.push(`ar.status = $${params.length}`);
  }
  if (dateFrom) {
    params.push(dateFrom);
    clauses.push(`ar.submitted_at >= $${params.length}::date`);
  }
  if (dateTo) {
    params.push(dateTo);
    clauses.push(`ar.submitted_at < ($${params.length}::date + INTERVAL '1 day')`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT ar.id, ar.document_number, ar.document_type, ar.title AS document_title,
            req_u.full_name AS requester, d.name AS department,
            ar.amount, ar.currency, ar.status, ar.submitted_at, ar.decided_at
     FROM erp_approval_requests ar
     JOIN erp_users req_u ON req_u.id = ar.requester_user_id
     LEFT JOIN erp_departments d ON d.id = ar.department_id
     ${where}
     ORDER BY ar.submitted_at DESC LIMIT 250`,
    params,
  );
  return {
    reportType: 'approvals_summary',
    title: 'Approval Requests & Turnaround Register',
    columns: ['id', 'document_number', 'document_type', 'document_title', 'requester', 'department', 'amount', 'currency', 'status', 'submitted_at', 'decided_at'],
    rows,
  };
}

router.get('/', requireModulePermission('m9_reports_dashboards', 'view'), async (req, res, next) => {
  try {
    const reportType = String(req.query.type || 'approvals_summary');
    const payload = await generateReportPayload({
      reportType,
      filters: {
        dateFrom: req.query.dateFrom || '',
        dateTo: req.query.dateTo || '',
        status: req.query.status || '',
      },
      user: req.erpUser,
      perms: req.permissions,
    });
    const availableReports = [
      { code: 'approvals_summary', label: 'Approval Requests & Turnaround' },
      ...(hasPermission(req.permissions, 'm1_grants_projects_budgets', 'view') ? [{ code: 'm1_budget_vs_actual', label: 'Budget vs Actual & Commitments (M1)' }] : []),
      ...(hasPermission(req.permissions, 'm2_travel_requisitions', 'view') || hasPermission(req.permissions, 'm3_btor', 'view')
        ? [{ code: 'm2_m3_travel_btor', label: 'Travel & BTOR Compliance Register (M2/M3)' }]
        : []),
      ...(hasPermission(req.permissions, 'm4_procurement', 'view') ? [{ code: 'm4_procurement_cycle', label: 'Procurement Cycle & POs (M4)' }] : []),
      ...(hasPermission(req.permissions, 'm6_invoices', 'view') ? [{ code: 'm6_ap_ageing', label: 'Accounts Payable Ageing (M6)' }] : []),
      ...(hasPermission(req.permissions, 'm7_payments', 'view') ? [{ code: 'm7_advances_payments', label: 'Payments & Disbursements (M7)' }] : []),
      ...(hasPermission(req.permissions, 'm8_bank_reconciliation', 'view') ? [{ code: 'm8_bank_reconciliation', label: 'Bank & M-Pesa Reconciliation (M8)' }] : []),
      ...(hasPermission(req.permissions,'m12_income_expenses','view') ? [{code:'m12_income_expenses',label:'Income & Expenses Cash Basis Summary'}] : []),
      ...(hasPermission(req.permissions,'future_payroll','view') && getPermissionScope(req.permissions,'future_payroll')!=='own' ? [{code:'future_payroll_summary',label:'Payroll Run Summary'}] : []),
      ...(hasPermission(req.permissions, 'cms', 'view') ? [{ code: 'cms_inventory', label: 'CMS Content Publication Inventory' }] : []),
      ...(hasPermission(req.permissions, 'sys_users', 'view') || (getPermissionScope(req.permissions, 'm9_reports_dashboards') === 'all' && hasPermission(req.permissions, 'm10_audit_log', 'view'))
        ? [{ code: 'user_access', label: 'User Access & 2FA Compliance' }]
        : []),
      ...(hasPermission(req.permissions, 'm10_audit_log', 'view') ? [{ code: 'audit_summary', label: 'Audit Activity Summary' }] : []),
    ];
    res.json({
      ...payload,
      availableReports,
      pendingFinancialReports: [],
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.get('/export', requireModulePermission('m9_reports_dashboards', 'export'), async (req, res, next) => {
  try {
    const reportType = String(req.query.type || 'approvals_summary');
    if (reportType==='m12_income_expenses' && !hasPermission(req.permissions,'m12_income_expenses','export')) return res.status(403).json({error:'Income & Expenses export permission is required.'});
    if (reportType==='future_payroll_summary' && !hasPermission(req.permissions,'future_payroll','export')) return res.status(403).json({error:'Payroll export permission is required.'});
    const payload = await generateReportPayload({
      reportType,
      filters: {
        dateFrom: req.query.dateFrom || '',
        dateTo: req.query.dateTo || '',
        status: req.query.status || '',
      },
      user: req.erpUser,
      perms: req.permissions,
    });

    await logAudit(db, {
      actor: req.erpUser, req, moduleCode: 'm9_reports_dashboards',
      recordType: 'erp_report_export', recordNumber: reportType,
      action: 'export', newValues: { rowCount: payload.rows.length, filters: req.query },
    });

    const lines = [
      payload.columns.join(','),
      ...payload.rows.map((row) => payload.columns.map((col) => csvEscape(row[col])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cgp-${payload.reportType}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(lines.join('\n'));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

module.exports = router;
