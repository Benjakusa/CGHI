import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

const SCOPES = ['own', 'team', 'project', 'department', 'all'];
const DEFAULT_ACTIONS = ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'publish', 'archive', 'cancel', 'export', 'administer'];

function toDraftMap(modules, perms = []) {
  const byMod = new Map(perms.map((p) => [p.module_code, p]));
  const draft = {};
  for (const mod of modules) {
    const existing = byMod.get(mod.code);
    draft[mod.code] = {
      actions: Array.isArray(existing?.actions) ? [...existing.actions] : [],
      record_scope: existing?.record_scope || 'own',
      cms_sections: Object.fromEntries((mod.sections || []).map((s) => [
        s.code,
        {
          actions: [...(existing?.cms_sections?.[s.code]?.actions || existing?.sections?.[s.code]?.actions || [])],
          record_scope: existing?.cms_sections?.[s.code]?.record_scope || existing?.sections?.[s.code]?.record_scope || existing?.record_scope || 'own',
        },
      ])),
    };
  }
  return draft;
}

export default function SystemRoles() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('sys_roles', 'edit');
  const canCreate = hasPermission('sys_roles', 'create');

  const [roles, setRoles] = useState([]);
  const [modules, setModules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [roleModal, setRoleModal] = useState(null);
  const [permDraft, setPermDraft] = useState({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [r, m] = await Promise.all([
        erpFetch('/api/erp/roles'),
        erpFetch('/api/erp/modules').catch(() => []),
      ]);
      setRoles(r);
      setModules(m);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  function openCreateRole() {
    setRoleModal({ isNew: true, code: '', name: '', description: '', require_2fa: false });
    setPermDraft(toDraftMap(modules, []));
  }

  function openEditRole(role) {
    setRoleModal({ isNew: false, id: role.id, code: role.code, name: role.name, description: role.description || '', require_2fa: Boolean(role.require_2fa) });
    setPermDraft(toDraftMap(modules, role.permissions || []));
  }

  async function cloneRole(role) {
    const newCode = `${role.code}_custom_${Date.now().toString().slice(-4)}`;
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/roles/${role.id}/clone`, {
        method: 'POST',
        body: { code: newCode, name: `${role.name} (Copy)` },
      });
      setNotice(`Cloned role template "${role.name}" to "${role.name} (Copy)".`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggle2fa(role) {
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/roles/${role.id}`, {
        method: 'PUT',
        body: { require_2fa: !role.require_2fa },
      });
      setNotice(`Updated 2FA enforcement policy for role template "${role.name}".`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  function toggleModAction(modCode, action) {
    setPermDraft((prev) => {
      const cur = prev[modCode] || { actions: [], record_scope: 'own', cms_sections: {} };
      const actions = cur.actions.includes(action) ? cur.actions.filter((a) => a !== action) : [...cur.actions, action];
      return { ...prev, [modCode]: { ...cur, actions } };
    });
  }

  function toggleCmsAction(secCode, action) {
    setPermDraft((prev) => {
      const cur = prev.cms || { actions: [], record_scope: 'own', cms_sections: {} };
      const sec = cur.cms_sections?.[secCode] || { actions: [], record_scope: cur.record_scope || 'own' };
      const actions = sec.actions.includes(action) ? sec.actions.filter((a) => a !== action) : [...sec.actions, action];
      const cmsSections = { ...cur.cms_sections, [secCode]: { ...sec, actions } };
      const anyView = Object.values(cmsSections).some((g) => g.actions.includes('view'));
      const modActions = anyView ? [...new Set([...cur.actions, 'view'])] : cur.actions.filter((a) => a !== 'view');
      return { ...prev, cms: { ...cur, actions: modActions, cms_sections: cmsSections } };
    });
  }

  async function saveRole(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    const permissions = Object.entries(permDraft)
      .filter(([, v]) => v.actions.length > 0)
      .map(([module_code, v]) => ({
        module_code,
        actions: v.actions,
        record_scope: v.record_scope,
        ...(module_code === 'cms' ? { cms_sections: v.cms_sections } : {}),
      }));
    try {
      if (roleModal.isNew) {
        await erpFetch('/api/erp/roles', {
          method: 'POST',
          body: {
            code: roleModal.code,
            name: roleModal.name,
            description: roleModal.description,
            require_2fa: roleModal.require_2fa,
            permissions,
          },
        });
        setNotice(`Created role template "${roleModal.name}".`);
      } else {
        await erpFetch(`/api/erp/roles/${roleModal.id}`, {
          method: 'PUT',
          body: {
            name: roleModal.name,
            description: roleModal.description,
            require_2fa: roleModal.require_2fa,
            permissions,
          },
        });
        setNotice(`Updated role template "${roleModal.name}". Existing user grants remain untouched until explicitly applied.`);
      }
      setRoleModal(null);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout
      title="Roles & Permissions"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'System' }, { label: 'Roles & Permissions' }]}
      actions={canCreate && <button type="button" className="erp-btn erp-btn-primary" onClick={openCreateRole}>+ Create Role Template</button>}
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert erp-alert-success">{notice}</div>}

      <div className="erp-alert erp-alert-info">
        Role templates store reusable baseline module permissions and record scopes. Editing or cloning a template never silently alters existing staff permissions until explicitly applied in User Management.
      </div>

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Role Template</th>
              <th>Module Grants</th>
              <th>2FA Required</th>
              <th>Type</th>
              {(canEdit || canCreate) && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5}>Loading role templates…</td></tr>
            ) : roles.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.name}</strong>{' '}
                  <code style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{r.code}</code>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', marginTop: '3px' }}>{r.description}</div>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', maxWidth: '420px' }}>
                    {(r.permissions || []).map((p) => (
                      <span key={p.module_code} className="erp-tag" title={`${p.record_scope}: ${p.actions.join(', ')}`}>
                        {p.module_code} ({p.record_scope})
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <span className={`erp-tag${r.require_2fa ? ' erp-tag-ok' : ''}`}>{r.require_2fa ? 'Mandatory' : 'Optional'}</span>
                </td>
                <td>{r.is_system ? 'System' : 'Custom'}</td>
                {(canEdit || canCreate) && (
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {canEdit && (
                        <>
                          <button type="button" className="erp-btn" onClick={() => openEditRole(r)}>Edit Permissions</button>
                          <button type="button" className="erp-btn" disabled={r.code === 'super_admin'} onClick={() => toggle2fa(r)}>
                            {r.require_2fa ? 'Relax 2FA' : 'Require 2FA'}
                          </button>
                        </>
                      )}
                      {canCreate && (
                        <button type="button" className="erp-btn" onClick={() => cloneRole(r)}>Clone</button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {roleModal && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Role Template Editor">
          <div className="erp-modal" style={{ maxWidth: '940px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>{roleModal.isNew ? 'Create Role Template' : `Edit Role: ${roleModal.name}`}</h2>
              <button type="button" className="erp-btn" onClick={() => setRoleModal(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <form onSubmit={saveRole}>
              <div className="erp-form-grid">
                <div className="erp-field">
                  <label>Role Code *</label>
                  <input required disabled={!roleModal.isNew} value={roleModal.code} onChange={(e) => setRoleModal((p) => ({ ...p, code: e.target.value }))} placeholder="grants_officer" />
                </div>
                <div className="erp-field">
                  <label>Role Name *</label>
                  <input required value={roleModal.name} onChange={(e) => setRoleModal((p) => ({ ...p, name: e.target.value }))} />
                </div>
                <div className="erp-field" style={{ gridColumn: '1 / -1' }}>
                  <label>Description</label>
                  <input value={roleModal.description} onChange={(e) => setRoleModal((p) => ({ ...p, description: e.target.value }))} />
                </div>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', margin: '8px 0 12px', fontSize: '0.88rem' }}>
                <input type="checkbox" checked={roleModal.require_2fa} onChange={(e) => setRoleModal((p) => ({ ...p, require_2fa: e.target.checked }))} />
                Require TOTP Two-Factor Authentication
              </label>

              <div className="erp-table-wrap" style={{ maxHeight: '360px', overflowY: 'auto', marginBottom: '14px' }}>
                <table className="erp-table">
                  <thead>
                    <tr><th>Module</th><th>Record Scope</th><th>Granular Actions</th></tr>
                  </thead>
                  <tbody>
                    {modules.filter((m) => m.is_active).map((m) => {
                      const draft = permDraft[m.code] || { actions: [], record_scope: 'own', cms_sections: {} };
                      const allowed = Array.isArray(m.available_actions) ? m.available_actions : DEFAULT_ACTIONS;
                      return (
                        <tr key={m.code}>
                          <td><strong>{m.name}</strong><div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>{m.code}</div></td>
                          <td>
                            <select
                              value={draft.record_scope}
                              onChange={(e) => setPermDraft((p) => ({ ...p, [m.code]: { ...draft, record_scope: e.target.value } }))}
                            >
                              {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              {allowed.map((act) => (
                                <label key={act} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.78rem' }}>
                                  <input type="checkbox" checked={draft.actions.includes(act)} onChange={() => toggleModAction(m.code, act)} />
                                  {act}
                                </label>
                              ))}
                            </div>
                            {m.code === 'cms' && (m.sections || []).map((sec) => {
                              const secDraft = draft.cms_sections?.[sec.code] || { actions: [], record_scope: draft.record_scope };
                              return (
                                <fieldset key={sec.code} style={{ marginTop: '8px', padding: '8px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                  <legend style={{ fontWeight: 600, fontSize: '0.78rem' }}>{sec.name}</legend>
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                    {allowed.map((act) => (
                                      <label key={act} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.75rem' }}>
                                        <input type="checkbox" checked={secDraft.actions.includes(act)} onChange={() => toggleCmsAction(sec.code, act)} />
                                        {act}
                                      </label>
                                    ))}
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
                <button type="button" className="erp-btn" onClick={() => setRoleModal(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Role Template</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
