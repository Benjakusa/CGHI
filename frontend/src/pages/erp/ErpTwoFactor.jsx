import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { useAuth } from '../../context/AuthContext';
import { erpFetch } from '../../lib/erpApi';

export default function ErpTwoFactor() {
  const { user, refreshBootstrap } = useAuth();
  const [setupData, setSetupData] = useState(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [securityOverview, setSecurityOverview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadSecurity = useCallback(() => {
    erpFetch('/api/erp/auth/security-overview')
      .then(setSecurityOverview)
      .catch(() => {});
  }, []);

  useEffect(() => { loadSecurity(); }, [loadSecurity]);

  async function startSetup() {
    setError('');
    try {
      setSetupData(await erpFetch('/api/erp/auth/2fa/setup', { method: 'POST' }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function verifySetup(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await erpFetch('/api/erp/auth/2fa/verify-setup', { method: 'POST', body: { code } });
      localStorage.setItem('cghi_token', res.token);
      setRecoveryCodes(res.recoveryCodes || []);
      setSetupData(null);
      setCode('');
      setNotice('TOTP 2FA enabled and recovery codes generated.');
      await refreshBootstrap(res.token);
      loadSecurity();
    } catch (err) {
      setError(err.message);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await erpFetch('/api/erp/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      localStorage.setItem('cghi_token', res.token);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated successfully.');
      loadSecurity();
    } catch (err) {
      setError(err.message);
    }
  }

  const org = securityOverview?.orgSecurity;
  const policy = securityOverview?.passwordPolicy;

  return (
    <ErpLayout title="Security & 2FA" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Security & 2FA' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert erp-alert-success">{notice}</div>}

      {org && (
        <div className="erp-kpi-grid erp-admin-kpis" style={{ marginBottom: '16px' }}>
          <div className="erp-kpi-card"><span className="erp-kpi-label">Active Users</span><strong className="erp-kpi-value">{org.summary.active_users}</strong></div>
          <div className="erp-kpi-card"><span className="erp-kpi-label">TOTP Enrolled</span><strong className="erp-kpi-value">{org.summary.totp_enrolled}</strong></div>
          <div className="erp-kpi-card"><span className="erp-kpi-label">Pending Mandatory 2FA</span><strong className="erp-kpi-value">{org.summary.pending_2fa_enrollment}</strong></div>
          <div className="erp-kpi-card"><span className="erp-kpi-label">Locked Accounts</span><strong className="erp-kpi-value">{org.summary.locked_accounts}</strong></div>
          <div className="erp-kpi-card"><span className="erp-kpi-label">Failed Logins (24h)</span><strong className="erp-kpi-value">{org.summary.failed_logins_24h}</strong></div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', marginBottom: '16px' }}>
        <div className="erp-card">
          <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Authenticator App (TOTP)</h2>
          <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
            Status: <strong>{user?.totp_enabled ? 'Enabled' : 'Not Configured'}</strong> · Enforcement:{' '}
            <strong>{user?.require_2fa ? 'Mandatory' : 'Optional'}</strong> · Unused Recovery Codes:{' '}
            <strong>{securityOverview?.ownAccount?.unused_recovery_codes ?? 0}</strong>
          </p>

          {recoveryCodes && (
            <div className="erp-alert erp-alert-warn">
              <strong>Save these one-time recovery codes now:</strong>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '8px', fontFamily: 'var(--mono)' }}>
                {recoveryCodes.map((c) => <div key={c}>{c}</div>)}
              </div>
            </div>
          )}

          {setupData ? (
            <form onSubmit={verifySetup}>
              <img src={setupData.qrDataUrl} alt="TOTP QR Code" style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '8px', marginBottom: '10px' }} />
              <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', marginBottom: '12px', wordBreak: 'break-all' }}>
                Secret: {setupData.manualKey}
              </div>
              <div className="erp-field">
                <label htmlFor="totp-verify">Enter 6-Digit Code</label>
                <input id="totp-verify" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
              </div>
              <button type="submit" className="erp-btn erp-btn-primary">Verify &amp; Activate</button>
            </form>
          ) : (
            <button type="button" className="erp-btn erp-btn-primary" onClick={startSetup}>
              {user?.totp_enabled ? 'Rotate / Re-enroll TOTP Secret' : 'Set Up Authenticator App'}
            </button>
          )}
        </div>

        <div className="erp-card">
          <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Password Policy &amp; Quick Update</h2>
          {policy && (
            <div className="erp-security-summary" style={{ marginBottom: '12px' }}>
              <div><span>Minimum Password Length</span><strong>{policy.minLength} chars</strong></div>
              <div><span>Lockout Threshold</span><strong>{policy.maxFailedAttempts} attempts / {policy.lockoutMinutes}m</strong></div>
              <div><span>Session Lifetime</span><strong>{policy.sessionTtlHours} hours</strong></div>
              <div><span>Primary 2FA Standard</span><strong>TOTP</strong></div>
            </div>
          )}
          <form onSubmit={changePassword}>
            <div className="erp-field">
              <label htmlFor="cur-pw">Current Password</label>
              <input id="cur-pw" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </div>
            <div className="erp-field">
              <label htmlFor="new-pw">New Password (min 10 chars)</label>
              <input id="new-pw" type="password" minLength={10} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            <button type="submit" className="erp-btn erp-btn-primary">Update Password</button>
          </form>
        </div>
      </div>

      {org && (
        <div className="erp-dashboard-grid">
          <div className="erp-card">
            <h2 style={{ marginTop: 0 }}>Active Users &amp; Session / 2FA Posture</h2>
            <div className="erp-table-wrap" style={{ maxHeight: '320px', overflowY: 'auto' }}>
              <table className="erp-table">
                <thead>
                  <tr><th>User</th><th>2FA Status</th><th>Session Epoch</th><th>Last Login</th></tr>
                </thead>
                <tbody>
                  {org.twoFaUsers.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.full_name}</strong><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{u.email}</div></td>
                      <td>
                        <span className={`erp-tag ${u.totp_enabled ? 'erp-tag-ok' : (u.require_2fa ? 'erp-tag-danger' : '')}`}>
                          {u.totp_enabled ? 'Enrolled' : (u.require_2fa ? 'Missing Required 2FA' : 'Optional')}
                        </span>
                      </td>
                      <td><code>v{u.token_version}</code></td>
                      <td>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'Never'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="erp-card">
            <h2 style={{ marginTop: 0 }}>Recent Login &amp; Security Events</h2>
            <div className="erp-table-wrap" style={{ maxHeight: '320px', overflowY: 'auto' }}>
              <table className="erp-table">
                <thead>
                  <tr><th>Time</th><th>Actor / Target</th><th>Event</th><th>IP</th></tr>
                </thead>
                <tbody>
                  {org.recentSecurityEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td>{new Date(ev.created_at).toLocaleString()}</td>
                      <td>{ev.actor_email || `User #${ev.record_id}`}</td>
                      <td><span className="erp-tag">{ev.action}</span></td>
                      <td>{ev.ip_address || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
