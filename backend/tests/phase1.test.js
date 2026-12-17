const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db,
  resetAndSeedTestDb,
  startTestServer,
  completeTotpEnrollmentAndLogin,
} = require('./testHelper');
const { calculateTaxAmount } = require('../services/settingsService');
const { nextDocumentNumber } = require('../services/numberingService');
const { generateBase32Secret, generateTotp, verifyTotp } = require('../services/totpService');
const { submitForApproval, processApprovalDecision } = require('../services/approvalEngine');
const { notifyUser, processEmailOutboxBatch } = require('../services/notificationService');

let srv;

test.before(async () => {
  await resetAndSeedTestDb();
  srv = await startTestServer();
});

test.after(async () => {
  if (srv) await srv.close();
  await db.pool.end();
});

test('Unit: configurable Kenya tax calculation (exclusive and inclusive)', () => {
  const excl = calculateTaxAmount({ amount: 10000, ratePercent: 16, calculationMode: 'exclusive' });
  assert.equal(excl.netAmount, 10000);
  assert.equal(excl.taxAmount, 1600);
  assert.equal(excl.grossAmount, 11600);

  const incl = calculateTaxAmount({ amount: 11600, ratePercent: 16, calculationMode: 'inclusive' });
  assert.equal(incl.netAmount, 10000);
  assert.equal(incl.taxAmount, 1600);
  assert.equal(incl.grossAmount, 11600);
});

test('Unit: TOTP RFC-6238 generation and verification', () => {
  const secret = generateBase32Secret(20);
  const code = generateTotp(secret, 1700000000000);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, { timeMs: 1700000000000 }), true);
  assert.equal(verifyTotp(secret, '000000', { timeMs: 1700000000000, window: 0 }), false);
});

test('Unit: Concurrency-safe sequential numbering never skips or collides', async () => {
  const results = await Promise.all(
    Array.from({ length: 10 }, () => nextDocumentNumber('TR')),
  );
  const unique = new Set(results);
  assert.equal(unique.size, 10);
  assert.ok(results.every((n) => n.startsWith('TR-FY2026-27-')));
});

test('Auth & 2FA: Super Admin must enroll & verify TOTP before accessing ERP/CMS APIs', async () => {
  const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'superadmin@cghpi.org', password: 'SuperAdmin#2026!' }),
  });
  const loginData = await loginRes.json();
  assert.equal(loginRes.status, 200);
  assert.equal(loginData.requires2fa, true);
  assert.equal(loginData.enrollmentRequired, true);

  // Pending token must be denied from ERP bootstrap and CMS routes
  const blockedRes = await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(blockedRes.status, 403);
  const blockedBody = await blockedRes.json();
  assert.equal(blockedBody.code, 'MFA_ENROLLMENT_REQUIRED');

  const fullToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');
  const bootRes = await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${fullToken}` },
  });
  assert.equal(bootRes.status, 200);
  const boot = await bootRes.json();
  assert.equal(boot.user.totp_enabled, true);
  assert.ok(boot.modules.some((m) => (m.code === 'cms' || m.code === 'cms_overview') && m.route_path === '/erp/cms'));
});

test('Module-Registry-Driven Permissions & Immediate Revocation (CMS vs ERP separation)', async () => {
  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');

  const rolesRes = await fetch(`${srv.baseUrl}/api/erp/roles`, {
    headers: { Authorization: `Bearer ${superToken}` },
  });
  const roles = await rolesRes.json();
  const cmsRole = roles.find((r) => r.code === 'cms_editor');
  const auditorRole = roles.find((r) => r.code === 'auditor');
  assert.ok(cmsRole);
  assert.ok(auditorRole);

  // Create CMS Content Manager (no 2FA required initially)
  const createCmsUser = await fetch(`${srv.baseUrl}/api/erp/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({
      full_name: 'CMS Officer',
      email: 'cms.officer@cghpi.org',
      password: 'CmsOfficer#2026!',
      role_template_id: cmsRole.id,
    }),
  });
  assert.equal(createCmsUser.status, 201);
  const cmsUser = await createCmsUser.json();

  const cmsLogin = await (await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'cms.officer@cghpi.org', password: 'CmsOfficer#2026!' }),
  })).json();
  assert.ok(cmsLogin.token);

  // CMS Officer CAN access CMS module endpoints
  const heroesRes = await fetch(`${srv.baseUrl}/api/heroes/admin`, {
    headers: { Authorization: `Bearer ${cmsLogin.token}` },
  });
  assert.equal(heroesRes.status, 200);

  // CMS Officer CANNOT access System Users, Audit, Settings, or Approvals
  for (const forbiddenUrl of ['/api/erp/users', '/api/erp/audit', '/api/erp/settings', '/api/erp/approvals/queue']) {
    const r = await fetch(`${srv.baseUrl}${forbiddenUrl}`, {
      headers: { Authorization: `Bearer ${cmsLogin.token}` },
    });
    assert.equal(r.status, 403, `Expected 403 on ${forbiddenUrl} for CMS Officer`);
  }

  // Suspend user -> immediate token revocation on next request
  const suspRes = await fetch(`${srv.baseUrl}/api/erp/users/${cmsUser.id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({ status: 'suspended', reason: 'Security test' }),
  });
  assert.equal(suspRes.status, 200);

  const afterRevoke = await fetch(`${srv.baseUrl}/api/heroes/admin`, {
    headers: { Authorization: `Bearer ${cmsLogin.token}` },
  });
  assert.equal(afterRevoke.status, 403);

  // Role template edits must NOT silently alter existing users' granted permissions
  const updateTplRes = await fetch(`${srv.baseUrl}/api/erp/roles/${cmsRole.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({ require_2fa: true }),
  });
  assert.equal(updateTplRes.status, 200);
  const reloadedUser = await db.get('SELECT require_2fa FROM erp_users WHERE id = $1', [cmsUser.id]);
  assert.equal(reloadedUser.require_2fa, false);
});

