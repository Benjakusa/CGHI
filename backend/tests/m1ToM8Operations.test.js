const test = require('node:test');
const assert = require('node:assert/strict');
const { resetAndSeedTestDb, startTestServer, completeTotpEnrollmentAndLogin } = require('./testHelper');

async function api(baseUrl, path, { method = 'GET', token = null, body = null } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, ok: res.ok, body: json };
}

test('End-to-End M1-M8 ERP Lifecycles: Grants/Budgets -> Travel/BTOR -> Procurement/Suppliers -> Invoices/3-Way Match -> Payments/SoD -> Bank Recon', async (t) => {
  await resetAndSeedTestDb();
  const srv = await startTestServer();
  t.after(srv.close);

  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');
  const roles = (await api(srv.baseUrl, '/api/erp/roles', { token: superToken })).body;
  const roleByCode = new Map(roles.map((r) => [r.code, r]));
  const depts = (await api(srv.baseUrl, '/api/erp/departments', { token: superToken })).body;
  const finDept = depts.find((d) => d.code === 'FIN')?.id;

  // Create Finance Manager, Finance Officer, Procurement Officer, and Staff Member
  const mkUser = async (name, email, roleCode) => {
    const r = await api(srv.baseUrl, '/api/erp/users', {
      method: 'POST',
      token: superToken,
      body: { full_name: name, email, password: 'ErpRole#2026!', department_id: finDept, role_template_id: roleByCode.get(roleCode).id },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };

  const finMgr = await mkUser('Finance Approver', 'fin.mgr@cghpi.org', 'finance_manager');
  const finOff = await mkUser('Finance Payer', 'fin.off@cghpi.org', 'finance_officer');
  const procOff = await mkUser('Procurement Officer', 'proc.off@cghpi.org', 'procurement_officer');
  const staff = await mkUser('Field Officer', 'field.staff@cghpi.org', 'staff_member');

  const finMgrTok = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'fin.mgr@cghpi.org', 'ErpRole#2026!');
  const finOffTok = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'fin.off@cghpi.org', 'ErpRole#2026!');
  const procOffTok = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'proc.off@cghpi.org', 'ErpRole#2026!');
  const staffTok = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'field.staff@cghpi.org', 'ErpRole#2026!');

  // Configure confirmed approval workflows for TR, BTOR, PR, Invoice, Payment assigned to Finance Manager
  for (const [code, docType] of [
    ['wf_tr', 'travel_requisition'],
    ['wf_btor', 'btor'],
    ['wf_pr', 'purchase_requisition'],
    ['wf_inv', 'invoice'],
    ['wf_pay', 'payment_request'],
  ]) {
    const wf = await api(srv.baseUrl, '/api/erp/approvals/workflows', {
      method: 'POST',
      token: superToken,
      body: {
        code,
        name: `Confirmed ${docType}`,
        document_type: docType,
        is_confirmed: true,
        is_active: true,
        steps: [{ step_order: 1, step_name: 'Finance Sign-off', approver_type: 'named_user', approver_user_id: finMgr.id }],
      },
    });
    assert.equal(wf.status, 201);
  }

  // M1: Donor -> Grant -> Tranche -> Project -> Budget Line
  const donor = await api(srv.baseUrl, '/api/erp/grants/donors', {
    method: 'POST',
    token: finMgrTok,
    body: { name: 'Africa CDC', code: 'ACDC', default_currency: 'KES' },
  });
  assert.equal(donor.status, 201);

  const grant = await api(srv.baseUrl, '/api/erp/grants/grants', {
    method: 'POST',
    token: finMgrTok,
    body: { donor_id: donor.body.id, grant_code: 'ACDC-2026', title: 'Outbreak Surveillance', award_amount: 1000000, currency: 'KES', start_date: '2026-01-01', end_date: '2027-12-31' },
  });
  assert.equal(grant.status, 201);

  const tranche = await api(srv.baseUrl, `/api/erp/grants/grants/${grant.body.id}/tranches`, {
    method: 'POST',
    token: finMgrTok,
    body: { expected_amount: 500000, actual_amount: 500000, expected_date: '2026-02-01', reference_number: 'CDC-TR1' },
  });
  assert.equal(tranche.status, 201);

  const proj = await api(srv.baseUrl, '/api/erp/grants/projects', {
    method: 'POST',
    token: finMgrTok,
    body: { grant_id: grant.body.id, project_code: 'PRJ-EPI', name: 'Regional Surveillance Ops', start_date: '2026-01-01', end_date: '2027-12-31' },
  });
  assert.equal(proj.status, 201);

  const travelBl = await api(srv.baseUrl, '/api/erp/grants/budget-lines', {
    method: 'POST',
    token: finMgrTok,
    body: { project_id: proj.body.id, budget_code: 'BL-TRAVEL', cost_category: 'travel', description: 'Field Travel', approved_amount: 100000, currency: 'KES' },
  });
  assert.equal(travelBl.status, 201);

  const procBl = await api(srv.baseUrl, '/api/erp/grants/budget-lines', {
    method: 'POST',
    token: finMgrTok,
    body: { project_id: proj.body.id, budget_code: 'BL-PROC', cost_category: 'procurement', description: 'Lab Kits', approved_amount: 200000, currency: 'KES' },
  });
  assert.equal(procBl.status, 201);

  // M2 & M3: Staff creates TR (30,000 + 20,000 advance) -> FinMgr approves -> Commitment posted -> FinOff pays advance -> Complete Trip -> BTOR (25,000 actual) -> Approve BTOR -> Commitment released & 25,000 actual posted (no double counting!)
  const tr = await api(srv.baseUrl, '/api/erp/travel/requisitions', {
    method: 'POST',
    token: staffTok,
    body: {
      project_id: proj.body.id,
      budget_line_id: travelBl.body.id,
      purpose: 'Mombasa border screening',
      destination: 'Mombasa',
      departure_date: '2026-07-10',
      return_date: '2026-07-13',
      estimated_total: 30000,
      advance_requested: true,
      advance_amount: 20000,
    },
  });
  assert.equal(tr.status, 201);

  const trSub = await api(srv.baseUrl, `/api/erp/travel/requisitions/${tr.body.id}/submit`, { method: 'POST', token: staffTok });
  assert.equal(trSub.status, 200);

  // Approve by Finance Manager
  const trDec = await api(srv.baseUrl, `/api/erp/approvals/requests/${trSub.body.approvalRequest.id}/decision`, {
    method: 'POST',
    token: finMgrTok,
    body: { decision: 'approve', comment: 'Approved field travel' },
  });
  assert.equal(trDec.status, 200);

  // Check budget position: 30,000 committed, 0 actual, 70,000 available
  let blCheck = (await api(srv.baseUrl, `/api/erp/grants/budget-check?budget_line_id=${travelBl.body.id}`, { token: finMgrTok })).body;
  assert.equal(blCheck.activeCommitments, 30000);
  assert.equal(blCheck.actualExpenditure, 0);
  assert.equal(blCheck.availableBudget, 70000);

  // Finance Officer executes the auto-queued travel advance payment
  const payList = (await api(srv.baseUrl, '/api/erp/payments', { token: finOffTok })).body;
  const advPay = payList.payments.find((p) => p.payment_type === 'travel_advance');
  assert.ok(advPay, 'Travel advance voucher queued upon TR approval');
  const kcbAcc = payList.accounts.find((a) => a.account_code === 'KCB-OPS-KES');

  const execAdv = await api(srv.baseUrl, `/api/erp/payments/${advPay.id}/execute`, {
    method: 'POST',
    token: finOffTok,
    body: { financial_account_id: kcbAcc.id, external_reference: 'MPESA-ADV-101' },
  });
  assert.equal(execAdv.status, 200);

  // Complete trip -> creates BTOR
  const compTrip = await api(srv.baseUrl, `/api/erp/travel/requisitions/${tr.body.id}/complete-trip`, { method: 'POST', token: staffTok });
  assert.equal(compTrip.status, 200);
  const btorId = compTrip.body.btor.id;

  const updBtor = await api(srv.baseUrl, `/api/erp/travel/btor/${btorId}`, {
    method: 'PUT',
    token: staffTok,
    body: {
      objectives_met: 'Inspected 3 border screening posts',
      activities_undertaken: 'Trained 14 surveillance officers',
      recalculated_per_diem: 25000,
      actual_expenses: [{ category: 'per_diem', actual_amount: 25000, description: '4 days per diem + transport' }],
    },
  });
  assert.equal(updBtor.status, 200);
  assert.equal(updBtor.body.settlement_type, 'reimbursement_due');
  assert.equal(Number(updBtor.body.settlement_amount), 5000);

  const subBtor = await api(srv.baseUrl, `/api/erp/travel/btor/${btorId}/submit`, { method: 'POST', token: staffTok });
  assert.equal(subBtor.status, 200);
  const appBtor = await api(srv.baseUrl, `/api/erp/approvals/requests/${subBtor.body.approvalRequest.id}/decision`, {
    method: 'POST',
    token: finMgrTok,
    body: { decision: 'approve', comment: 'Receipts verified' },
  });
  assert.equal(appBtor.status, 200);

  // Verify no double counting: 30,000 commitment released, 25,000 actual posted -> 75,000 available!
  blCheck = (await api(srv.baseUrl, `/api/erp/grants/budget-check?budget_line_id=${travelBl.body.id}`, { token: finMgrTok })).body;
  assert.equal(blCheck.activeCommitments, 0);
  assert.equal(blCheck.actualExpenditure, 25000);
  assert.equal(blCheck.availableBudget, 75000);

  // M5 -> M4 -> M6 -> M7 -> M8 Full Procurement-to-Reconciliation Cycle
  const sup = await api(srv.baseUrl, '/api/erp/suppliers', {
    method: 'POST',
    token: procOffTok,
    body: { legal_name: 'Nairobi Medical Supplies Ltd', tax_pin: 'P051234567X', bank_name: 'KCB', bank_account_number: '110998877' },
  });
  assert.equal(sup.status, 201);

  // SoD: Creator (procOff) cannot self-approve supplier; FinMgr (with M1/approval or let superAdmin grant proc approve) — let's use superToken with m5 approve? Wait: let's test SoD block for procOff!
  const selfSupApp = await api(srv.baseUrl, `/api/erp/suppliers/${sup.body.id}/status`, {
    method: 'POST',
    token: procOffTok,
    body: { status: 'approved' },
  });
  assert.equal(selfSupApp.status, 403);

  const supApp = await api(srv.baseUrl, `/api/erp/suppliers/${sup.body.id}/status`, {
    method: 'POST',
    token: superToken,
    body: { status: 'approved' },
  });
  assert.equal(supApp.status, 200);

  // PR under BL-PROC for 40,000 (direct purchase <= 50,000)
  const pr = await api(srv.baseUrl, '/api/erp/procurement/requisitions', {
    method: 'POST',
    token: procOffTok,
    body: {
      project_id: proj.body.id,
      budget_line_id: procBl.body.id,
      justification: 'Rapid diagnostic test kits',
      items: [{ description: 'RDT Boxes', quantity: 20, unit: 'Box', unit_price: 2000 }],
    },
  });
  assert.equal(pr.status, 201);
  assert.equal(pr.body.procurement_method, 'direct_purchase');

  const prSub = await api(srv.baseUrl, `/api/erp/procurement/requisitions/${pr.body.id}/submit`, { method: 'POST', token: procOffTok });
  assert.equal(prSub.status, 200);
  const prApp = await api(srv.baseUrl, `/api/erp/approvals/requests/${prSub.body.approvalRequest.id}/decision`, {
    method: 'POST',
    token: finMgrTok,
    body: { decision: 'approve', comment: 'Approved lab supplies' },
  });
  assert.equal(prApp.status, 200);

  const po = await api(srv.baseUrl, `/api/erp/procurement/requisitions/${pr.body.id}/issue-po`, {
    method: 'POST',
    token: procOffTok,
    body: { supplier_id: sup.body.id },
  });
  assert.equal(po.status, 201);

  // GRN Separation of Duties: PR requester (procOff) cannot receive their own PR's delivery
  const selfGrn = await api(srv.baseUrl, `/api/erp/procurement/purchase-orders/${po.body.id}/grn`, {
    method: 'POST',
    token: procOffTok,
    body: { status: 'accepted' },
  });
  assert.equal(selfGrn.status, 403);

  const grn = await api(srv.baseUrl, `/api/erp/procurement/purchase-orders/${po.body.id}/grn`, {
    method: 'POST',
    token: superToken,
    body: { status: 'accepted', condition_notes: '20 boxes received sealed' },
  });
  assert.equal(grn.status, 201);

  // M6: Capture matching invoice + duplicate block test
  const inv = await api(srv.baseUrl, '/api/erp/invoices', {
    method: 'POST',
    token: finOffTok,
    body: {
      po_id: po.body.id,
      supplier_id: sup.body.id,
      supplier_invoice_number: 'NMS-8801',
      due_date: '2026-08-15',
      subtotal_amount: 40000,
    },
  });
  assert.equal(inv.status, 201);
  assert.equal(inv.body.three_way_match_status, 'matched');

  const dupInv = await api(srv.baseUrl, '/api/erp/invoices', {
    method: 'POST',
    token: finOffTok,
    body: { po_id: po.body.id, supplier_id: sup.body.id, supplier_invoice_number: 'NMS-8801', due_date: '2026-08-15', subtotal_amount: 40000 },
  });
  assert.equal(dupInv.status, 409, 'Duplicate supplier invoice number must be rejected');

  const subInv = await api(srv.baseUrl, `/api/erp/invoices/${inv.body.id}/submit`, { method: 'POST', token: finOffTok });
  assert.equal(subInv.status, 200);
  const appInv = await api(srv.baseUrl, `/api/erp/approvals/requests/${subInv.body.approvalRequest.id}/decision`, {
    method: 'POST',
    token: finMgrTok,
    body: { decision: 'approve', comment: '3-way match verified' },
  });
  assert.equal(appInv.status, 200);

  // Budget check on BL-PROC: PR commitment (40k) released, Invoice actual (40k) posted -> 160,000 available
  const procBlCheck = (await api(srv.baseUrl, `/api/erp/grants/budget-check?budget_line_id=${procBl.body.id}`, { token: finMgrTok })).body;
  assert.equal(procBlCheck.activeCommitments, 0);
  assert.equal(procBlCheck.actualExpenditure, 40000);
  assert.equal(procBlCheck.availableBudget, 160000);

  // M7: Create Payment against Invoice (by superToken/creator), approve by finMgr, execute by finOff (different payer!)
  const pay = await api(srv.baseUrl, '/api/erp/payments', {
    method: 'POST',
    token: superToken,
    body: { payment_type: 'supplier_payment', invoice_id: inv.body.id, payment_method: 'bank_transfer', justification: 'Settle NMS-8801' },
  });
  assert.equal(pay.status, 201);

  const subPay = await api(srv.baseUrl, `/api/erp/payments/${pay.body.id}/submit`, { method: 'POST', token: superToken });
  assert.equal(subPay.status, 200);
  const appPay = await api(srv.baseUrl, `/api/erp/approvals/requests/${subPay.body.approvalRequest.id}/decision`, {
    method: 'POST',
    token: finMgrTok,
    body: { decision: 'approve', comment: 'Release payment' },
  });
  assert.equal(appPay.status, 200);

  // SoD: Approver (finMgr) cannot execute their own approved payment
  const sodPayExec = await api(srv.baseUrl, `/api/erp/payments/${pay.body.id}/execute`, {
    method: 'POST',
    token: finMgrTok,
    body: { financial_account_id: kcbAcc.id, external_reference: 'KCB-EFT-990' },
  });
  assert.equal(sodPayExec.status, 403);

  const execPay = await api(srv.baseUrl, `/api/erp/payments/${pay.body.id}/execute`, {
    method: 'POST',
    token: finOffTok,
    body: { financial_account_id: kcbAcc.id, external_reference: 'KCB-EFT-990' },
  });
  assert.equal(execPay.status, 200);
  assert.equal(execPay.body.status, 'paid');

  // M8: Import statement line matching KCB-EFT-990 & 40,000 -> auto-reconciles and allows period lock
  const batch = await api(srv.baseUrl, '/api/erp/reconciliation/batches', {
    method: 'POST',
    token: finOffTok,
    body: {
      financial_account_id: kcbAcc.id,
      period_label: 'Jul 2026',
      statement_start_date: '2026-07-01',
      statement_end_date: '2026-07-31',
      opening_balance: 500000,
      closing_balance: 460000,
      lines: [{ txn_date: '2026-07-20', reference: 'KCB-EFT-990', description: 'EFT Nairobi Medical', debit: 40000, credit: 0 }],
    },
  });
  assert.equal(batch.status, 201);
  assert.equal(batch.body.autoMatched, 1);

  const closeBatch = await api(srv.baseUrl, `/api/erp/reconciliation/batches/${batch.body.batch.id}/close`, {
    method: 'POST',
    token: finMgrTok,
  });
  assert.equal(closeBatch.status, 200);
  assert.equal(closeBatch.body.status, 'locked');

  // M9: Verify real Budget vs Actual report has zero pending reports and accurate figures
  const rep = await api(srv.baseUrl, '/api/erp/reports?type=m1_budget_vs_actual', { token: finMgrTok });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.pendingFinancialReports.length, 0);
  assert.equal(rep.body.rows.length, 2);
});
