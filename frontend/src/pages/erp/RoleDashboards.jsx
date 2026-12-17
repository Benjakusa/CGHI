import React from 'react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { erpFetch } from '../../lib/erpApi';

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function NotificationsPanel({ notifications = [] }) {
  return (
    <section className="erp-card erp-dashboard-panel">
      <div className="erp-panel-heading">
        <div>
          <h2>Notifications</h2>
          <p>Latest workflow and system alerts for your account.</p>
        </div>
        <Link to="/erp/notifications">Open inbox</Link>
      </div>
      {notifications.length ? (
        <div className="erp-quick-links">
          {notifications.map((n) => (
            <Link to={n.action_url || '/erp/notifications'} key={n.id}>
              <i className={`bi ${n.is_read ? 'bi-envelope-open' : 'bi-envelope-fill'}`} aria-hidden="true" />
              <span>
                <strong>{n.title}</strong>
                <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--ink-muted)' }}>{n.message}</span>
              </span>
              <span className="erp-tag">{n.is_read ? 'Read' : 'New'}</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="erp-empty-note">No notifications yet.</p>
      )}
    </section>
  );
}

function ApprovalTasksPanel({ assignedApprovals = [], myRequests = [] }) {
  return (
    <section className="erp-card erp-dashboard-panel">
      <div className="erp-panel-heading">
        <div>
          <h2>Assigned Approvals & Requests</h2>
          <p>Real approval tasks assigned to you or submitted by you.</p>
        </div>
        <Link to="/erp/approvals">Approval queue</Link>
      </div>
      {assignedApprovals.length > 0 ? (
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr><th>Document</th><th>Requester</th><th>Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              {assignedApprovals.map((a) => (
                <tr key={a.id}>
                  <td><strong>{a.document_number}</strong><div style={{ fontSize: '11.5px', color: 'var(--ink-muted)' }}>{a.document_title}</div></td>
                  <td>{a.requester_name}</td>
                  <td>{a.amount != null ? `${a.currency} ${Number(a.amount).toLocaleString()}` : '—'}</td>
                  <td><span className="erp-tag">{a.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : myRequests.length > 0 ? (
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr><th>My Request</th><th>Type</th><th>Submitted</th><th>Status</th></tr>
            </thead>
            <tbody>
              {myRequests.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.document_number}</strong> · {r.document_title}</td>
                  <td>{r.document_type}</td>
                  <td>{formatDate(r.submitted_at)}</td>
                  <td><span className="erp-tag">{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="erp-empty-note">No pending approval tasks or submitted requests recorded.</p>
      )}
    </section>
  );
}

function OperationalOverviewPanel({ operationalSummary = {} }) {
  const { hasPermission } = useAuth();
  const canSeeIncome = hasPermission('m12_income_expenses', 'view');
  const canSeePayroll = hasPermission('future_payroll', 'view') && hasPermission('future_payroll', 'create');
  const [financial,setFinancial]=useState(null);
  const [payroll,setPayroll]=useState(null);
  useEffect(()=>{let active=true;if(canSeeIncome)erpFetch('/api/erp/income-expenses').then(x=>{if(active)setFinancial(x.kpis)}).catch(()=>{});if(canSeePayroll)erpFetch('/api/erp/payroll/runs').then(x=>{if(active)setPayroll(x.summary)}).catch(()=>{});return()=>{active=false};},[canSeeIncome,canSeePayroll]);
  const cards = [];
  if (operationalSummary.grants && hasPermission('m1_grants_projects_budgets', 'view')) {
    cards.push({
      to: '/erp/grants',
      icon: 'cash-stack',
      title: 'Grants, Projects & Budgets',
      meta: `${operationalSummary.grants.activeProjects} active projects · Available budget: ${operationalSummary.grants.availableBudget.toLocaleString()}`,
    });
  }
  if (operationalSummary.travel && (hasPermission('m2_travel_requisitions', 'view') || hasPermission('m3_btor', 'view'))) {
    cards.push({
      to: '/erp/travel',
      icon: 'geo-alt',
      title: 'Travel & BTOR Compliance',
      meta: `${operationalSummary.travel.activeTrips} active trips · ${operationalSummary.travel.btorsDue} BTORs due · Advances: ${operationalSummary.travel.outstandingAdvances.toLocaleString()}`,
    });
  }
  if (operationalSummary.procurement && (hasPermission('m4_procurement', 'view') || hasPermission('m5_suppliers', 'view'))) {
    cards.push({
      to: '/erp/procurement',
      icon: 'clipboard-data',
      title: 'Procurement & Suppliers',
      meta: `${operationalSummary.procurement.openPOs} open POs · ${operationalSummary.procurement.approvedSuppliers} approved suppliers`,
    });
  }
  if (operationalSummary.finance && (hasPermission('m6_invoices', 'view') || hasPermission('m7_payments', 'view') || hasPermission('m8_bank_reconciliation', 'view'))) {
    cards.push({
      to: '/erp/invoices',
      icon: 'bank',
      title: 'Invoices, Payments & Bank Rec',
      meta: `Unpaid AP: ${operationalSummary.finance.payablesUnpaid.toLocaleString()} · Ready to pay: ${operationalSummary.finance.paymentsReady} · Unreconciled: ${operationalSummary.finance.unreconciledLines}`,
    });
  }
  if (canSeeIncome && financial) cards.push({to:'/erp/income-expenses',icon:'graph-up-arrow',title:'Income & Expenses',meta:`Income: ${Number(financial.income||0).toLocaleString()} · Expenses: ${Number(financial.expenses||0).toLocaleString()} · Budget use: ${financial.budgetUtilization||0}%`});
  if (canSeePayroll && payroll) cards.push({to:'/erp/payroll',icon:'people-fill',title:'Payroll',meta:`${payroll.pending_approval||0} pending approval · ${payroll.paid||0} paid run(s)`});
  if (!cards.length) return null;
  return (
    <section className="erp-card erp-dashboard-panel">
      <div className="erp-panel-heading">
        <div>
          <h2>Operational &amp; Financial Status</h2>
          <p>Live summary across your authorized ERP modules.</p>
        </div>
      </div>
      <div className="erp-quick-links">
        {cards.map((c) => (
          <Link to={c.to} key={c.to}>
            <i className={`bi bi-${c.icon}`} aria-hidden="true" />
            <span>
              <strong>{c.title}</strong>
              <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--ink-muted)' }}>{c.meta}</span>
            </span>
            <i className="bi bi-box-arrow-up-right" aria-hidden="true" />
          </Link>
        ))}
      </div>
    </section>
  );
}

function RecentActivityTable({ rows = [], auditLink = null }) {
  return (
    <section className="erp-card erp-dashboard-panel erp-activity-panel">
      <div className="erp-panel-heading">
        <div>
          <h2>Recent Activity (Scope-Filtered)</h2>
          <p>Authorized activity events from the shared immutable audit log.</p>
        </div>
        {auditLink && <Link to={auditLink}>Open Audit Log</Link>}
      </div>
      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr><th>Date & time</th><th>Actor</th><th>Module</th><th>Action</th><th>Record</th></tr>
          </thead>
          <tbody>
            {rows.length ? rows.map((r) => (
              <tr key={r.id}>
                <td>{formatDate(r.created_at)}</td>
                <td>{r.actor_name || r.actor_email || 'System'}</td>
                <td>{r.module_section || r.module_code || '—'}</td>
                <td>{r.action}</td>
                <td>{r.record_number || [r.record_type, r.record_id].filter(Boolean).join(' #') || '—'}</td>
              </tr>
            )) : (
              <tr><td colSpan="5">No recorded activity within your authorized scope yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function RoleDashboardContent({ data }) {
  const { hasPermission } = useAuth();
  if (!data) return null;
  const {
    profileType,
    user,
    unreadNotifications,
    recentNotifications,
    assignedApprovals,
    myRequests,
    ownDocumentsCount,
    recentActivity,
    accessibleModules,
    operationalSummary = {},
    approvalStats,
    cmsSummary,
    auditorSummary,
  } = data;

  const headings = {
    executive: ['Executive & Management Dashboard', 'Grants, organizational oversight, reports and assigned executive approvals.'],
    finance: ['Finance Operations Dashboard', 'Invoices, payments, bank reconciliation, grants & budgets, and financial approvals.'],
    project_manager: ['Project Manager Dashboard', 'Assigned project budgets, travel authorizations, BTOR compliance and procurement.'],
    procurement: ['Procurement Operations Dashboard', 'Requisitions, quotations, purchase orders, GRNs and verified suppliers.'],
    auditor: ['Auditor Oversight Dashboard', 'Read-only access to the immutable audit trail, access compliance and reports.'],
    cms_editor: ['CMS Content Management Dashboard', 'Manage public website stories, heroes, partners, resources and recruitment.'],
    staff: ['Staff Workspace Dashboard', 'Your travel requests, BTORs, notifications, documents and assigned tasks.'],
  };

  const [headingTitle, headingSubtitle] = headings[profileType] || headings.staff;
  const canReports = hasPermission('m9_reports_dashboards', 'view');
  const canAudit = hasPermission('m10_audit_log', 'view');

  return (
    <>
      <div className="erp-dashboard-heading">
        <div>
          <p className="erp-eyebrow">{user.role_template_name || profileType.replaceAll('_', ' ')}</p>
          <h2>{headingTitle}</h2>
          <p>{headingSubtitle} · Department: {user.department_name || 'Unassigned'}</p>
        </div>
        <span className="erp-dashboard-updated">Updated {formatDate(data.generatedAt)}</span>
      </div>

      {/* Role-appropriate real KPI strip */}
      <div className="erp-kpi-grid erp-admin-kpis">
        {profileType === 'auditor' ? (
          <>
            <Link to="/erp/system/audit" className="erp-kpi-card">
              <span className="erp-kpi-label">Total audit events</span>
              <strong className="erp-kpi-value">{auditorSummary?.totalAudit ?? 0}</strong>
              <span className="erp-kpi-note">Immutable audit records</span>
            </Link>
            <Link to="/erp/system/audit" className="erp-kpi-card">
              <span className="erp-kpi-label">Events (last 24h)</span>
              <strong className="erp-kpi-value">{auditorSummary?.last24h ?? 0}</strong>
              <span className="erp-kpi-note">Recent system activity</span>
            </Link>
          </>
        ) : (
          <Link to="/erp/approvals" className="erp-kpi-card">
            <span className="erp-kpi-label">Assigned to me</span>
            <strong className="erp-kpi-value">{assignedApprovals.length}</strong>
            <span className="erp-kpi-note">Pending your approval</span>
          </Link>
        )}

        <Link to="/erp/notifications" className="erp-kpi-card">
          <span className="erp-kpi-label">Unread notifications</span>
          <strong className="erp-kpi-value">{unreadNotifications}</strong>
          <span className="erp-kpi-note">Personal inbox alerts</span>
        </Link>

        {approvalStats && (
          <Link to={canReports ? '/erp/reports' : '/erp/approvals'} className="erp-kpi-card">
            <span className="erp-kpi-label">Workflow approvals</span>
            <strong className="erp-kpi-value">{(approvalStats.pending || 0) + (approvalStats.approved || 0)}</strong>
            <span className="erp-kpi-note">{approvalStats.pending || 0} pending · {approvalStats.approved || 0} approved</span>
          </Link>
        )}

        <div className="erp-kpi-card">
          <span className="erp-kpi-label">Authorized modules</span>
          <strong className="erp-kpi-value">{accessibleModules.length}</strong>
          <span className="erp-kpi-note">{ownDocumentsCount} uploaded documents</span>
        </div>

        <Link to="/erp/account/profile" className="erp-kpi-card">
          <span className="erp-kpi-label">2FA protection</span>
          <strong className="erp-kpi-value is-text">{user.totp_enabled ? 'Enabled (TOTP)' : 'Not Enrolled'}</strong>
          <span className="erp-kpi-note">Account & security profile</span>
        </Link>
      </div>

      {/* Role-specific real data grid */}
      <div className="erp-dashboard-grid">
        {profileType === 'auditor' ? (
          <section className="erp-card erp-dashboard-panel">
            <div className="erp-panel-heading">
              <div>
                <h2>Audit Volume by Module</h2>
                <p>Read-only aggregation from live audit trail records.</p>
              </div>
              <Link to="/erp/reports">Open Reports</Link>
            </div>
            {auditorSummary?.byModule?.length ? (
              <div className="erp-status-bars">
                {auditorSummary.byModule.map((row) => {
                  const max = Math.max(1, auditorSummary.byModule[0]?.count || 1);
                  return (
                    <div className="erp-status-bar-row" key={row.module_code}>
                      <span className="erp-status-bar-label">{row.module_code}</span>
                      <span className="erp-status-bar-track">
                        <span style={{ width: `${Math.max(4, (row.count / max) * 100)}%`, background: '#123b63' }} />
                      </span>
                      <strong>{row.count}</strong>
                    </div>
                  );
                })}
              </div>
            ) : <p className="erp-empty-note">No audit events recorded yet.</p>}
          </section>
        ) : (
          <ApprovalTasksPanel assignedApprovals={assignedApprovals} myRequests={myRequests} />
        )}

        <NotificationsPanel notifications={recentNotifications} />

        {cmsSummary && (
          <section className="erp-card erp-dashboard-panel">
            <div className="erp-panel-heading">
              <div>
                <h2>CMS Publication Status</h2>
                <p>Live counts across public website sections.</p>
              </div>
              <Link to="/erp/cms">CMS Overview</Link>
            </div>
            <div className="erp-quick-links">
              <Link to="/erp/cms/news"><i className="bi bi-newspaper" aria-hidden="true" /><span>News & Insights ({cmsSummary.news.published} published / {cmsSummary.news.total})</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
              <Link to="/erp/cms/heroes"><i className="bi bi-images" aria-hidden="true" /><span>Homepage Heroes ({cmsSummary.heroes.published} / {cmsSummary.heroes.total})</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
              <Link to="/erp/cms/job-adverts"><i className="bi bi-briefcase" aria-hidden="true" /><span>Job Adverts ({cmsSummary.jobs.published} open / {cmsSummary.jobs.total})</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
              <Link to="/erp/cms/careers-jobs"><i className="bi bi-inbox" aria-hidden="true" /><span>Careers / Jobs ({cmsSummary.applications} applications · {cmsSummary.enquiries.unread} unread)</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
            </div>
          </section>
        )}

        <OperationalOverviewPanel operationalSummary={operationalSummary} />

        <section className="erp-card erp-dashboard-panel">
          <div className="erp-panel-heading">
            <div>
              <h2>Role Shortcuts</h2>
              <p>Quick navigation strictly filtered to your active permissions.</p>
            </div>
          </div>
          <div className="erp-quick-links">
            {canReports && (
              <Link to="/erp/reports"><i className="bi bi-graph-up-arrow" aria-hidden="true" /><span>Reports & Executive Dashboards</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
            )}
            {canAudit && (
              <Link to="/erp/system/audit"><i className="bi bi-clock-history" aria-hidden="true" /><span>Read-Only Audit Log Viewer</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
            )}
            {hasPermission('erp_documents', 'view') && (
              <Link to="/erp/documents"><i className="bi bi-file-earmark-text" aria-hidden="true" /><span>Private Documents ({ownDocumentsCount} uploaded)</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
            )}
            {hasPermission('erp_search', 'view') && (
              <Link to="/erp/search"><i className="bi bi-search" aria-hidden="true" /><span>Global Authorized Search</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
            )}
            <Link to="/erp/account/profile"><i className="bi bi-person" aria-hidden="true" /><span>My Profile & Account Settings</span><i className="bi bi-box-arrow-up-right" aria-hidden="true" /></Link>
          </div>
        </section>
      </div>

      <RecentActivityTable rows={recentActivity} auditLink={canAudit ? '/erp/system/audit' : null} />
    </>
  );
}
