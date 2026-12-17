const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../../db');
const { requireErpAuth, loadUserWithPermissions, signErpToken, sanitizeUserForClient, hasPermission } = require('../../middleware/erpAuth');
const { encryptText, decryptText, sha256, generateRecoveryCodes } = require('../../services/cryptoService');
const { generateBase32Secret, verifyTotp, buildOtpAuthUri, generateQrDataUrl } = require('../../services/totpService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();

router.get('/me', requireErpAuth({ allowPending2fa: true }), async (req, res) => {
  res.json({
    user: sanitizeUserForClient(req.erpUser, req.mfaVerified ? req.permissions : {}),
    mfaVerified: req.mfaVerified,
    requires2fa: Boolean(req.erpUser.totp_enabled || req.erpUser.require_2fa),
    enrollmentRequired: Boolean(req.erpUser.require_2fa && !req.erpUser.totp_enabled),
  });
});

router.post('/2fa/setup', requireErpAuth({ allowPending2fa: true }), async (req, res, next) => {
  try {
    const secret = generateBase32Secret(20);
    const encSecret = encryptText(secret);
    await db.run('UPDATE erp_users SET totp_pending_secret_enc = $1, updated_at = NOW() WHERE id = $2', [
      encSecret,
      req.erpUser.id,
    ]);
    const otpauthUri = buildOtpAuthUri({ secret, email: req.erpUser.email });
    const qrDataUrl = await generateQrDataUrl(otpauthUri);
    await logAudit(db, {
      actor: req.erpUser,
      req,
      moduleCode: 'sys_users',
      recordType: 'totp_2fa',
      recordId: String(req.erpUser.id),
      action: '2fa_setup_initiated',
    });
    res.json({ otpauthUri, qrDataUrl, manualKey: secret });
  } catch (e) { next(e); }
});

router.post('/2fa/verify-setup', requireErpAuth({ allowPending2fa: true }), async (req, res, next) => {
  try {
    const code = String(req.body?.code || '').trim();
    const userRow = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.erpUser.id]);
    if (!userRow?.totp_pending_secret_enc) {
      return res.status(400).json({ error: 'No pending 2FA setup found. Initiate setup first.' });
    }
    const secret = decryptText(userRow.totp_pending_secret_enc);
    if (!verifyTotp(secret, code)) {
      return res.status(400).json({ error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' });
    }

    const recoveryCodes = generateRecoveryCodes(8);
    await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE erp_users
         SET totp_secret_enc = totp_pending_secret_enc,
             totp_pending_secret_enc = NULL,
             totp_enabled = TRUE,
             totp_verified_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [req.erpUser.id],
      );
      await client.query('DELETE FROM erp_user_recovery_codes WHERE user_id = $1', [req.erpUser.id]);
      for (const rc of recoveryCodes) {
        await client.query(
          'INSERT INTO erp_user_recovery_codes (user_id, code_hash) VALUES ($1,$2)',
          [req.erpUser.id, sha256(rc.toUpperCase())],
        );
      }
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'totp_2fa',
        recordId: String(req.erpUser.id),
        action: '2fa_enrolled',
      });
    });

    const loaded = await loadUserWithPermissions(req.erpUser.id);
    const token = signErpToken(loaded.user, { mfaVerified: true, expiresIn: '8h' });
    res.json({
      ok: true,
      token,
      recoveryCodes,
      user: sanitizeUserForClient(loaded.user, loaded.permissions),
    });
  } catch (e) { next(e); }
});

router.post('/2fa/verify', requireErpAuth({ allowPending2fa: true }), async (req, res, next) => {
  try {
    const code = String(req.body?.code || '').trim();
    const userRow = await db.get('SELECT * FROM erp_users WHERE id = $1', [req.erpUser.id]);
    if (!userRow?.totp_enabled || !userRow.totp_secret_enc) {
      return res.status(400).json({ error: 'TOTP 2FA is not enrolled for this account.' });
    }
    const secret = decryptText(userRow.totp_secret_enc);
    if (!verifyTotp(secret, code)) {
      await logAudit(db, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'totp_2fa',
        recordId: String(req.erpUser.id),
        action: '2fa_verify_failed',
      });
      return res.status(401).json({ error: 'Invalid authenticator code.' });
    }

    const loaded = await loadUserWithPermissions(req.erpUser.id);
    const token = signErpToken(loaded.user, { mfaVerified: true, expiresIn: '8h' });
    await logAudit(db, {
      actor: loaded.user,
      req,
      moduleCode: 'sys_users',
      recordType: 'totp_2fa',
      recordId: String(loaded.user.id),
      action: '2fa_verified',
    });
    res.json({
      ok: true,
      token,
      user: sanitizeUserForClient(loaded.user, loaded.permissions),
    });
  } catch (e) { next(e); }
});

