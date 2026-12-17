import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function SystemModules() {
  const { hasPermission, refreshBootstrap } = useAuth();
  const [modules, setModules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setModules(await erpFetch('/api/erp/modules'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleModule(mod) {
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/modules/${mod.code}`, {
        method: 'PUT',
        body: { is_active: !mod.is_active },
      });
      setNotice(`Module "${mod.name}" ${!mod.is_active ? 'activated' : 'deactivated'}. Operational navigation updated.`);
      await Promise.all([load(), refreshBootstrap()]);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout title="Centralized Module Registry" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'System' }, { label: 'Modules' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert erp-alert-success">{notice}</div>}

      <div className="erp-alert erp-alert-info">
        Every ERP, CMS, and System module is registered here. Deactivated modules immediately disappear from operational navigation for all users while keeping future extension points registered until approved.
      </div>

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Module</th>
              <th>Group &amp; Route</th>
              <th>Dependencies</th>
              <th>Available Actions</th>
              <th>Status</th>
              {hasPermission('sys_modules', 'edit') && <th>Toggle</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6}>Loading module registry…</td></tr>
            ) : modules.map((m) => (
              <tr key={m.code}>
                <td>
                  <strong>{m.name}</strong>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{m.description}</div>
                  {m.code === 'cms' && Array.isArray(m.sections) && m.sections.length > 0 && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', marginTop: '4px' }}>
                      Sections: {m.sections.map((section) => section.name).join(' · ')}
                    </div>
                  )}
                </td>
                <td>
                  <span className="erp-tag">{m.module_group}</span>
                  <div style={{ fontSize: '0.75rem', fontFamily: 'var(--mono)', marginTop: '4px' }}>{m.route_path}</div>
                </td>
                <td style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  {Array.isArray(m.dependencies) && m.dependencies.length ? m.dependencies.join(', ') : 'None'}
                </td>
                <td style={{ fontSize: '0.78rem', maxWidth: '240px' }}>
                  {(m.available_actions || []).join(', ')}
                </td>
                <td>
                  <span className={`erp-tag${m.is_active ? ' erp-tag-ok' : ''}`}>{m.is_active ? 'Active' : 'Inactive'}</span>
                </td>
                {hasPermission('sys_modules', 'edit') && (
                  <td>
                    <button
                      type="button"
                      className={`erp-btn${m.is_active ? '' : ' erp-btn-primary'}`}
                      onClick={() => toggleModule(m)}
                      disabled={m.code === 'sys_modules'}
                    >
                      {m.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ErpLayout>
  );
}
