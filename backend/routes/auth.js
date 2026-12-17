const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { loadUserWithPermissions, signErpToken, sanitizeUserForClient } = require('../middleware/erpAuth');
const { logAudit } = require('../services/auditService');

const router = express.Router();

router.post('/login', async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: 'Server misconfigured: JWT_SECRET is not set.' });
    }
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const user = await db.get('SELECT * FROM erp_users WHERE email = $1', [cleanEmail]);

    if (!user) {
      await logAudit(db, {
        req,
        moduleCode: 'sys_users',
        recordType: 'auth_session',
        recordId: cleanEmail,
        action: 'login_failed',
        reason: 'Unknown email address',
      });
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return res.status(429).json({ error: 'Account temporarily locked due to repeated failed attempts. Try again later.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: `Account is ${user.status}. Contact your administrator.` });
    }
    if (user.access_expires_at && new Date(user.access_expires_at) <= new Date()) {
      return res.status(403).json({ error: 'Temporary account access has expired.' });
    }

    const valid = bcrypt.compareSync(password, user.password_hash);
    if (!valid) {
      const nextFails = Number(user.failed_login_count || 0) + 1;
      const lockClause = nextFails >= 5 ? ", locked_until = NOW() + INTERVAL '15 minutes'" : '';
      await db.run(`UPDATE erp_users SET failed_login_count = $1${lockClause} WHERE id = $2`, [nextFails, user.id]);
      await logAudit(db, {
        actor: user,
        req,
        moduleCode: 'sys_users',
        recordType: 'auth_session',
        recordId: String(user.id),
        action: 'login_failed',
        reason: 'Invalid password',
      });
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    await db.run(
      'UPDATE erp_users SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1',
      [user.id],
    );

    const loaded = await loadUserWithPermissions(user.id);
    const fullUser = loaded.user;
    const permissions = loaded.permissions;
    const needs2fa = Boolean(fullUser.totp_enabled || fullUser.require_2fa);

    if (needs2fa) {
      const pendingToken = signErpToken(fullUser, { mfaVerified: false, expiresIn: '15m' });
      await logAudit(db, {
        actor: fullUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'auth_session',
        recordId: String(fullUser.id),
        action: 'login_2fa_pending',
        newValues: { enrollment_required: !fullUser.totp_enabled },
      });
      return res.json({
        token: pendingToken,
        requires2fa: true,
        enrollmentRequired: !fullUser.totp_enabled,
        user: sanitizeUserForClient(fullUser, {}),
        admin: { id: fullUser.admin_id || fullUser.id, email: fullUser.email, name: fullUser.full_name },
      });
    }

    const token = signErpToken(fullUser, { mfaVerified: true, expiresIn: '8h' });
    await logAudit(db, {
      actor: fullUser,
      req,
      moduleCode: 'sys_users',
      recordType: 'auth_session',
      recordId: String(fullUser.id),
      action: 'login_success',
    });

    return res.json({
      token,
      requires2fa: false,
      enrollmentRequired: false,
      user: sanitizeUserForClient(fullUser, permissions),
      admin: { id: fullUser.admin_id || fullUser.id, email: fullUser.email, name: fullUser.full_name },
    });
  } catch (e) { next(e); }
});

module.exports = router;
