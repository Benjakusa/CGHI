import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, fetchPrivateBlobUrl } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function SystemAudit() {
  const { hasPermission } = useAuth();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [moduleCode, setModuleCode] = useState('');
  const [registryModules, setRegistryModules] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (moduleCode) params.set('moduleCode', moduleCode);
      const data = await erpFetch(`/api/erp/audit?${params.toString()}`);
      setRows(data.rows || []);
      setTotal(data.total || 0);
    } catch (err) {
      setError(err.message);
    }
  }, [search, moduleCode]);

  useEffect(() => {
    erpFetch('/api/erp/audit/modules').then(setRegistryModules).catch(() => setRegistryModules([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleExport() {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (moduleCode) params.set('moduleCode', moduleCode);
      const url = await fetchPrivateBlobUrl(`/api/erp/audit/export?${params.toString()}`);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cgp-erp-audit-${Date.now()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout
      title="Audit Log Viewer (Read-Only)"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'System' }, { label: 'Audit Trail' }]}
      actions={
        hasPermission('sys_audit', 'export') && (
          <button type="button" className="erp-btn" onClick={handleExport}>
            <i className="bi bi-file-earmark-arrow-down" aria-hidden="true" /> Export CSV
          </button>
        )
      }
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      <div className="erp-card" style={{ marginBottom: '16px', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'end' }}>
        <div className="erp-field" style={{ marginBottom: 0, flex: '1 1 240px' }}>
          <label htmlFor="audit-search">Search actor, record number, or reason</label>
          <input id="audit-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" />
        </div>
        <div className="erp-field" style={{ marginBottom: 0, minWidth: '180px' }}>
          <label htmlFor="audit-mod">Module</label>
          <select id="audit-mod" value={moduleCode} onChange={(e) => setModuleCode(e.target.value)}>
            <option value="">All modules</option>
            {registryModules.map((module) => <option key={module.code} value={module.code}>{module.name}</option>)}
          </select>
        </div>
        <button type="button" className="erp-btn erp-btn-primary" onClick={load}>Filter ({total})</button>
      </div>

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Actor</th>
              <th>Module</th>
              <th>Action</th>
              <th>Record</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{new Date(r.created_at).toLocaleString()}</td>
                <td>{r.actor_email || 'system'}</td>
                <td><span className="erp-tag">{r.module_code}</span>{r.module_section && <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{r.module_section}</div>}</td>
                <td><code>{r.action}</code></td>
                <td>{r.record_type} #{r.record_number || r.record_id}</td>
                <td><button type="button" className="erp-btn" onClick={() => setSelected(r)}>Inspect</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Audit Event #{selected.id}</h2>
              <button type="button" className="erp-btn" onClick={() => setSelected(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <p style={{ fontSize: '0.85rem' }}>
              <strong>Actor:</strong> {selected.actor_name} ({selected.actor_email}) · <strong>IP:</strong> {selected.ip_address || '—'}
            </p>
            <h3 style={{ fontSize: '0.9rem' }}>Previous Values</h3>
            <pre style={{ background: '#f8fafc', padding: '10px', borderRadius: '6px', overflow: 'auto', fontSize: '0.78rem' }}>
              {JSON.stringify(selected.previous_values, null, 2)}
            </pre>
            <h3 style={{ fontSize: '0.9rem' }}>New Values</h3>
            <pre style={{ background: '#f8fafc', padding: '10px', borderRadius: '6px', overflow: 'auto', fontSize: '0.78rem' }}>
              {JSON.stringify(selected.new_values, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
