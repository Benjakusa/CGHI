import React from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { useAuth } from '../../context/AuthContext';

export default function RegisteredModuleLanding({ moduleCode, moduleName, summary, pending = false }) {
  const { user, registryModules, hasPermission } = useAuth();
  const reg = registryModules.find((m) => m.code === moduleCode);
  const perm = user?.permissions?.[moduleCode];
  const actions = perm?.actions || [];
  const scope = perm?.record_scope || 'own';

  return (
    <ErpLayout
      title={moduleName}
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: moduleName }]}
    >
      <div className="erp-card" style={{ maxWidth: '780px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
          <div>
            <span className="erp-tag" style={{ marginRight: '8px' }}>{reg?.module_group || 'ERP'}</span>
            {pending && <span className="erp-pending-badge">Pending Implementation</span>}
          </div>
          <code style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>{moduleCode}</code>
        </div>
        <h2 style={{ marginTop: 0 }}>{moduleName} — {pending ? 'Pending Functional Delivery' : 'Module Registered'}</h2>
        <p style={{ color: 'var(--ink-muted)' }}>
          {summary || reg?.description || 'This ERP operational module is registered with active RBAC permissions and backend scope rules.'}
        </p>

        {pending && (
          <div className="erp-alert erp-alert-warn" style={{ marginBottom: '14px' }}>
            <strong>Status: Pending</strong> — Transactional forms, ledgers, and workflows for <strong>{moduleName}</strong> belong to the upcoming approved operational module phases. No placeholder balances or simulated transactions are shown.
          </div>
        )}

        <div className="erp-alert erp-alert-info">
          Your current permissions for this module: <strong>{actions.length ? actions.join(', ') : 'none'}</strong> (Scope: <strong>{scope}</strong>).
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
          <Link to="/erp" className="erp-btn erp-btn-secondary">Back to Dashboard</Link>
          {hasPermission('erp_approvals', 'view') && (
            <Link to="/erp/approvals" className="erp-btn erp-btn-secondary">Approvals Queue</Link>
          )}
          {hasPermission('erp_documents', 'view') && (
            <Link to="/erp/documents" className="erp-btn erp-btn-secondary">Private Documents</Link>
          )}
          {hasPermission('m9_reports_dashboards', 'view') && (
            <Link to="/erp/reports" className="erp-btn erp-btn-secondary">Reports</Link>
          )}
        </div>
      </div>
    </ErpLayout>
  );
}
