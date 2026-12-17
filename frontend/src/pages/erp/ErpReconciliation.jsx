import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

function parseStatementCsv(rawText) {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [txn_date, reference, description, debit, credit] = line.split(',').map((c) => (c || '').trim());
      return {
        txn_date: txn_date || new Date().toISOString().slice(0, 10),
        reference: reference || '',
        description: description || 'Bank statement entry',
        debit: Number(debit || 0),
        credit: Number(credit || 0),
      };
    });
}

export default function ErpReconciliation() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m8_bank_reconciliation', 'create');
  const canEdit = hasPermission('m8_bank_reconciliation', 'edit');
  const canApprove = hasPermission('m8_bank_reconciliation', 'approve');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [batchForm, setBatchForm] = useState({
    financial_account_id: '', period_label: 'Dec 2026',
    statement_start_date: new Date().toISOString().slice(0, 8) + '01',
    statement_end_date: new Date().toISOString().slice(0, 10),
    opening_balance: '0', closing_balance: '0',
    csvText: `${new Date().toISOString().slice(0, 10)},MPESA-REF-001,Vendor settlement,15000,0`,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await erpFetch('/api/erp/reconciliation');
      setData(res);
      setBatchForm((prev) => ({
        ...prev,
        financial_account_id: prev.financial_account_id || String(res.accounts?.[0]?.id || ''),
      }));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function importStatement(e) {
    e.preventDefault();
    setError(''); setMsg('');
    const lines = parseStatementCsv(batchForm.csvText);
    if (!lines.length) {
      setError('Enter at least one CSV statement line (YYYY-MM-DD,REF,Description,Debit,Credit).');
      return;
    }
    try {
      const res = await erpFetch('/api/erp/reconciliation/batches', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          financial_account_id: Number(batchForm.financial_account_id),
          period_label: batchForm.period_label,
          statement_start_date: batchForm.statement_start_date,
          statement_end_date: batchForm.statement_end_date,
          opening_balance: Number(batchForm.opening_balance || 0),
          closing_balance: Number(batchForm.closing_balance || 0),
          lines,
        },
      });
      setMsg(`Imported ${res.importedLines} statement line(s) in ${res.batch.batch_number} (${res.autoMatched} auto-matched).`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function matchLine(lineId, paymentId) {
    if (!paymentId) return;
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/reconciliation/lines/${lineId}/match`, { method: 'POST', body: { payment_id: Number(paymentId) } });
      setMsg('Statement line manually matched and payment marked reconciled.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function flagException(lineId) {
    const notes = window.prompt('Reason for flagging unidentified / exception transaction:');
    if (!notes) return;
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/reconciliation/lines/${lineId}/match`, { method: 'POST', body: { mark_exception: true, notes } });
      setMsg('Transaction flagged for exception investigation.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function closeBatch(batchId) {
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/reconciliation/batches/${batchId}/close`, { method: 'POST' });
      setMsg('Reconciliation period signed off and locked.');
      await load();
    } catch (err) { setError(err.message); }
  }

  const k = data?.kpis || {};

  return (
    <ErpLayout title="Bank & M-Pesa Reconciliation" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Bank Reconciliation' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Unreconciled Lines</span><strong className="erp-kpi-value">{k.unreconciledCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Unreconciled Value</span><strong className="erp-kpi-value">{Number(k.unreconciledValue || 0).toLocaleString()}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Reconciled %</span><strong className="erp-kpi-value">{k.reconciledPercent ?? 100}%</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Locked Periods</span><strong className="erp-kpi-value">{k.lockedPeriods || 0}</strong></div>
      </div>

      {canCreate && (
        <div className="erp-card" style={{ marginBottom: '14px' }}>
          <h2 style={{ marginTop: 0 }}>Import Bank / M-Pesa Statement (CSV Lines &amp; Auto-Match)</h2>
          <form onSubmit={importStatement}>
            <div className="erp-form-grid">
              <div className="erp-field"><label>Financial Account *</label><select required value={batchForm.financial_account_id} onChange={(e) => setBatchForm({ ...batchForm, financial_account_id: e.target.value })}>{(data?.accounts || []).map((a) => <option key={a.id} value={a.id}>{a.account_name} ({a.provider_name})</option>)}</select></div>
              <div className="erp-field"><label>Period Label *</label><input required value={batchForm.period_label} onChange={(e) => setBatchForm({ ...batchForm, period_label: e.target.value })} /></div>
              <div className="erp-field"><label>Start Date *</label><input type="date" required value={batchForm.statement_start_date} onChange={(e) => setBatchForm({ ...batchForm, statement_start_date: e.target.value })} /></div>
              <div className="erp-field"><label>End Date *</label><input type="date" required value={batchForm.statement_end_date} onChange={(e) => setBatchForm({ ...batchForm, statement_end_date: e.target.value })} /></div>
              <div className="erp-field"><label>Opening Balance</label><input type="number" step="0.01" value={batchForm.opening_balance} onChange={(e) => setBatchForm({ ...batchForm, opening_balance: e.target.value })} /></div>
              <div className="erp-field"><label>Closing Balance</label><input type="number" step="0.01" value={batchForm.closing_balance} onChange={(e) => setBatchForm({ ...batchForm, closing_balance: e.target.value })} /></div>
            </div>
            <div className="erp-field" style={{ marginTop: '10px' }}>
              <label>Statement CSV Lines (Date, Reference, Description, Debit, Credit)</label>
              <textarea rows="3" value={batchForm.csvText} onChange={(e) => setBatchForm({ ...batchForm, csvText: e.target.value })} style={{ fontFamily: 'var(--mono)', fontSize: '0.8rem' }} />
            </div>
            <div style={{ marginTop: '10px' }}>
              <button type="submit" className="erp-btn erp-btn-primary">Import &amp; Run Auto-Match</button>
            </div>
          </form>
        </div>
      )}

      {loading ? <div className="erp-card">Loading reconciliation statements…</div> : (
        <>
          <div className="erp-card" style={{ marginBottom: '14px' }}>
            <h2 style={{ marginTop: 0 }}>Statement Batches</h2>
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Batch #</th><th>Account &amp; Period</th><th>Lines</th><th>Matched / Unmatched</th><th>Status</th>{canApprove && <th>Sign-Off</th>}</tr></thead>
                <tbody>
                  {(data?.batches || []).length ? data.batches.map((b) => (
                    <tr key={b.id}>
                      <td><strong>{b.batch_number}</strong></td>
                      <td>{b.account_name} · {b.period_label}</td>
                      <td>{b.total_lines}</td>
                      <td>{b.matched_lines} matched / {b.unmatched_lines} unmatched</td>
                      <td><span className="erp-tag">{b.status}</span></td>
                      {canApprove && <td>{b.status !== 'locked' && <button type="button" className="erp-btn erp-btn-primary" onClick={() => closeBatch(b.id)}>Sign Off &amp; Lock</button>}</td>}
                    </tr>
                  )) : <tr><td colSpan={6}>No statement batches imported yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead><tr><th>Date</th><th>Account &amp; Batch</th><th>Reference &amp; Description</th><th>Debit / Credit</th><th>Match Status</th><th>Manual Review</th></tr></thead>
              <tbody>
                {(data?.lines || []).length ? data.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{String(l.txn_date).slice(0, 10)}</td>
                    <td>{l.account_name}<div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{l.batch_number}</div></td>
                    <td><code>{l.reference || '—'}</code><div>{l.description}</div></td>
                    <td>Dr: {Number(l.debit).toLocaleString()} / Cr: {Number(l.credit).toLocaleString()}</td>
                    <td><span className="erp-tag">{l.match_status}</span>{l.pay_number && <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Linked: {l.pay_number}</div>}</td>
                    <td>
                      {canEdit && l.match_status === 'unmatched' && (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <select defaultValue="" onChange={(e) => matchLine(l.id, e.target.value)} style={{ padding: '4px 6px', borderRadius: '4px', border: '1px solid var(--border)' }}>
                            <option value="">Match payment…</option>
                            {(data?.unmatchedPayments || []).map((p) => <option key={p.id} value={p.id}>{p.pay_number} ({p.currency} {Number(p.amount).toLocaleString()})</option>)}
                          </select>
                          <button type="button" className="erp-btn" onClick={() => flagException(l.id)}>Flag Exception</button>
                        </div>
                      )}
                    </td>
                  </tr>
                )) : <tr><td colSpan={6}>No statement lines imported yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ErpLayout>
  );
}