router.post('/2fa/recovery', requireErpAuth({ allowPending2fa: true }), async (req, res, next) => {
  try {
    const recoveryCode = String(req.body?.recoveryCode || '').trim().toUpperCase();
    if (!recoveryCode) return res.status(400).json({ error: 'Recovery code is required.' });
    const hash = sha256(recoveryCode);

    const consumed = await db.withTransaction(async (client) => {
      const row = (await client.query(
        'SELECT id FROM erp_user_recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL FOR UPDATE',
        [req.erpUser.id, hash],
      )).rows[0];
      if (!row) return false;
      await client.query('UPDATE erp_user_recovery_codes SET used_at = NOW() WHERE id = $1', [row.id]);
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'totp_2fa',
        recordId: String(req.erpUser.id),
        action: '2fa_recovery_used',
      });
      return true;
    });

    if (!consumed) {
      return res.status(401).json({ error: 'Invalid or already-used recovery code.' });
    }
    const loaded = await loadUserWithPermissions(req.erpUser.id);
    const token = signErpToken(loaded.user, { mfaVerified: true, expiresIn: '8h' });
    res.json({ ok: true, token, user: sanitizeUserForClient(loaded.user, loaded.permissions) });
  } catch (e) { next(e); }
});

router.post('/2fa/disable', requireErpAuth(), async (req, res, next) => {
  try {
    if (req.erpUser.is_super_admin || req.erpUser.require_2fa) {
      return res.status(403).json({ error: '2FA is mandatory for your account or role and cannot be disabled.' });
    }
    const password = String(req.body?.password || '');
    if (!bcrypt.compareSync(password, req.erpUser.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE erp_users
         SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_pending_secret_enc = NULL, updated_at = NOW()
         WHERE id = $1`,
        [req.erpUser.id],
      );
      await client.query('DELETE FROM erp_user_recovery_codes WHERE user_id = $1', [req.erpUser.id]);
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'totp_2fa',
        recordId: String(req.erpUser.id),
        action: '2fa_disabled',
      });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/change-password', requireErpAuth(), async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 10) {
      return res.status(400).json({ error: 'Current password and a new password of at least 10 characters are required.' });
    }
    if (!bcrypt.compareSync(String(currentPassword), req.erpUser.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    const newHash = bcrypt.hashSync(String(newPassword), 10);
    await db.withTransaction(async (client) => {
      await client.query(
        'UPDATE erp_users SET password_hash = $1, token_version = token_version + 1, updated_at = NOW() WHERE id = $2',
        [newHash, req.erpUser.id],
      );
      if (req.erpUser.admin_id) {
        await client.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [newHash, req.erpUser.admin_id]);
      }
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'sys_users',
        recordType: 'erp_user',
        recordId: String(req.erpUser.id),
        action: 'password_changed',
      });
    });
    const loaded = await loadUserWithPermissions(req.erpUser.id);
    const token = signErpToken(loaded.user, { mfaVerified: req.mfaVerified, expiresIn: '8h' });
    res.json({ ok: true, token });
  } catch (e) { next(e); }
});

router.post('/logout', requireErpAuth({ allowPending2fa: true }), async (req, res, next) => {
  try {
    await db.withTransaction(async (client) => {
      await client.query(
        'UPDATE erp_users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1',
        [req.erpUser.id],
      );
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'erp_workspace',
        recordType: 'erp_session',
        recordId: String(req.erpUser.id),
        action: 'logout',
      });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/profile', requireErpAuth(), async (req, res, next) => {
  try {
    const loaded = await loadUserWithPermissions(req.erpUser.id);
    const manager = loaded.user.manager_user_id
      ? await db.get('SELECT id, full_name, email, job_title FROM erp_users WHERE id = $1', [loaded.user.manager_user_id])
      : null;
    res.json({
      profile: sanitizeUserForClient(loaded.user, loaded.permissions),
      manager,
    });
  } catch (e) { next(e); }
});

router.put('/profile', requireErpAuth(), async (req, res, next) => {
  try {
    const fullName = String(req.body?.full_name || '').trim();
    if (!fullName) return res.status(400).json({ error: 'Full name is required.' });
    const phone = req.body?.phone !== undefined ? String(req.body.phone || '').trim() : req.erpUser.phone;
    const jobTitle = req.body?.job_title !== undefined ? String(req.body.job_title || '').trim() : req.erpUser.job_title;

    await db.withTransaction(async (client) => {
      await client.query(
        'UPDATE erp_users SET full_name = $1, phone = $2, job_title = $3, updated_at = NOW() WHERE id = $4',
        [fullName, phone || '', jobTitle || '', req.erpUser.id],
      );
      if (req.erpUser.admin_id) {
        await client.query('UPDATE admins SET name = $1 WHERE id = $2', [fullName, req.erpUser.admin_id]);
      }
      await logAudit(client, {
        actor: req.erpUser,
        req,
        moduleCode: 'erp_workspace',
        recordType: 'erp_user_profile',
        recordId: String(req.erpUser.id),
        action: 'update_own_profile',
        previousValues: { full_name: req.erpUser.full_name, phone: req.erpUser.phone, job_title: req.erpUser.job_title },
        newValues: { full_name: fullName, phone: phone || '', job_title: jobTitle || '' },
      });
    });

    const loaded = await loadUserWithPermissions(req.erpUser.id);
    res.json({ profile: sanitizeUserForClient(loaded.user, loaded.permissions) });
  } catch (e) { next(e); }
});

router.put('/sidebar-preferences', requireErpAuth(), async (req, res, next) => {
  try {
    const collapsedGroups = Array.isArray(req.body?.collapsedGroups)
      ? req.body.collapsedGroups.map(String).slice(0, 20)
      : [];
    const sidebarCollapsed = Boolean(req.body?.sidebarCollapsed);
    const prefs = { collapsedGroups, sidebarCollapsed };
    await db.run('UPDATE erp_users SET sidebar_preferences = $1::jsonb, updated_at = NOW() WHERE id = $2', [
      JSON.stringify(prefs),
      req.erpUser.id,
    ]);
    res.json({ sidebar_preferences: prefs });
  } catch (e) { next(e); }
});

router.get('/security-overview', requireErpAuth(), async (req, res, next) => {
  try {
    const canViewOrgSecurity = hasPermission(req.permissions, 'sys_security', 'view') || hasPermission(req.permissions, 'sys_users', 'view');
    const ownAttempts = await db.all(
      `SELECT id, created_at, action, ip_address, user_agent, reason
       FROM erp_audit_logs
       WHERE (actor_user_id = $1 OR (record_type IN ('erp_user','erp_session','totp_2fa') AND record_id = $2))
         AND action IN ('login_success','login_failed','logout','2fa_verified','2fa_verify_failed','2fa_enrolled','2fa_disabled','password_changed','password_reset')
       ORDER BY created_at DESC LIMIT 20`,
      [req.erpUser.id, String(req.erpUser.id)],
    );
    const recoveryCount = (await db.get(
      'SELECT COUNT(*)::int AS c FROM erp_user_recovery_codes WHERE user_id = $1 AND used_at IS NULL',
      [req.erpUser.id],
    ))?.c || 0;

    let orgSecurity = null;
    if (canViewOrgSecurity) {
      const [summary, recentSecurityEvents, lockedOrExpiringUsers, twoFaUsers] = await Promise.all([
        db.get(
          `SELECT
             (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active') AS active_users,
             (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND totp_enabled = TRUE) AS totp_enrolled,
             (SELECT COUNT(*)::int FROM erp_users WHERE status = 'active' AND require_2fa = TRUE AND totp_enabled = FALSE) AS pending_2fa_enrollment,
             (SELECT COUNT(*)::int FROM erp_users WHERE locked_until > NOW()) AS locked_accounts,
             (SELECT COUNT(*)::int FROM erp_audit_logs WHERE action = 'login_failed' AND created_at > NOW() - INTERVAL '24 hours') AS failed_logins_24h`,
        ),
        db.all(
          `SELECT id, created_at, actor_email, actor_name, action, ip_address, reason, record_id
           FROM erp_audit_logs
           WHERE action IN ('login_success','login_failed','logout','2fa_verified','2fa_verify_failed','2fa_enrolled','2fa_disabled','password_changed','password_reset')
           ORDER BY created_at DESC LIMIT 30`,
        ),
        db.all(
          `SELECT id, full_name, email, status, failed_login_count, locked_until, access_expires_at, last_login_at
           FROM erp_users
           WHERE locked_until > NOW() OR failed_login_count > 0 OR access_expires_at IS NOT NULL
           ORDER BY failed_login_count DESC, full_name ASC LIMIT 25`,
        ),
        db.all(
          `SELECT id, full_name, email, is_super_admin, require_2fa, totp_enabled, totp_verified_at, last_login_at, token_version
           FROM erp_users WHERE status = 'active' ORDER BY is_super_admin DESC, full_name ASC`,
        ),
      ]);
      orgSecurity = { summary, recentSecurityEvents, lockedOrExpiringUsers, twoFaUsers };
    }

    res.json({
      passwordPolicy: {
        minLength: 10,
        maxFailedAttempts: 5,
        lockoutMinutes: 15,
        sessionTtlHours: 8,
        superAdminRequires2fa: true,
        totpMethod: 'TOTP Authenticator (Google / Microsoft Authenticator)',
      },
      ownAccount: {
        totp_enabled: Boolean(req.erpUser.totp_enabled),
        require_2fa: Boolean(req.erpUser.require_2fa),
        last_login_at: req.erpUser.last_login_at,
        token_version: Number(req.erpUser.token_version || 1),
        unused_recovery_codes: recoveryCount,
        recentEvents: ownAttempts,
      },
      canViewOrgSecurity,
      orgSecurity,
    });
  } catch (e) { next(e); }
});

module.exports = router;
