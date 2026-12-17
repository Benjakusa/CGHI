import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function AccountProfile() {
  const { refreshBootstrap } = useAuth();
  const [profile, setProfile] = useState(null);
  const [manager, setManager] = useState(null);
  const [form, setForm] = useState({ full_name: '', phone: '', job_title: '' });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    erpFetch('/api/erp/auth/profile')
      .then((res) => {
        setProfile(res.profile);
        setManager(res.manager);
        setForm({
          full_name: res.profile.full_name || '',
          phone: res.profile.phone || '',
          job_title: res.profile.job_title || '',
        });
      })
      .catch((e) => setError(e.message || 'Could not load profile.'));
  }, []);

  async function onSave(e) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setError('');
    try {
      const res = await erpFetch('/api/erp/auth/profile', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setProfile(res.profile);
      await refreshBootstrap();
      setMsg('Profile updated.');
    } catch (err) {
      setError(err.message || 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ErpLayout title="My Profile" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'My Profile' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-dashboard-grid">
        <div className="erp-card">
          <h2 style={{ marginTop: 0 }}>Personal Details</h2>
          <form onSubmit={onSave}>
            <div className="erp-form-grid">
              <div className="erp-field">
                <label>Full Name *</label>
                <input required value={form.full_name} onChange={(e) => setForm((p) => ({ ...p, full_name: e.target.value }))} />
              </div>
              <div className="erp-field">
                <label>Job Title</label>
                <input value={form.job_title} onChange={(e) => setForm((p) => ({ ...p, job_title: e.target.value }))} />
              </div>
              <div className="erp-field">
                <label>Phone</label>
                <input value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
              </div>
              <div className="erp-field">
                <label>Email</label>
                <input disabled value={profile?.email || ''} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '14px' }}>
              <button type="submit" className="erp-btn erp-btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
              <Link to="/erp/account/password" className="erp-btn erp-btn-secondary">Change Password</Link>
              <Link to="/erp/security/2fa" className="erp-btn erp-btn-secondary">Manage 2FA</Link>
            </div>
          </form>
        </div>

        <div className="erp-card">
          <h2 style={{ marginTop: 0 }}>Organizational & Access Context</h2>
          <div className="erp-security-summary">
            <div><span>Staff Number</span><strong>{profile?.staff_number || '—'}</strong></div>
            <div><span>Department</span><strong>{profile?.department_name || 'Unassigned'}</strong></div>
            <div><span>Location</span><strong>{profile?.location_name || 'Unassigned'}</strong></div>
            <div><span>Reporting Manager</span><strong>{manager?.full_name || 'Unassigned'}</strong></div>
            <div><span>Assigned Role Template</span><strong>{profile?.role_template_name || (profile?.is_super_admin ? 'Super Administrator' : 'Custom')}</strong></div>
            <div><span>Two-Factor Auth (TOTP)</span><strong>{profile?.totp_enabled ? 'Enabled' : 'Not Enrolled'}</strong></div>
          </div>
        </div>
      </div>
    </ErpLayout>
  );
}
