const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db,
  resetAndSeedTestDb,
  startTestServer,
  completeTotpEnrollmentAndLogin,
} = require('./testHelper');
const { MODULES } = require('../services/erpSeed');

let srv;

test.before(async () => {
  await resetAndSeedTestDb();
  srv = await startTestServer();
});

test.after(async () => {
  if (srv) await srv.close();
  await db.pool.end();
});

const MODULE_ENDPOINT_PROBES = {
  erp_workspace: { method: 'GET', path: '/api/erp/bootstrap', action: 'view' },
  erp_approvals: { method: 'GET', path: '/api/erp/approvals/requests', action: 'view' },
  erp_notifications: { method: 'GET', path: '/api/erp/notifications', action: 'view' },
  erp_documents: { method: 'GET', path: '/api/erp/documents', action: 'view' },
  cms: { method: 'GET', path: '/api/admin/stats', action: 'view' },
  sys_users: { method: 'GET', path: '/api/erp/users', action: 'view' },
  sys_roles: { method: 'GET', path: '/api/erp/roles', action: 'view' },
  sys_modules: { method: 'GET', path: '/api/erp/modules', action: 'view' },
  m10_audit_log: { method: 'GET', path: '/api/erp/audit', action: 'view' },
  m11_system_settings: { method: 'GET', path: '/api/erp/settings', action: 'view' },
};

test('Module Registry Permission Matrix: deny-by-default & exact enforcement across every registered module', async () => {
  const superToken = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');

  const roles = await (await fetch(`${srv.baseUrl}/api/erp/roles`, {
    headers: { Authorization: `Bearer ${superToken}` },
  })).json();
  const staffRole = roles.find((r) => r.code === 'staff_member');

  // Create a Staff Member (only has erp_workspace:view and erp_documents:view,create)
  const createdStaff = await (await fetch(`${srv.baseUrl}/api/erp/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({
      full_name: 'Matrix Staff',
      email: 'matrix.staff@cghpi.org',
      password: 'MatrixStaff#2026!',
      role_template_id: staffRole.id,
    }),
  })).json();

  const staffLogin = await (await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'matrix.staff@cghpi.org', password: 'MatrixStaff#2026!' }),
  })).json();

  const staffBootstrap = await (await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${staffLogin.token}` },
  })).json();

  // Inactive registry entries are never returned for ordinary navigation.
  for (const mod of MODULES.filter((m) => m.is_active === false)) {
    assert.ok(!staffBootstrap.modules.some((entry) => entry.code === mod.code), `Inactive module ${mod.code} appeared in navigation`);
  }

  // Every implemented endpoint probe uses the registry permission for its owning module.
  for (const [moduleCode, probe] of Object.entries(MODULE_ENDPOINT_PROBES)) {
    // Unauthenticated must be 401
    const unauth = await fetch(`${srv.baseUrl}${probe.path}`, { method: probe.method });
    assert.equal(unauth.status, 401, `Expected 401 unauthenticated for ${moduleCode}`);

    // Staff Member: allowed only for personal workspace/notifications and private documents.
    const staffRes = await fetch(`${srv.baseUrl}${probe.path}`, {
      method: probe.method,
      headers: { Authorization: `Bearer ${staffLogin.token}` },
    });
    if (moduleCode === 'erp_workspace' || moduleCode === 'erp_documents' || moduleCode === 'erp_notifications') {
      assert.equal(staffRes.status, 200, `Expected 200 for ${moduleCode} as staff`);
    } else {
      assert.equal(staffRes.status, 403, `Expected 403 for ${moduleCode} as staff`);
    }
  }

  const cmsGrant = await fetch(`${srv.baseUrl}/api/erp/users/${createdStaff.id}/permissions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({ permissions: [
      { module_code: 'erp_workspace', actions: ['view'], record_scope: 'own' },
      { module_code: 'cms', actions: ['view', 'create', 'publish'], record_scope: 'all', cms_sections: {
        heroes: { actions: ['view', 'create', 'publish'], record_scope: 'all' },
      } },
    ] }),
  });
  assert.equal(cmsGrant.status, 200);

  const cmsLogin = await (await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'matrix.staff@cghpi.org', password: 'MatrixStaff#2026!' }),
  })).json();
  const cmsBootstrap = await (await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${cmsLogin.token}` },
  })).json();
  assert.ok(cmsBootstrap.modules.some((module) => module.code === 'cms'));
  assert.deepEqual(cmsBootstrap.user.permissions.cms.sections.news, undefined);
  assert.equal((await fetch(`${srv.baseUrl}/api/heroes/admin`, { headers: { Authorization: `Bearer ${cmsLogin.token}` } })).status, 200);
  assert.equal((await fetch(`${srv.baseUrl}/api/news/admin`, { headers: { Authorization: `Bearer ${cmsLogin.token}` } })).status, 403);

  const revoke = await fetch(`${srv.baseUrl}/api/erp/users/${createdStaff.id}/permissions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
    body: JSON.stringify({ permissions: [{ module_code: 'erp_workspace', actions: ['view'], record_scope: 'own' }] }),
  });
  assert.equal(revoke.status, 200);
  assert.equal((await fetch(`${srv.baseUrl}/api/heroes/admin`, { headers: { Authorization: `Bearer ${cmsLogin.token}` } })).status, 401);

  const revokedLogin = await (await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'matrix.staff@cghpi.org', password: 'MatrixStaff#2026!' }),
  })).json();
  const revokedBootstrap = await (await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${revokedLogin.token}` },
  })).json();
  assert.ok(!revokedBootstrap.modules.some((module) => module.code === 'cms'));
  assert.equal((await fetch(`${srv.baseUrl}/api/heroes/admin`, { headers: { Authorization: `Bearer ${revokedLogin.token}` } })).status, 403);

  // Expired temporary access must be blocked immediately
  await db.run(
    "UPDATE erp_users SET access_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1",
    [createdStaff.id],
  );
  const expiredRes = await fetch(`${srv.baseUrl}/api/erp/bootstrap`, {
    headers: { Authorization: `Bearer ${revokedLogin.token}` },
  });
  assert.equal(expiredRes.status, 403);
  const expiredBody = await expiredRes.json();
  assert.equal(expiredBody.code, 'ACCESS_EXPIRED');
});