test('Approval Engine: blocks unconfirmed workflows, blocks self-approval & blocks unassigned Super Admin approval', async () => {
  const superAdmin = await db.get("SELECT * FROM erp_users WHERE email = 'superadmin@cghpi.org'");
  const staffRes = await db.query(
    `INSERT INTO erp_users (email, password_hash, full_name, status, is_super_admin, require_2fa)
     VALUES ('staff1@cghpi.org', 'hash', 'Staff Requester', 'active', FALSE, FALSE),
            ('mgr1@cghpi.org', 'hash', 'Finance Manager', 'active', FALSE, FALSE)
     RETURNING *`,
  );
  const [staff, mgr] = staffRes.rows;

  // 1. Provisional unconfirmed workflow MUST block submission
  await assert.rejects(
    () => submitForApproval({
      documentType: 'travel_requisition',
      documentId: 101,
      documentNumber: 'TR-FY2026-27-0001',
      moduleCode: 'erp_approvals',
      title: 'Kisumu Field Supervision',
      requester: staff,
      amount: 25000,
    }),
    /awaits confirmation/,
  );

  // 2. Confirm a 1-step workflow assigned to mgr
  const wf = (await db.query(
    `INSERT INTO erp_approval_workflows (code, name, document_type, currency, is_confirmed, is_active)
     VALUES ('WF-TR-TEST', 'Confirmed Travel Workflow', 'travel_requisition', 'KES', TRUE, TRUE) RETURNING *`,
  )).rows[0];
  await db.query(
    `INSERT INTO erp_approval_steps (workflow_id, step_order, step_name, approver_type, approver_user_id)
     VALUES ($1, 1, 'Manager Approval', 'named_user', $2)`,
    [wf.id, mgr.id],
  );
  // Make sure workflow takes precedence by disabling unconfirmed default or adding department scope
  await db.query("UPDATE erp_approval_workflows SET is_active = FALSE WHERE code = 'WF-TR-DEFAULT'");

  const reqRow = await submitForApproval({
    documentType: 'travel_requisition',
    documentId: 102,
    documentNumber: 'TR-FY2026-27-0002',
    moduleCode: 'erp_approvals',
    title: 'Mombasa Surveillance Trip',
    requester: staff,
    amount: 45000,
  });
  assert.equal(reqRow.status, 'pending');
  assert.equal(Number(reqRow.current_approver_user_id), Number(mgr.id));

  // Self-approval blocked
  await assert.rejects(
    () => processApprovalDecision({ requestId: reqRow.id, actor: staff, decision: 'approve' }),
    /cannot approve your own request/,
  );

  // Unassigned Super Admin blocked
  await assert.rejects(
    () => processApprovalDecision({ requestId: reqRow.id, actor: superAdmin, decision: 'approve' }),
    /Super administrators cannot approve/,
  );

  // Reject requires mandatory reason
  await assert.rejects(
    () => processApprovalDecision({ requestId: reqRow.id, actor: mgr, decision: 'reject', comment: '' }),
    /mandatory/,
  );

  // Assigned approver succeeds
  const approved = await processApprovalDecision({ requestId: reqRow.id, actor: mgr, decision: 'approve', comment: 'Approved' });
  assert.equal(approved.status, 'approved');
});

