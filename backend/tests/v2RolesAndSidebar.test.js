const test = require('node:test');
const assert = require('node:assert/strict');
const { resetAndSeedTestDb, startTestServer, completeTotpEnrollmentAndLogin } = require('./testHelper');

const EXPECTED_SUPER_ADMIN_SIDEBAR = [
  ['MAIN', ['Dashboard Overview', 'Notifications', 'Global Search']],
  ['SYSTEM ADMINISTRATION', ['User Management', 'Roles & Permissions', 'Module Registry', 'Approval Workflows', 'Security & 2FA']],
  ['CONTENT MANAGEMENT (CMS)', ['CMS Overview', 'Homepage Heroes', 'News & Insights', 'Partners', 'Careers / Jobs', 'Resources', 'Career', 'Job Adverts', 'Leadership & Team']],
  ['PROGRAMME MANAGEMENT', ['Grants, Projects & Budgets']],
  ['TRAVEL MANAGEMENT', ['Travel Requisitions', 'Back-to-Office Reports (BTOR)']],
  ['PROCUREMENT MANAGEMENT', ['Procurement', 'Suppliers']],
  ['FINANCIAL MANAGEMENT', ['Invoices', 'Payments', 'Bank Reconciliation']],
  ['REPORTING & GOVERNANCE', ['Reports & Executive Dashboards', 'Audit Log']],
  ['CONFIGURATION', ['System Settings']],
  ['ACCOUNT', ['My Profile', 'Change Password', 'Logout']],
];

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

