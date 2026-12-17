import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { API_BASE, getToken, useAuth } from '../../context/AuthContext';
import { erpFetch } from '../../lib/erpApi';

export default function ErpReports() {
  const { hasPermission } = useAuth();
  const canExport = hasPermission('m9_reports_dashboards', 'export');

  const [reportType, setReportType] = useState('approvals_summary');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [status, setStatus] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ type: reportType });
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (status) params.set('status', status);
      const res = await erpFetch(`/api/erp/reports?${params.toString()}`);
      setReport(res);
    } catch (e) {
      setError(e.message || 'Could not generate report.');
    } finally {
      setLoading(false);
    }
  }, [reportType, dateFrom, dateTo, status]);

  useEffect(() => { loadReport(); }, [loadReport]);

  async function handleExportCsv() {
    const params = new URLSearchParams({ type: reportType });
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (status) params.set('status', status);
    const res = await fetch(`${API_BASE}/api/erp/reports/export?${params.toString()}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err.error || 'CSV export failed.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cgp-${reportType}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <ErpLayout
      title="Reports & Executive Dashboards"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Reports & Dashboards' }]}
      actions={canExport && (
        <button type="button" className="erp-btn erp-btn-primary" onClick={handleExportCsv}>
          <i className="bi bi-file-earmark-arrow-down" aria-hidden="true" /> Export CSV
        </button>
      )}
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}

      <div className="erp-card" style={{ marginBottom: '16px' }}>
        <div className="erp-form-grid">
          <div className="erp-field">
            <label>Report</label>
            <select value={reportType} onChange={(e) => setReportType(e.target.value)}>
              {(report?.availableReports || [
                { code: 'approvals_summary', label: 'Approval Requests & Turnaround' },
              ]).map((r) => (
                <option key={r.code} value={r.code}>{r.label}</option>
              ))}
            </select>
          </div>
          <div className="erp-field">
            <label>Status Filter</label>
            <input value={status} onChange={(e) => setStatus(e.target.value)} placeholder="e.g. pending, approved, active" />
          </div>
          <div className="erp-field">
            <label>From Date</label>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="erp-field">
            <label>To Date</label>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="erp-card" style={{ marginBottom: '16px' }}>
        <div className="erp-panel-heading">
          <div>
            <h2>{report?.title || 'Report Results'}</h2>
            <p>Live rows retrieved from authoritative database records ({report?.rows?.length ?? 0} row(s)).</p>
          </div>
        </div>
        {loading ? (
          <div>Generating report…</div>
        ) : (
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  {(report?.columns || []).map((c) => <th key={c}>{c.replaceAll('_', ' ')}</th>)}
                </tr>
              </thead>
              <tbody>
                {report?.rows?.length ? report.rows.map((row, idx) => (
                  <tr key={row.id || idx}>
                    {report.columns.map((c) => (
                      <td key={c}>
                        {typeof row[c] === 'boolean' ? (row[c] ? 'Yes' : 'No') : (row[c] ?? '—')}
                      </td>
                    ))}
                  </tr>
                )) : (
                  <tr><td colSpan={(report?.columns || []).length || 1}>No rows match the selected filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(report?.pendingFinancialReports || []).length > 0 && (
        <div className="erp-card">
          <h2 style={{ marginTop: 0 }}>Additional Reports</h2>
          <div className="erp-quick-links">
            {report.pendingFinancialReports.map((item) => (
              <div key={item.code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '6px', background: '#f5f8fb' }}>
                <span>{item.name}</span>
                <span className="erp-tag">{item.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