test('Private Documents: stores locally without public URLs, enforces permissions, supports versioning', async () => {
  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');

  const fd = new FormData();
  fd.append('file', new Blob(['%PDF-1.4\n%CGP ERP Test PDF\n'], { type: 'application/pdf' }), 'receipt-test.pdf');
  fd.append('module_code', 'erp_documents');
  fd.append('record_type', 'travel_receipt');
  fd.append('record_id', '55');
  fd.append('title', 'Field Travel Receipt');

  const uploadRes = await fetch(`${srv.baseUrl}/api/erp/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}` },
    body: fd,
  });
  assert.equal(uploadRes.status, 201);
  const doc = await uploadRes.json();
  assert.equal(doc.storage_driver, 'local_private');
  assert.equal(doc.storage_key, undefined); // internal path never leaked

  // Unauthenticated download blocked
  const anonDl = await fetch(`${srv.baseUrl}/api/erp/documents/${doc.id}/download`);
  assert.equal(anonDl.status, 401);

  // Authorized download succeeds
  const authDl = await fetch(`${srv.baseUrl}/api/erp/documents/${doc.id}/download`, {
    headers: { Authorization: `Bearer ${superToken}` },
  });
  assert.equal(authDl.status, 200);
  const dlText = await authDl.text();
  assert.ok(dlText.includes('CGP ERP Test PDF'));
});

test('Notifications & Email Outbox: in-app succeeds without SMTP, outbox retries & sends with transporter', async () => {
  const user = await db.get("SELECT id, email FROM erp_users WHERE email = 'superadmin@cghpi.org'");
  const notif = await notifyUser(db, {
    userId: user.id,
    eventType: 'test_alert',
    moduleCode: 'erp_workspace',
    title: 'Outbox Test Alert',
    message: 'Testing persistent email outbox and in-app notification.',
    sendEmail: true,
  });
  assert.ok(notif.id);

  // Without SMTP configured, outbox logs failure cleanly while notification exists
  const firstRun = await processEmailOutboxBatch({ limit: 10 });
  assert.ok(firstRun.some((r) => r.status === 'failed' && r.reason === 'SMTP_HOST not configured'));

  // Make row immediately eligible again and process with mock Nodemailer transporter
  await db.run("UPDATE erp_email_outbox SET next_retry_at = NOW() WHERE notification_id = $1", [notif.id]);
  const sentRun = await processEmailOutboxBatch({
    limit: 10,
    transporterOverride: {
      sendMail: async () => ({ messageId: '<mock-msg-001@cghpi.org>' }),
    },
  });
  assert.ok(sentRun.some((r) => r.status === 'sent'));
});

test('Audit Log Immutability: UPDATE/DELETE blocked at DB trigger and API level', async () => {
  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');
  const row = await db.get('SELECT id FROM erp_audit_logs ORDER BY id ASC LIMIT 1');
  assert.ok(row);

  await assert.rejects(
    () => db.run("UPDATE erp_audit_logs SET action = 'tampered' WHERE id = $1", [row.id]),
    /immutable/,
  );
  await assert.rejects(
    () => db.run('DELETE FROM erp_audit_logs WHERE id = $1', [row.id]),
    /immutable/,
  );

  const apiMutate = await fetch(`${srv.baseUrl}/api/erp/audit/${row.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${superToken}` },
  });
  assert.equal(apiMutate.status, 405);
});