test('v2 Sidebar, 7 Role Profiles, Functional Pages, Permission Enforcement & Logout Invalidation', async (t) => {
  await resetAndSeedTestDb();
  const srv = await startTestServer();
  t.after(srv.close);

  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');

  // 1. Verify exact Super Admin sidebar structure & Pending badges on M1-M8
  const saBoot = await api(srv.baseUrl, '/api/erp/bootstrap', { token: superToken });
  assert.equal(saBoot.status, 200);
  assert.equal(saBoot.body.profileType, 'super_admin');
  const actualStructure = saBoot.body.sidebar.map((g) => [g.label, g.items.map((i) => i.label)]);
  assert.deepEqual(actualStructure, EXPECTED_SUPER_ADMIN_SIDEBAR);

  const pendingItems = saBoot.body.sidebar.flatMap((g) => g.items).filter((i) => i.pending);
  assert.equal(pendingItems.length, 0, 'All M1-M8 modules are now implemented and active');

  // 2. Load roles & departments to create the other 6 role test accounts
  const rolesRes = await api(srv.baseUrl, '/api/erp/roles', { token: superToken });
  assert.equal(rolesRes.status, 200);
  const roleByCode = new Map(rolesRes.body.map((r) => [r.code, r]));
  const deptsRes = await api(srv.baseUrl, '/api/erp/departments', { token: superToken });
  const deptByCode = new Map(deptsRes.body.map((d) => [d.code, d.id]));

  const roleAccounts = [
    { key: 'executive', email: 'exec@cghpi.org', name: 'Exec Leader', roleCode: 'executive', deptCode: 'EXEC', expectedProfile: 'executive' },
    { key: 'finance', email: 'finmgr@cghpi.org', name: 'Finance Mgr', roleCode: 'finance_manager', deptCode: 'FIN', expectedProfile: 'finance' },
    { key: 'pm', email: 'pmlead@cghpi.org', name: 'Project Lead', roleCode: 'project_manager', deptCode: 'SURV', expectedProfile: 'project_manager' },
    { key: 'procurement', email: 'procoff@cghpi.org', name: 'Procurement Off', roleCode: 'procurement_officer', deptCode: 'PROC', expectedProfile: 'procurement' },
    { key: 'staff', email: 'staff1@cghpi.org', name: 'General Staff', roleCode: 'staff_member', deptCode: 'OPS', expectedProfile: 'staff' },
    { key: 'auditor', email: 'auditor@cghpi.org', name: 'Internal Auditor', roleCode: 'auditor', deptCode: 'EXEC', expectedProfile: 'auditor' },
  ];

  const createdUsers = {};
  for (const acc of roleAccounts) {
    const r = await api(srv.baseUrl, '/api/erp/users', {
      method: 'POST',
      token: superToken,
      body: {
        full_name: acc.name,
        email: acc.email,
        password: 'RoleUser#2026!',
        department_id: deptByCode.get(acc.deptCode),
        role_template_id: roleByCode.get(acc.roleCode).id,
      },
    });
    assert.equal(r.status, 201, `Failed creating ${acc.key}: ${JSON.stringify(r.body)}`);
    createdUsers[acc.key] = r.body;
  }

  // Log in every role user and verify their bootstrap sidebar + dashboard + restrictions
  const tokens = {};
  for (const acc of roleAccounts) {
    tokens[acc.key] = await completeTotpEnrollmentAndLogin(srv.baseUrl, acc.email, 'RoleUser#2026!');
    const boot = await api(srv.baseUrl, '/api/erp/bootstrap', { token: tokens[acc.key] });
    assert.equal(boot.status, 200);
    assert.equal(boot.body.profileType, acc.expectedProfile, `Wrong dashboard profile for ${acc.key}`);

    const groupLabels = boot.body.sidebar.map((g) => g.label);
    assert.ok(!groupLabels.includes('SYSTEM ADMINISTRATION'), `${acc.key} must not see System Admin`);
    assert.ok(!groupLabels.includes('CONFIGURATION'), `${acc.key} must not see System Settings`);
    assert.ok(groupLabels.includes('ACCOUNT'), `${acc.key} must see Account group`);

    const dash = await api(srv.baseUrl, '/api/erp/dashboard', { token: tokens[acc.key] });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.profileType, acc.expectedProfile);
    assert.equal(dash.body.systemSummary, null, `${acc.key} must never receive systemSummary`);

    // Direct API bypass check against super-admin endpoints
    assert.equal((await api(srv.baseUrl, '/api/erp/users', { token: tokens[acc.key] })).status, 403);
    assert.equal((await api(srv.baseUrl, '/api/erp/roles', { token: tokens[acc.key] })).status, 403);
    assert.equal((await api(srv.baseUrl, '/api/erp/modules', { token: tokens[acc.key] })).status, 403);
    assert.equal((await api(srv.baseUrl, '/api/erp/dashboard/overview', { token: tokens[acc.key] })).status, 403);
  }

  // Verify specific module boundaries per role
  const staffSideItems = (await api(srv.baseUrl, '/api/erp/bootstrap', { token: tokens.staff })).body.sidebar.flatMap((g) => g.items.map((i) => i.label));
  assert.ok(staffSideItems.includes('Travel Requisitions'));
  assert.ok(staffSideItems.includes('Back-to-Office Reports (BTOR)'));
  assert.ok(!staffSideItems.includes('Payments'));
  assert.ok(!staffSideItems.includes('Audit Log'));
  assert.ok(!staffSideItems.includes('Reports & Executive Dashboards'));

  // Auditor read-only verification + Reports & Export
  const audSideItems = (await api(srv.baseUrl, '/api/erp/bootstrap', { token: tokens.auditor })).body.sidebar.flatMap((g) => g.items.map((i) => i.label));
  assert.ok(audSideItems.includes('Audit Log'));
  assert.ok(audSideItems.includes('Reports & Executive Dashboards'));
  assert.ok(!audSideItems.includes('Payments'));

  const audReport = await api(srv.baseUrl, '/api/erp/reports?type=user_access', { token: tokens.auditor });
  assert.equal(audReport.status, 200);
  assert.ok(audReport.body.rows.length >= 7);

  const staffReportAttempt = await api(srv.baseUrl, '/api/erp/reports', { token: tokens.staff });
  assert.equal(staffReportAttempt.status, 403, 'Staff without M9 permission cannot access reports');

  const audExport = await fetch(`${srv.baseUrl}/api/erp/reports/export?type=audit_summary`, {
    headers: { Authorization: `Bearer ${tokens.auditor}` },
  });
  assert.equal(audExport.status, 200);
  assert.match(audExport.headers.get('content-type') || '', /text\/csv/);

  // 3. Test Role Clone, User Pagination/Search/Activity, Approval Workflow CRUD, and Super Admin SoD enforcement
  const cloneRes = await api(srv.baseUrl, `/api/erp/roles/${roleByCode.get('finance_officer').id}/clone`, {
    method: 'POST',
    token: superToken,
    body: { code: 'finance_assistant', name: 'Finance Assistant' },
  });
  assert.equal(cloneRes.status, 201);
  assert.equal(cloneRes.body.code, 'finance_assistant');

  const userPage = await api(srv.baseUrl, '/api/erp/users?paginated=true&q=auditor&page=1&pageSize=10', { token: superToken });
  assert.equal(userPage.status, 200);
  assert.equal(userPage.body.items.length, 1);
  assert.equal(userPage.body.items[0].email, 'auditor@cghpi.org');

  const actRes = await api(srv.baseUrl, `/api/erp/users/${createdUsers.auditor.id}/activity`, { token: superToken });
  assert.equal(actRes.status, 200);
  assert.ok(Array.isArray(actRes.body.logs));

  // Create confirmed approval workflow assigned explicitly to Finance Manager (NOT Super Admin)
  const wfRes = await api(srv.baseUrl, '/api/erp/approvals/workflows', {
    method: 'POST',
    token: superToken,
    body: {
      code: 'wf_test_pr',
      name: 'Test PR Approval',
      document_type: 'purchase_requisition',
      is_confirmed: true,
      is_active: true,
      steps: [
        { step_order: 1, step_name: 'Finance Sign-off', approver_type: 'named_user', approver_user_id: createdUsers.finance.id },
      ],
    },
  });
  assert.equal(wfRes.status, 201);

  // 4. Test Global Search scoping
  const saSearch = await api(srv.baseUrl, '/api/erp/search?q=Finance', { token: superToken });
  assert.equal(saSearch.status, 200);
  assert.ok(saSearch.body.total >= 1);

  const staffSearch = await api(srv.baseUrl, '/api/erp/search?q=Finance', { token: tokens.staff });
  assert.equal(staffSearch.status, 200);
  assert.equal(staffSearch.body.searchedModules.includes('sys_users'), false, 'Staff must never search sys_users directory');

  // 5. Test Module Registry Deactivation removes module from navigation cleanly
  const deactRes = await api(srv.baseUrl, '/api/erp/modules/m4_procurement', {
    method: 'PUT',
    token: superToken,
    body: { is_active: false },
  });
  assert.equal(deactRes.status, 200);

  const procBootAfterDeact = await api(srv.baseUrl, '/api/erp/bootstrap', { token: tokens.procurement });
  const procLabels = procBootAfterDeact.body.sidebar.flatMap((g) => g.items.map((i) => i.label));
  assert.ok(!procLabels.includes('Procurement'), 'Deactivated module must disappear from sidebar');

  await api(srv.baseUrl, '/api/erp/modules/m4_procurement', {
    method: 'PUT',
    token: superToken,
    body: { is_active: true },
  });

  // 6. Test CMS Career Page & public /api/cms/career-page
  const cpPut = await api(srv.baseUrl, '/api/erp/cms/career-page', {
    method: 'PUT',
    token: superToken,
    body: {
      headline: 'Join CGP Surveillance',
      intro: 'Lead public health systems across Africa.',
      culture_heading: 'Our Culture',
      culture_body: 'Evidence-driven and collaborative.',
      benefits: ['Hybrid flexibility', 'Regional impact'],
      status: 'published',
    },
  });
  assert.equal(cpPut.status, 200);
  const cpPublic = await api(srv.baseUrl, '/api/cms/career-page');
  assert.equal(cpPublic.status, 200);
  assert.equal(cpPublic.body.headline, 'Join CGP Surveillance');

  // 7. Test Own Profile update & Server-side Logout Session Invalidation
  const profUpd = await api(srv.baseUrl, '/api/erp/auth/profile', {
    method: 'PUT',
    token: tokens.staff,
    body: { full_name: 'General Staff Updated', phone: '+254700111222', job_title: 'Field Coordinator' },
  });
  assert.equal(profUpd.status, 200);
  assert.equal(profUpd.body.profile.full_name, 'General Staff Updated');

  const logoutRes = await api(srv.baseUrl, '/api/erp/auth/logout', { method: 'POST', token: tokens.staff });
  assert.equal(logoutRes.status, 200);
  const afterLogoutBoot = await api(srv.baseUrl, '/api/erp/bootstrap', { token: tokens.staff });
  assert.equal(afterLogoutBoot.status, 401, 'Old JWT must be rejected immediately after server-side logout');

  // 8. Test Super Admin User Deletion (self-delete blocked, non-super-admin blocked, clean deletion succeeds)
  const tempUserRes = await api(srv.baseUrl, '/api/erp/users', {
    method: 'POST',
    token: superToken,
    body: {
      full_name: 'Temporary User',
      email: 'temp.delete@cghpi.org',
      password: 'RoleUser#2026!',
      department_id: deptByCode.get('OPS'),
      role_template_id: roleByCode.get('staff_member').id,
    },
  });
  assert.equal(tempUserRes.status, 201);

  const nonAdminDel = await api(srv.baseUrl, `/api/erp/users/${tempUserRes.body.id}`, {
    method: 'DELETE',
    token: tokens.auditor,
  });
  assert.equal(nonAdminDel.status, 403);

  const saSelfRes = await api(srv.baseUrl, '/api/erp/auth/me', { token: superToken });
  const selfDel = await api(srv.baseUrl, `/api/erp/users/${saSelfRes.body.user.id}`, {
    method: 'DELETE',
    token: superToken,
  });
  assert.equal(selfDel.status, 400);

  const delRes = await api(srv.baseUrl, `/api/erp/users/${tempUserRes.body.id}`, {
    method: 'DELETE',
    token: superToken,
    body: { reason: 'Temporary test account cleanup' },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.ok, true);

  const afterDelCheck = await api(srv.baseUrl, '/api/erp/users?paginated=true&q=temp.delete', { token: superToken });
  assert.equal(afterDelCheck.body.items.length, 0);
});
