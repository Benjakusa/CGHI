import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function SystemSettings() {
  const { hasPermission } = useAuth();
  const [data, setData] = useState(null);
  const [workflows, setWorkflows] = useState([]);
  const [tab, setTab] = useState('financial');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [taxForm, setTaxForm] = useState({ code: '', name: '', tax_type: 'vat', rate_percent: '16', calculation_mode: 'exclusive', effective_from: '2026-07-01', is_confirmed: true });

  const canEdit = hasPermission('sys_settings', 'edit');

  const load = useCallback(async () => {
    try {
      const [s, wf] = await Promise.all([
        erpFetch('/api/erp/settings'),
        erpFetch('/api/erp/approvals/workflows'),
      ]);
      setData(s);
      setWorkflows(wf);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function confirmFinancialYear(fy) {
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/settings/financial-years/${fy.id}`, {
        method: 'PUT',
        body: { is_provisional: false },
      });
      setNotice(`Financial year ${fy.code} confirmed.`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function confirmTax(tax) {
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/settings/tax-rates/${tax.id}`, {
        method: 'PUT',
        body: { is_confirmed: true },
      });
      setNotice(`Tax rule ${tax.code} confirmed.`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function addTax(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await erpFetch('/api/erp/settings/tax-rates', {
        method: 'POST',
        body: { ...taxForm, rate_percent: Number(taxForm.rate_percent) },
      });
      setTaxForm({ code: '', name: '', tax_type: 'vat', rate_percent: '16', calculation_mode: 'exclusive', effective_from: '2026-07-01', is_confirmed: true });
      setNotice('Configurable tax rule added.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout title="System Settings & Kenya Financial Rules" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'System' }, { label: 'Settings' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert">{notice}</div>}

      <div className="erp-tabs">
        <button type="button" className={`erp-btn${tab === 'financial' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('financial')}>Kenya Tax, Currency & FY</button>
        <button type="button" className={`erp-btn${tab === 'workflows' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('workflows')}>Approval Workflows</button>
        <button type="button" className={`erp-btn${tab === 'sequences' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('sequences')}>Numbering & Organization</button>
      </div>

      {!data ? (
        <div className="erp-card">Loading system settings…</div>
      ) : tab === 'financial' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div className="erp-card">
            <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Financial Years (Provisional July–June Default)</h2>
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Name</th><th>Period</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {data.financialYears.map((fy) => (
                    <tr key={fy.id}>
                      <td><code>{fy.code}</code></td>
                      <td>{fy.name}</td>
                      <td>{String(fy.start_date).slice(0, 10)} → {String(fy.end_date).slice(0, 10)}</td>
                      <td>
                        <span className={`erp-tag${fy.is_provisional ? ' erp-tag-warn' : ' erp-tag-ok'}`}>
                          {fy.is_provisional ? 'Provisional (Pending CGP Confirmation)' : 'Confirmed'}
                        </span>
                      </td>
                      <td>
                        {canEdit && fy.is_provisional && (
                          <button type="button" className="erp-btn" onClick={() => confirmFinancialYear(fy)}>Confirm FY</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="erp-card">
            <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Configurable Kenya Tax Rules (VAT & WHT)</h2>
            <div className="erp-table-wrap" style={{ marginBottom: '16px' }}>
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Rate</th><th>Mode</th><th>Confirmation</th><th>Action</th></tr></thead>
                <tbody>
                  {data.taxRates.map((t) => (
                    <tr key={t.id}>
                      <td><code>{t.code}</code></td>
                      <td>{t.name}</td>
                      <td>{t.tax_type.toUpperCase()}</td>
                      <td>{t.rate_percent}%</td>
                      <td>{t.calculation_mode}</td>
                      <td><span className={`erp-tag${t.is_confirmed ? ' erp-tag-ok' : ' erp-tag-warn'}`}>{t.is_confirmed ? 'Confirmed' : 'Pending'}</span></td>
                      <td>{canEdit && !t.is_confirmed && <button type="button" className="erp-btn" onClick={() => confirmTax(t)}>Confirm</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {canEdit && (
              <form onSubmit={addTax} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', alignItems: 'end' }}>
                <div className="erp-field" style={{ marginBottom: 0 }}><label>Code</label><input required value={taxForm.code} onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value })} placeholder="KE-WHT-10" /></div>
                <div className="erp-field" style={{ marginBottom: 0 }}><label>Name</label><input required value={taxForm.name} onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })} /></div>
                <div className="erp-field" style={{ marginBottom: 0 }}>
                  <label>Type</label>
                  <select value={taxForm.tax_type} onChange={(e) => setTaxForm({ ...taxForm, tax_type: e.target.value })}>
                    <option value="vat">VAT</option>
                    <option value="wht">WHT</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="erp-field" style={{ marginBottom: 0 }}><label>Rate %</label><input type="number" step="0.01" required value={taxForm.rate_percent} onChange={(e) => setTaxForm({ ...taxForm, rate_percent: e.target.value })} /></div>
                <div className="erp-field" style={{ marginBottom: 0 }}>
                  <label>Mode</label>
                  <select value={taxForm.calculation_mode} onChange={(e) => setTaxForm({ ...taxForm, calculation_mode: e.target.value })}>
                    <option value="exclusive">Exclusive</option>
                    <option value="inclusive">Inclusive</option>
                  </select>
                </div>
                <button type="submit" className="erp-btn erp-btn-primary">Add Tax Rule</button>
              </form>
            )}
          </div>
        </div>
      ) : tab === 'workflows' ? (
        <div className="erp-card">
          <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Approval Workflows & Threshold Status</h2>
          <div className="erp-alert erp-alert-warn">
            Transactions are strictly blocked from bypassing approvals when a workflow is marked <strong>Pending Confirmation</strong> or has zero configured steps.
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead><tr><th>Code</th><th>Document Type</th><th>Name</th><th>Steps</th><th>Status</th></tr></thead>
              <tbody>
                {workflows.map((w) => (
                  <tr key={w.id}>
                    <td><code>{w.code}</code></td>
                    <td>{w.document_type}</td>
                    <td>{w.name}</td>
                    <td>{(w.steps || []).length} step(s)</td>
                    <td>
                      <span className={`erp-tag${w.is_confirmed ? ' erp-tag-ok' : ' erp-tag-warn'}`}>
                        {w.is_confirmed ? 'Confirmed Active' : 'Pending CGP Thresholds'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px' }}>
          <div className="erp-card">
            <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Number Sequences</h2>
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Series</th><th>FY</th><th>Last #</th></tr></thead>
                <tbody>
                  {data.sequences.map((s) => (
                    <tr key={s.id}><td><code>{s.prefix}</code></td><td>{s.fiscal_year_code}</td><td>{s.last_number}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="erp-card">
            <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Supported Currencies (Default: KES)</h2>
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Currency</th><th>Default</th></tr></thead>
                <tbody>
                  {data.currencies.map((c) => (
                    <tr key={c.code}><td><code>{c.code}</code></td><td>{c.name}</td><td>{c.is_default ? 'Default' : 'Supported'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
