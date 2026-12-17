const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Force isolated local test environment BEFORE any application module loads .env/.env.local
process.env.DOTENV_CONFIG_PATH = path.join(__dirname, 'nonexistent.env');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://benjakusa@127.0.0.1:5432/cghi_erp_test';
process.env.DATABASE_SSL = 'false';
process.env.JWT_SECRET = 'test-jwt-secret-0123456789abcdef0123456789abcdef';
process.env.ERP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.STORAGE_DRIVER = 'local_private';
process.env.PRIVATE_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cgp-erp-test-storage-'));
process.env.SMTP_HOST = '';

const bcrypt = require('bcryptjs');
const db = require('../db');
const { bootDatabase, app } = require('../server');
const { generateTotp } = require('../services/totpService');
const { decryptText } = require('../services/cryptoService');

async function resetAndSeedTestDb() {
  await db.initDb();
  // Reset only in cghi_erp_test (safety guard)
  const dbNameRes = await db.get('SELECT current_database() AS name');
  if (dbNameRes.name !== 'cghi_erp_test') {
    throw new Error(`Refusing to reset non-test database: ${dbNameRes.name}`);
  }
  await db.query(`
    DROP TRIGGER IF EXISTS trg_erp_audit_immutable ON erp_audit_logs;
    DROP SCHEMA public CASCADE;
    CREATE SCHEMA public;
  `);
  await db.initDb();
  const hash = bcrypt.hashSync('SuperAdmin#2026!', 10);
  await db.run(
    'INSERT INTO admins (email, password_hash, name) VALUES ($1, $2, $3)',
    ['superadmin@cghpi.org', hash, 'Primary Super Admin'],
  );
  await bootDatabase();
}

async function startTestServer() {
  const server = app.listen(0);
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function completeTotpEnrollmentAndLogin(baseUrl, email, password) {
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const loginBody = await loginRes.json();
  if (!loginRes.ok) throw new Error(`Login failed: ${loginBody.error}`);

  if (!loginBody.requires2fa) return loginBody.token;

  if (loginBody.enrollmentRequired) {
    const setupRes = await fetch(`${baseUrl}/api/erp/auth/2fa/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    const setupBody = await setupRes.json();
    const code = generateTotp(setupBody.manualKey);
    const verifyRes = await fetch(`${baseUrl}/api/erp/auth/2fa/verify-setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginBody.token}` },
      body: JSON.stringify({ code }),
    });
    const verifyBody = await verifyRes.json();
    if (!verifyRes.ok) throw new Error(`2FA setup verify failed: ${verifyBody.error}`);
    return verifyBody.token;
  }

  const userRow = await db.get('SELECT totp_secret_enc FROM erp_users WHERE email = $1', [email]);
  const secret = decryptText(userRow.totp_secret_enc);
  const code = generateTotp(secret);
  const verifyRes = await fetch(`${baseUrl}/api/erp/auth/2fa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginBody.token}` },
    body: JSON.stringify({ code }),
  });
  const verifyBody = await verifyRes.json();
  if (!verifyRes.ok) throw new Error(`2FA verify failed: ${verifyBody.error}`);
  return verifyBody.token;
}

module.exports = {
  db,
  resetAndSeedTestDb,
  startTestServer,
  completeTotpEnrollmentAndLogin,
};
