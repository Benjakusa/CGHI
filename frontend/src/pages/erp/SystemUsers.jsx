import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

const ALL_ACTIONS = ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'publish', 'archive', 'cancel', 'export', 'administer'];
const SCOPES = ['own', 'team', 'project', 'department', 'all'];

export default function SystemUsers() {
  const { user, hasPermission } = useAuth();
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [allUsersForManager, setAllUsersForManager] = useState([]);
  const [roles, setRoles] = useState([]);
  const [modules, setModules] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [locations, setLocations] = useState([]);
  const [filters, setFilters] = useState({ q: '', status: '', department_id: '', role: '', sort: 'id', dir: 'asc', page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [resetUser, setResetUser] = useState(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [deleteUserTarget, setDeleteUserTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [activityModal, setActivityModal] = useState(null);
  const [permModalUser, setPermModalUser] = useState(null);
  const [permDraft, setPermDraft] = useState({});
  const [form, setForm] = useState({
    full_name: '', email: '', password: '', job_title: '', phone: '', staff_number: '',
    department_id: '', manager_user_id: '', location_id: '', staff_grade: 'standard',
    role_template_id: '', access_expires_at: '', require_2fa: false, is_super_admin: false,
  });

  const loadMeta = useCallback(async () => {
    try {
      const [allU, r, m, d, l] = await Promise.all([
        erpFetch('/api/erp/users').catch(() => []),
        erpFetch('/api/erp/roles').catch(() => []),
        erpFetch('/api/erp/modules').catch(() => []),
        erpFetch('/api/erp/departments').catch(() => []),
        erpFetch('/api/erp/locations').catch(() => []),
      ]);
      setAllUsersForManager(Array.isArray(allU) ? allU : []);
      setRoles(r);
      setModules(m);
      setDepartments(d);
      setLocations(l);
    } catch {
      // Handled per-request.
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        paginated: 'true',
        page: String(filters.page),
        pageSize: '15',
        sort: filters.sort,
        dir: filters.dir,
      });
      if (filters.q.trim()) params.set('q', filters.q.trim());
      if (filters.status) params.set('status', filters.status);
      if (filters.department_id) params.set('department_id', filters.department_id);
      if (filters.role) params.set('role', filters.role);
      const data = await erpFetch(`/api/erp/users?${params.toString()}`);
      setUsers(data.items || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { loadUsers(); }, [loadUsers]);

  async function handleCreateUser(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await erpFetch('/api/erp/users', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...form,
          department_id: form.department_id ? Number(form.department_id) : null,
          manager_user_id: form.manager_user_id ? Number(form.manager_user_id) : null,
          location_id: form.location_id ? Number(form.location_id) : null,
          role_template_id: form.role_template_id ? Number(form.role_template_id) : null,
          access_expires_at: form.access_expires_at || null,
        },
      });
      setCreateOpen(false);
      setForm({
        full_name: '', email: '', password: '', job_title: '', phone: '', staff_number: '',
        department_id: '', manager_user_id: '', location_id: '', staff_grade: 'standard',
        role_template_id: '', access_expires_at: '', require_2fa: false, is_super_admin: false,
      });
      setNotice('User created and role permissions assigned.');
      await Promise.all([loadMeta(), loadUsers()]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleEditSave(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/users/${editUser.id}`, {
        method: 'PUT',
        body: {
          full_name: editUser.full_name,
          job_title: editUser.job_title,
          phone: editUser.phone,
          department_id: editUser.department_id ? Number(editUser.department_id) : null,
          manager_user_id: editUser.manager_user_id ? Number(editUser.manager_user_id) : null,
          location_id: editUser.location_id ? Number(editUser.location_id) : null,
          staff_grade: editUser.staff_grade,
          access_expires_at: editUser.access_expires_at || null,
          require_2fa: Boolean(editUser.require_2fa),
          is_super_admin: Boolean(editUser.is_super_admin),
        },
      });
      setEditUser(null);
      setNotice('User account updated.');
      await Promise.all([loadMeta(), loadUsers()]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/users/${resetUser.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPasswordVal },
      });
      setNotice(`Password reset for ${resetUser.email}. Existing sessions revoked.`);
      setResetUser(null);
      setResetPasswordVal('');
    } catch (err) {
      setError(err.message);
    }
  }

  async function openActivity(u) {
    setError('');
    try {
      const data = await erpFetch(`/api/erp/users/${u.id}/activity`);
      setActivityModal(data);
    } catch (err) {
      setError(err.message);
    }
  }

  async function changeStatus(u, status) {
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/users/${u.id}/status`, { method: 'POST', body: { status, reason: 'Changed via User Management UI' } });
      setNotice(`Account ${u.email} marked ${status}. Active sessions revoked.`);
      await loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteUser(e) {
    e.preventDefault();
    if (!deleteUserTarget) return;
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/users/${deleteUserTarget.id}`, {
        method: 'DELETE',
        body: { reason: deleteReason || 'Deleted by Super Administrator' },
      });
      setNotice(`User "${deleteUserTarget.full_name}" (${deleteUserTarget.email}) permanently deleted.`);
      setDeleteUserTarget(null);
      setDeleteReason('');
      await Promise.all([loadMeta(), loadUsers()]);
    } catch (err) {
      setDeleteUserTarget(null);
      setError(err.message);
    }
  }

  async function applyTemplate(userId, roleTemplateId) {
    if (!roleTemplateId) return;
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/users/${userId}/apply-template`, {
        method: 'POST',
        body: { role_template_id: Number(roleTemplateId) },
      });
      setNotice('Role template applied to user permissions.');
      await loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  function openPermissions(u) {
    const initial = {};
    for (const mod of modules) {
      const existing = u.permissions?.[mod.code];
      initial[mod.code] = {
        actions: Array.isArray(existing?.actions) ? [...existing.actions] : [],
        record_scope: existing?.record_scope || 'own',
        cms_sections: Object.fromEntries((mod.sections || []).map((section) => [
          section.code,
          {
            actions: [...(existing?.sections?.[section.code]?.actions || [])],
            record_scope: existing?.sections?.[section.code]?.record_scope || existing?.record_scope || 'own',
          },
        ])),
      };
    }
    setPermDraft(initial);
    setPermModalUser(u);
  }

  function togglePermAction(modCode, action) {
    setPermDraft((prev) => {
      const cur = prev[modCode] || { actions: [], record_scope: 'own' };
      const has = cur.actions.includes(action);
      const nextActions = has ? cur.actions.filter((a) => a !== action) : [...cur.actions, action];
      return { ...prev, [modCode]: { ...cur, actions: nextActions } };
    });
  }

  function toggleCmsSectionAction(sectionCode, action) {
    setPermDraft((prev) => {
      const current = prev.cms || { actions: [], record_scope: 'own', cms_sections: {} };
      const section = current.cms_sections?.[sectionCode] || { actions: [], record_scope: current.record_scope || 'own' };
      const actions = section.actions.includes(action)
        ? section.actions.filter((item) => item !== action)
        : [...section.actions, action];
      const cmsSections = { ...current.cms_sections, [sectionCode]: { ...section, actions } };
      const anySectionView = Object.values(cmsSections).some((grant) => grant.actions.includes('view'));
      const moduleActions = anySectionView
        ? [...new Set([...current.actions, 'view'])]
        : current.actions.filter((item) => item !== 'view');
      return { ...prev, cms: { ...current, actions: moduleActions, cms_sections: cmsSections } };
    });
  }

  function changeCmsSectionScope(sectionCode, scope) {
    setPermDraft((prev) => {
      const current = prev.cms || { actions: [], record_scope: 'own', cms_sections: {} };
      const section = current.cms_sections?.[sectionCode] || { actions: [], record_scope: current.record_scope || 'own' };
      return { ...prev, cms: { ...current, cms_sections: { ...current.cms_sections, [sectionCode]: { ...section, record_scope: scope } } } };
    });
  }

  async function savePermissions() {
    if (!permModalUser) return;
    setError('');
    setNotice('');
    try {
      const permissions = Object.entries(permDraft)
        .filter(([, v]) => v.actions.length > 0)
        .map(([module_code, v]) => ({ module_code, actions: v.actions, record_scope: v.record_scope, ...(module_code === 'cms' ? { cms_sections: v.cms_sections } : {}) }));
      await erpFetch(`/api/erp/users/${permModalUser.id}/permissions`, {
        method: 'PUT',
        body: { permissions },
      });
      setPermModalUser(null);
      setNotice('Granular module permissions updated.');
      await loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout
      title="User Management & Access"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'System' }, { label: 'Users' }]}
      actions={
        hasPermission('sys_users', 'create') && (
          <button type="button" className="erp-btn erp-btn-primary" onClick={() => setCreateOpen(true)}>
            <i className="bi bi-plus-circle" aria-hidden="true" /> New Staff User
          </button>
        )
      }
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert erp-alert-success">{notice}</div>}

      <div className="erp-card" style={{ marginBottom: '12px' }}>
        <div className="erp-form-grid">
          <div className="erp-field">
            <label>Search Users</label>
            <input
              type="search"
              value={filters.q}
              onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value, page: 1 }))}
              placeholder="Name, email, staff #, job title…"
            />
          </div>
          <div className="erp-field">
            <label>Status</label>
            <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value, page: 1 }))}>
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="invited">Invited</option>
              <option value="suspended">Suspended</option>
              <option value="deactivated">Deactivated</option>
            </select>
          </div>
          <div className="erp-field">
            <label>Department</label>
            <select value={filters.department_id} onChange={(e) => setFilters((f) => ({ ...f, department_id: e.target.value, page: 1 }))}>
              <option value="">All Departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="erp-field">
            <label>Role Template</label>
            <select value={filters.role} onChange={(e) => setFilters((f) => ({ ...f, role: e.target.value, page: 1 }))}>
              <option value="">All Roles</option>
              {roles.map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}
            </select>
          </div>
          <div className="erp-field">
            <label>Sort By</label>
            <select value={`${filters.sort}:${filters.dir}`} onChange={(e) => {
              const [sort, dir] = e.target.value.split(':');
              setFilters((f) => ({ ...f, sort, dir, page: 1 }));
            }}>
              <option value="id:asc">Default Order</option>
              <option value="full_name:asc">Name (A–Z)</option>
              <option value="full_name:desc">Name (Z–A)</option>
              <option value="last_login_at:desc">Latest Login</option>
              <option value="status:asc">Status</option>
            </select>
          </div>
        </div>
      </div>

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Staff Member</th>
              <th>Org / Manager</th>
              <th>Role / 2FA</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5}>Loading users…</td></tr>
            ) : users.length === 0 ? (
              <tr><td colSpan={5}>No user accounts match the selected filters.</td></tr>
            ) : users.map((u) => (
              <tr key={u.id}>
                <td>
                  <strong>{u.full_name}</strong>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>{u.email}</div>
                  {u.staff_number && <div style={{ fontSize: '0.75rem', fontFamily: 'var(--mono)' }}>{u.staff_number}</div>}
                </td>
                <td>
                  <div>{u.department_name || 'No dept'} · {u.location_name || 'No location'}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>Manager: {u.manager_name || 'None'}</div>
                </td>
                <td>
                  <div>{u.is_super_admin ? <span className="erp-tag">Super Admin</span> : (u.latest_role?.role_name || 'Custom')}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginTop: '4px' }}>
                    2FA: {u.totp_enabled ? 'Enrolled' : (u.require_2fa ? 'Required' : 'Optional')}
                  </div>
                </td>
                <td>
                  <span className={`erp-tag${u.status === 'active' ? ' erp-tag-ok' : ' erp-tag-danger'}`}>{u.status}</span>
                  {u.access_expires_at && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', marginTop: '4px' }}>
                      Expires: {new Date(u.access_expires_at).toLocaleDateString()}
                    </div>
                  )}
                </td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" className="erp-btn" onClick={() => openActivity(u)}>Activity</button>
                    {hasPermission('sys_users', 'edit') && (
                      <>
                        <button type="button" className="erp-btn" onClick={() => setEditUser({
                          ...u,
                          department_id: u.department_id || '',
                          manager_user_id: u.manager_user_id || '',
                          location_id: u.location_id || '',
                          access_expires_at: u.access_expires_at ? u.access_expires_at.slice(0, 16) : '',
                        })}>Edit</button>
                        <button type="button" className="erp-btn" onClick={() => openPermissions(u)}>Permissions</button>
                        <select
                          aria-label={`Apply role template to ${u.full_name}`}
                          defaultValue=""
                          onChange={(e) => { applyTemplate(u.id, e.target.value); e.target.value = ''; }}
                          style={{ padding: '6px', borderRadius: '6px', border: '1px solid var(--border)' }}
                        >
                          <option value="">Apply template…</option>
                          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                        {u.status === 'active' ? (
                          <button type="button" className="erp-btn erp-btn-danger" onClick={() => changeStatus(u, 'suspended')}>Suspend</button>
                        ) : (
                          <button type="button" className="erp-btn" onClick={() => changeStatus(u, 'active')}>Reactivate</button>
                        )}
                      </>
                    )}
                    {hasPermission('sys_users', 'administer') && (
                      <button type="button" className="erp-btn" onClick={() => { setResetUser(u); setResetPasswordVal(''); }}>Reset PW</button>
                    )}
                    {user?.is_super_admin && hasPermission('sys_users', 'administer') && Number(u.id) !== Number(user?.id) && (
                      <button type="button" className="erp-btn erp-btn-danger" onClick={() => { setDeleteUserTarget(u); setDeleteReason(''); }}>Delete</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '0.84rem' }}>
        <span>Showing page {filters.page} of {totalPages} ({total} total users)</span>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="erp-btn" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>Previous</button>
          <button type="button" className="erp-btn" disabled={filters.page >= totalPages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>Next</button>
        </div>
      </div>

      {createOpen && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Create ERP Staff User">
          <div className="erp-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h2 style={{ margin: 0 }}>Create Staff User</h2>
              <button type="button" className="erp-btn" onClick={() => setCreateOpen(false)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleCreateUser}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div className="erp-field"><label>Full Name *</label><input required value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></div>
                <div className="erp-field"><label>Email *</label><input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                <div className="erp-field"><label>Initial Password (min 10) *</label><input type="password" minLength={10} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
                <div className="erp-field"><label>Staff Number</label><input value={form.staff_number} onChange={(e) => setForm({ ...form, staff_number: e.target.value })} placeholder="CGP-002" /></div>
                <div className="erp-field"><label>Job Title</label><input value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} /></div>
                <div className="erp-field">
                  <label>Department</label>
                  <select value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
                    <option value="">Select department…</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Location</label>
                  <select value={form.location_id} onChange={(e) => setForm({ ...form, location_id: e.target.value })}>
                    <option value="">Select location…</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Reporting Manager</label>
                  <select value={form.manager_user_id} onChange={(e) => setForm({ ...form, manager_user_id: e.target.value })}>
                    <option value="">None</option>
                    {allUsersForManager.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Role Template</label>
                  <select value={form.role_template_id} onChange={(e) => setForm({ ...form, role_template_id: e.target.value })}>
                    <option value="">Select template…</option>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </div>
                <div className="erp-field"><label>Temporary Access Expiry</label><input type="datetime-local" value={form.access_expires_at} onChange={(e) => setForm({ ...form, access_expires_at: e.target.value })} /></div>
              </div>
              <div style={{ display: 'flex', gap: '18px', margin: '10px 0 18px', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.88rem' }}>
                  <input type="checkbox" checked={form.require_2fa} onChange={(e) => setForm({ ...form, require_2fa: e.target.checked })} />
                  Enforce TOTP 2FA
                </label>
                <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.88rem' }}>
                  <input type="checkbox" checked={form.is_super_admin} onChange={(e) => setForm({ ...form, is_super_admin: e.target.checked, require_2fa: e.target.checked || form.require_2fa })} />
                  Super Administrator
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setCreateOpen(false)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Create User</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editUser && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit Staff User">
          <div className="erp-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Edit User: {editUser.email}</h2>
              <button type="button" className="erp-btn" onClick={() => setEditUser(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleEditSave}>
              <div className="erp-form-grid">
                <div className="erp-field"><label>Full Name *</label><input required value={editUser.full_name} onChange={(e) => setEditUser({ ...editUser, full_name: e.target.value })} /></div>
                <div className="erp-field"><label>Job Title</label><input value={editUser.job_title || ''} onChange={(e) => setEditUser({ ...editUser, job_title: e.target.value })} /></div>
                <div className="erp-field"><label>Phone</label><input value={editUser.phone || ''} onChange={(e) => setEditUser({ ...editUser, phone: e.target.value })} /></div>
                <div className="erp-field">
                  <label>Department</label>
                  <select value={editUser.department_id} onChange={(e) => setEditUser({ ...editUser, department_id: e.target.value })}>
                    <option value="">Unassigned</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Location</label>
                  <select value={editUser.location_id} onChange={(e) => setEditUser({ ...editUser, location_id: e.target.value })}>
                    <option value="">Unassigned</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Reporting Manager</label>
                  <select value={editUser.manager_user_id} onChange={(e) => setEditUser({ ...editUser, manager_user_id: e.target.value })}>
                    <option value="">None</option>
                    {allUsersForManager.filter((u) => u.id !== editUser.id).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                  </select>
                </div>
                <div className="erp-field"><label>Temporary Access Expiry</label><input type="datetime-local" value={editUser.access_expires_at} onChange={(e) => setEditUser({ ...editUser, access_expires_at: e.target.value })} /></div>
              </div>
              <div style={{ display: 'flex', gap: '16px', margin: '10px 0 14px', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                  <input type="checkbox" checked={Boolean(editUser.require_2fa)} onChange={(e) => setEditUser({ ...editUser, require_2fa: e.target.checked })} />
                  Enforce TOTP 2FA
                </label>
                <label style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                  <input type="checkbox" checked={Boolean(editUser.is_super_admin)} onChange={(e) => setEditUser({ ...editUser, is_super_admin: e.target.checked, require_2fa: e.target.checked || editUser.require_2fa })} />
                  Super Administrator
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setEditUser(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetUser && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Reset Password">
          <div className="erp-modal" style={{ maxWidth: '460px' }}>
            <h2 style={{ marginTop: 0 }}>Reset Password: {resetUser.full_name}</h2>
            <form onSubmit={handleResetPassword}>
              <div className="erp-field" style={{ marginBottom: '12px' }}>
                <label>New Password (min 10 chars) *</label>
                <input type="password" required minLength={10} value={resetPasswordVal} onChange={(e) => setResetPasswordVal(e.target.value)} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setResetUser(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Reset Password</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {activityModal && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="User Activity History">
          <div className="erp-modal" style={{ maxWidth: '820px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Activity Log: {activityModal.user?.full_name}</h2>
              <button type="button" className="erp-btn" onClick={() => setActivityModal(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <div className="erp-table-wrap" style={{ maxHeight: '380px', overflowY: 'auto' }}>
              <table className="erp-table">
                <thead>
                  <tr><th>Time</th><th>Module</th><th>Action</th><th>Record</th><th>IP</th></tr>
                </thead>
                <tbody>
                  {activityModal.logs?.length ? activityModal.logs.map((l) => (
                    <tr key={l.id}>
                      <td>{new Date(l.created_at).toLocaleString()}</td>
                      <td>{l.module_section || l.module_code}</td>
                      <td>{l.action}</td>
                      <td>{l.record_number || l.record_type || '—'}</td>
                      <td>{l.ip_address || '—'}</td>
                    </tr>
                  )) : <tr><td colSpan={5}>No recorded activity for this account yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {permModalUser && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit Module Permissions">
          <div className="erp-modal" style={{ maxWidth: '920px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Permissions: {permModalUser.full_name}</h2>
              <button type="button" className="erp-btn" onClick={() => setPermModalUser(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <div className="erp-table-wrap" style={{ marginBottom: '16px' }}>
              <table className="erp-table">
                <thead>
                  <tr>
                    <th>Module</th>
                    <th>Scope</th>
                    <th>Granular Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {modules.map((m) => {
                    const draft = permDraft[m.code] || { actions: [], record_scope: 'own' };
                    const allowed = Array.isArray(m.available_actions) ? m.available_actions : ALL_ACTIONS;
                    return (
                      <tr key={m.code}>
                        <td>
                          <strong>{m.name}</strong>
                          <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{m.module_group} · <code>{m.code}</code>{!m.is_active && <span> · Inactive</span>}</div>
                        </td>
                        <td>
                          <select
                            value={draft.record_scope}
                            onChange={(e) => setPermDraft((p) => ({ ...p, [m.code]: { ...draft, record_scope: e.target.value } }))}
                            disabled={!m.is_active}
                            style={{ padding: '5px', borderRadius: '4px', border: '1px solid var(--border)' }}
                          >
                            {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                            {allowed.map((act) => (
                              <label key={act} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem' }}>
                                <input type="checkbox" checked={draft.actions.includes(act)} onChange={() => togglePermAction(m.code, act)} disabled={!m.is_active} />
                                {act}
                              </label>
                            ))}
                          </div>
                          {m.code === 'cms' && (m.sections || []).map((section) => {
                            const sectionDraft = draft.cms_sections?.[section.code] || { actions: [], record_scope: draft.record_scope };
                            return (
                              <fieldset key={section.code} style={{ marginTop: '12px', padding: '10px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                <legend style={{ padding: '0 5px', fontWeight: 600 }}>{section.name}</legend>
                                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                                  {allowed.map((act) => (
                                    <label key={act} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem' }}>
                                      <input type="checkbox" checked={sectionDraft.actions.includes(act)} onChange={() => toggleCmsSectionAction(section.code, act)} disabled={!m.is_active} />
                                      {act}
                                    </label>
                                  ))}
                                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem' }}>
                                    Scope
                                    <select value={sectionDraft.record_scope} onChange={(e) => changeCmsSectionScope(section.code, e.target.value)} disabled={!m.is_active}>
                                      {SCOPES.map((scope) => <option key={scope} value={scope}>{scope}</option>)}
                                    </select>
                                  </label>
                                </div>
                              </fieldset>
                            );
                          })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="erp-btn" onClick={() => setPermModalUser(null)}>Cancel</button>
              <button type="button" className="erp-btn erp-btn-primary" onClick={savePermissions}>Save Permissions</button>
            </div>
          </div>
        </div>
      )}

      {deleteUserTarget && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete User">
          <div className="erp-modal" style={{ maxWidth: '480px' }}>
            <h2 style={{ marginTop: 0 }}>Delete User: {deleteUserTarget.full_name}</h2>
            <p style={{ color: 'var(--ink-muted)' }}>
              This will permanently remove <strong>{deleteUserTarget.email}</strong> and all assigned permissions/sessions.
              Accounts that already hold historical financial or approval records cannot be permanently deleted and should be suspended or deactivated instead.
            </p>
            <form onSubmit={handleDeleteUser}>
              <div className="erp-field" style={{ marginBottom: '14px' }}>
                <label>Deletion Reason *</label>
                <input required value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} placeholder="e.g. Duplicate test account" />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setDeleteUserTarget(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-danger">Permanently Delete</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
