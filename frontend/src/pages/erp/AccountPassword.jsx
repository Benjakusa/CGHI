import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function AccountPassword() {
  const { refreshBootstrap } = useAuth();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  async function onSubmit(e) {
    e.preventDefault();
    setMsg('');
    setError('');
    if (form.newPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }
    if (form.newPassword !== form.confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSaving(true);
    try {
      const res = await erpFetch('/api/erp/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: form.currentPassword,
          newPassword: form.newPassword,
        }),
      });
      if (res.token) {
        localStorage.setItem('cghi_token', res.token);
        await refreshBootstrap(res.token);
      }
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setMsg('Password updated cleanly. Other active sessions were invalidated.');
    } catch (err) {
      setError(err.message || 'Password change failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ErpLayout title="Change Password" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Change Password' }]}>
      <div className="erp-card" style={{ maxWidth: '540px' }}>
        <h2 style={{ marginTop: 0 }}>Update Password</h2>
        <p style={{ color: 'var(--ink-muted)' }}>
          Changing your password revokes previous tokens across devices while keeping your current session signed in.
        </p>

        {error && <div className="erp-alert erp-alert-danger">{error}</div>}
        {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

        <form onSubmit={onSubmit}>
          <div className="erp-field" style={{ marginBottom: '12px' }}>
            <label>Current Password *</label>
            <input type="password" required value={form.currentPassword} onChange={(e) => setForm((p) => ({ ...p, currentPassword: e.target.value }))} />
          </div>
          <div className="erp-field" style={{ marginBottom: '12px' }}>
            <label>New Password (min 10 chars) *</label>
            <input type="password" required minLength={10} value={form.newPassword} onChange={(e) => setForm((p) => ({ ...p, newPassword: e.target.value }))} />
          </div>
          <div className="erp-field" style={{ marginBottom: '14px' }}>
            <label>Confirm New Password *</label>
            <input type="password" required minLength={10} value={form.confirmPassword} onChange={(e) => setForm((p) => ({ ...p, confirmPassword: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="submit" className="erp-btn erp-btn-primary" disabled={saving}>
              {saving ? 'Updating…' : 'Change Password'}
            </button>
            <Link to="/erp/account/profile" className="erp-btn erp-btn-secondary">Back to Profile</Link>
          </div>
        </form>
      </div>
    </ErpLayout>
  );
}
