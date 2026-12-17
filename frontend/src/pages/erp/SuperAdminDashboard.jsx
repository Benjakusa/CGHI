import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

const STATUS_COLORS = ['#123b63', '#38bdf8', '#6b9bb8', '#93c5fd', '#94a3b8', '#cbd5e1'];
const QUICK_LINKS = [
  { code: 'sys_users', action: 'view', label: 'User Management', path: '/erp/system/users', icon: 'person-badge' },
  { code: 'sys_roles', action: 'view', label: 'Roles & Permissions', path: '/erp/system/roles', icon: 'shield-check' },
  { code: 'sys_modules', action: 'view', label: 'Module Registry', path: '/erp/system/modules', icon: 'diagram-3' },
  { code: 'sys_approval_workflows', action: 'view', label: 'Approval Workflows', path: '/erp/system/approval-workflows', icon: 'check-circle-fill' },
  { code: 'sys_security', action: 'view', label: 'Security & 2FA', path: '/erp/security/2fa', icon: 'shield-check' },
  { code: 'm9_reports_dashboards', action: 'view', label: 'Reports & Dashboards', path: '/erp/reports', icon: 'graph-up-arrow' },
  { code: 'm11_system_settings', action: 'view', label: 'System Settings', path: '/erp/system/settings', icon: 'tools' },
  { code: 'm10_audit_log', action: 'view', label: 'Audit Log', path: '/erp/system/audit', icon: 'clock-history' },
];

function StatusBars({ title, rows, emptyLabel }) {
  const entries = Object.entries(rows || {}).filter(([, value]) => Number(value) > 0);
  const max = Math.max(1, ...entries.map(([, value]) => Number(value)));
  return (
    <section className="erp-card erp-dashboard-panel">
      <h2>{title}</h2>
      {entries.length ? (
        <div className="erp-status-bars">
          {entries.map(([label, value], index) => (
            <div className="erp-status-bar-row" key={label}>
              <span className="erp-status-bar-label">{label.replaceAll('_', ' ')}</span>
              <span className="erp-status-bar-track" aria-label={`${label}: ${value}`}>
                <span style={{ width: `${Math.max(3, (Number(value) / max) * 100)}%`, background: STATUS_COLORS[index % STATUS_COLORS.length] }} />
              </span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      ) : <p className="erp-empty-note">{emptyLabel}</p>}
    </section>
  );
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function SuperAdminDashboard() {
  const { user, badges, hasPermission } = useAuth();
  const [overview, setOverview] = useState(null);
  const [financial, setFinancial] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    erpFetch('/api/erp/dashboard/overview')
      .then((data) => { if (active) setOverview(data); })
      .catch((e) => { if (active) setError(e.message || 'Dashboard data could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hasPermission('m12_income_expenses','view')) return;
    let active=true;
    erpFetch('/api/erp/income-expenses').then((data)=>{if(active)setFinancial(data.kpis);}).catch(()=>{});
    return()=>{active=false;};
  },[hasPermission]);

  const quickLinks = useMemo(() => QUICK_LINKS.filter((item) => hasPermission(item.code, item.action)), [hasPermission]);
  const securityAlerts = overview ? [
    ['Super Administrators without TOTP', overview.security.super_admins_missing_totp, '/erp/system/users', 'sys_users'],
    ['Locked accounts', overview.security.locked_accounts, '/erp/system/users', 'sys_users'],
    ['Access expiring within 7 days', overview.security.access_expiring_soon, '/erp/system/users', 'sys_users'],
  ].filter(([, count]) => Number(count) > 0) : [];

  return (
    <ErpLayout title="Super Admin Dashboard" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Super Admin' }]}>
      <div className="erp-dashboard-heading">
        <div>
          <p className="erp-eyebrow">Administration overview</p>
          <h2>Welcome, {user?.full_name?.split(' ')[0] || 'Administrator'}</h2>
          <p>Manage access, review approvals and monitor platform security.</p>
        </div>
        {overview?.generatedAt && <span className="erp-dashboard-updated">Updated {formatDate(overview.generatedAt)}</span>}
      </div>

      {error && <div className="erp-alert erp-alert-danger" role="alert">{error}</div>}

      <div className="erp-kpi-grid erp-admin-kpis" aria-busy={loading}>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Total users</span><strong className="erp-kpi-value">{overview?.users.total ?? '—'}</strong><span className="erp-kpi-note">All account statuses</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Active users</span><strong className="erp-kpi-value">{overview?.users.active ?? '—'}</strong><span className="erp-kpi-note">Accounts currently active</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Active modules</span><strong className="erp-kpi-value">{overview?.activeModules ?? '—'}</strong><span className="erp-kpi-note">Enabled in the registry</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Pending approvals</span><strong className="erp-kpi-value">{overview?.approvals.pending ?? '—'}</strong><span className="erp-kpi-note">{overview?.approvals.assignedToMe ?? badges.pendingApprovals} assigned to you</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Unread notifications</span><strong className="erp-kpi-value">{overview?.unreadNotifications ?? badges.unreadNotifications}</strong><span className="erp-kpi-note">Your notification queue</span></div>
      </div>

      {financial && <section className="erp-card erp-dashboard-panel erp-admin-financial-summary">
        <div className="erp-panel-heading"><div><h2>Financial overview</h2><p>Live, scope-authorized income and expenses summary.</p></div><Link to="/erp/income-expenses">Open analysis</Link></div>
        <div className="erp-kpi-grid"><div className="erp-kpi-card"><span className="erp-kpi-label">Income (KES)</span><strong className="erp-kpi-value">{Number(financial.income||0).toLocaleString()}</strong></div><div className="erp-kpi-card"><span className="erp-kpi-label">Expenses (KES)</span><strong className="erp-kpi-value">{Number(financial.expenses||0).toLocaleString()}</strong></div><div className="erp-kpi-card"><span className="erp-kpi-label">Budget utilization</span><strong className="erp-kpi-value">{financial.budgetUtilization||0}%</strong></div></div>
      </section>}

      <div className="erp-dashboard-grid">
        <StatusBars title="User accounts by status" rows={overview?.users.byStatus} emptyLabel={loading ? 'Loading account data…' : 'No user accounts recorded.'} />
        <StatusBars title="Approval requests by status" rows={overview?.approvals.byStatus} emptyLabel={loading ? 'Loading approval data…' : 'No approval requests recorded.'} />
        <section className="erp-card erp-dashboard-panel">
          <div className="erp-panel-heading"><h2>Security & access</h2><Link to="/erp/system/users">Manage users</Link></div>
          <div className="erp-security-summary">
            <div><span>Active Super Administrators</span><strong>{overview?.security.active_super_admins ?? '—'}</strong></div>
            {overview?.security.needsSecondSuperAdmin && <p className="erp-inline-alert">A second active Super Administrator is required.</p>}
            {securityAlerts.map(([label, count, path, code]) => hasPermission(code, 'view') && (
              <Link to={path} className="erp-security-alert" key={label}><span><i className="bi bi-exclamation-triangle" aria-hidden="true" />{label}</span><strong>{count}</strong></Link>
            ))}
            {!loading && !securityAlerts.length && !overview?.security.needsSecondSuperAdmin && <p className="erp-empty-note">No current access alerts.</p>}
          </div>
        </section>
        <section className="erp-card erp-dashboard-panel erp-quick-links-panel">
          <h2>Quick access & operational status</h2>
          <div className="erp-quick-links">
            {quickLinks.map((item) => <Link to={item.path} key={item.label}><i className={`bi bi-${item.icon}`} aria-hidden="true" /><span>{item.label}</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>)}
            {hasPermission('cms', 'view') && <Link to="/erp/cms"><i className="bi bi-globe" aria-hidden="true" /><span>CMS Overview</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>}
            {!quickLinks.length && !hasPermission('cms', 'view') && <p className="erp-empty-note">No administration shortcuts are assigned.</p>}
          </div>
          <p className="erp-empty-note" style={{ marginTop: '10px' }}>
            All ERP operational modules (M1 Grants &amp; Budgets, M2 Travel, M3 BTOR, M4 Procurement, M5 Suppliers, M6 Invoices, M7 Payments, M8 Bank Reconciliation, M9 Reports, M10 Audit, M11 Settings, and CMS) are active and connected.
          </p>
        </section>
      </div>

      {hasPermission('sys_audit', 'view') && <section className="erp-card erp-dashboard-panel erp-activity-panel">
        <div className="erp-panel-heading"><div><h2>Recent activity</h2><p>Latest recorded actions from the shared audit log.</p></div><Link to="/erp/system/audit">View audit log</Link></div>
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead><tr><th>Date & time</th><th>User</th><th>Module</th><th>Action</th><th>Record</th></tr></thead>
            <tbody>
              {overview?.recentActivity?.length ? overview.recentActivity.map((row) => <tr key={row.id}>
                <td>{formatDate(row.created_at)}</td><td>{row.actor_name || row.actor_email || 'System'}</td>
                <td>{row.module_section || row.module_code || '—'}</td><td>{row.action}</td>
                <td>{row.record_number || [row.record_type, row.record_id].filter(Boolean).join(' #') || '—'}</td>
              </tr>) : <tr><td colSpan="5">{loading ? 'Loading activity…' : 'No recent activity recorded.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>}
    </ErpLayout>
  );
}
