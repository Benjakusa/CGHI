import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpInvoices() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m6_invoices', 'create');
  const canSubmit = hasPermission('m6_invoices', 'submit');
  const canResolve = hasPermission('m6_invoices', 'approve') || hasPermission('m6_invoices', 'administer');

  const [data, setData] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [options, setOptions] = useState({ projects: [], budgetLines: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [form, setForm] = useState({
    po_id: '', supplier_id: '', budget_line_id: '', supplier_invoice_number: '',
    due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    subtotal_amount: '', vat_rate_code: '', wht_rate_code: '', non_po_justification: '', description: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [invData, supData, opts] = await Promise.all([
        erpFetch('/api/erp/invoices'),
        erpFetch('/api/erp/suppliers').catch(() => ({ suppliers: [] })),
        erpFetch('/api/erp/grants/options').catch(() => ({ projects: [], budgetLines: [] })),
      ]);
      setData(invData);
      setSuppliers((supData.suppliers || []).filter((s) => ['approved', 'preferred'].includes(s.status)));
      setOptions(opts);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  function onSelectPo(poId) {
    const po = (data?.openPos || []).find((p) => String(p.id) === String(poId));
    setForm((prev) => ({
      ...prev,
      po_id: poId,
      supplier_id: po ? String(po.supplier_id) : prev.supplier_id,
      budget_line_id: po ? String(po.budget_line_id) : prev.budget_line_id,
      subtotal_amount: po ? String(po.total_amount) : prev.subtotal_amount,
    }));
  }

  async function createInvoice(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const inv = await erpFetch('/api/erp/invoices', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...form,
          po_id: form.po_id ? Number(form.po_id) : null,
          supplier_id: Number(form.supplier_id),
          budget_line_id: form.budget_line_id ? Number(form.budget_line_id) : null,
          subtotal_amount: Number(form.subtotal_amount),
        },
      });
      setForm({
        po_id: '', supplier_id: '', budget_line_id: '', supplier_invoice_number: '',
        due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        subtotal_amount: '', vat_rate_code: '', wht_rate_code: '', non_po_justification: '', description: '',
      });
      setMsg(`Invoice ${inv.inv_number} captured (${inv.three_way_match_status}: ${inv.match_notes}).`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitInvoice(id) {
    setError(''); setMsg('');
    try {
      const res = await erpFetch(`/api/erp/invoices/${id}/submit`, { method: 'POST' });
      setMsg(`Invoice ${res.invoice.inv_number} submitted for approval.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function resolveException(id) {
    const reason = window.prompt('Enter authorization reason to clear 3-way matching exception:');
    if (!reason) return;
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/invoices/${id}/resolve-exception`, { method: 'POST', body: { reason } });
      setMsg('Matching exception resolved.');
      await load();
    } catch (err) { setError(err.message); }
  }

  const k = data?.kpis || {};
  const ag = data?.ageing || {};

  return (
    <ErpLayout title="Invoice Management & Accounts Payable" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Invoices' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Total Invoices</span><strong className="erp-kpi-value">{k.totalInvoices || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">3-Way Match Exceptions</span><strong className="erp-kpi-value">{k.exceptionsCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Approved Unpaid Payable</span><strong className="erp-kpi-value">{Number(k.approvedUnpaid || 0).toLocaleString()}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Overdue Invoices</span><strong className="erp-kpi-value">{k.overdueCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Payables Ageing (Current / &gt;30d)</span><strong className="erp-kpi-value is-text">{Number(ag.current || 0).toLocaleString()} / {Number((ag['31_60'] || 0) + (ag['61_90'] || 0) + (ag.over_90 || 0)).toLocaleString()}</strong></div>
      </div>

      {canCreate && (
        <div className="erp-card" style={{ marginBottom: '12px' }}>
          <h2 style={{ marginTop: 0 }}>Capture Supplier Invoice (3-Way Matching &amp; Tax Calculation)</h2>
          <form onSubmit={createInvoice} className="erp-form-grid">
            <div className="erp-field"><label>Link Purchase Order (optional)</label><select value={form.po_id} onChange={(e) => onSelectPo(e.target.value)}><option value="">Non-PO Invoice</option>{(data?.openPos || []).map((p) => <option key={p.id} value={p.id}>{p.po_number} — {p.supplier_name} ({p.currency} {Number(p.total_amount).toLocaleString()})</option>)}</select></div>
            <div className="erp-field"><label>Approved Supplier *</label><select required value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}><option value="">Select supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.supplier_code} — {s.legal_name}</option>)}</select></div>
            <div className="erp-field"><label>Supplier Invoice # *</label><input required value={form.supplier_invoice_number} onChange={(e) => setForm({ ...form, supplier_invoice_number: e.target.value })} /></div>
            <div className="erp-field"><label>Due Date *</label><input type="date" required value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></div>
            {!form.po_id && (
              <>
                <div className="erp-field"><label>Budget Line *</label><select required value={form.budget_line_id} onChange={(e) => setForm({ ...form, budget_line_id: e.target.value })}><option value="">Select budget line…</option>{options.budgetLines.map((b) => <option key={b.id} value={b.id}>{b.budget_code} ({b.cost_category})</option>)}</select></div>
                <div className="erp-field"><label>Non-PO Justification *</label><input required value={form.non_po_justification} onChange={(e) => setForm({ ...form, non_po_justification: e.target.value })} /></div>
              </>
            )}
            <div className="erp-field"><label>Subtotal Amount *</label><input type="number" step="0.01" required value={form.subtotal_amount} onChange={(e) => setForm({ ...form, subtotal_amount: e.target.value })} /></div>
            <div className="erp-field"><label>VAT Rate (Configured)</label><select value={form.vat_rate_code} onChange={(e) => setForm({ ...form, vat_rate_code: e.target.value })}><option value="">No VAT</option>{(data?.taxRates || []).filter((t) => t.tax_type === 'vat').map((t) => <option key={t.code} value={t.code}>{t.name} ({t.rate_percent}%)</option>)}</select></div>
            <div className="erp-field"><label>Withholding Tax</label><select value={form.wht_rate_code} onChange={(e) => setForm({ ...form, wht_rate_code: e.target.value })}><option value="">No WHT</option>{(data?.taxRates || []).filter((t) => t.tax_type === 'wht').map((t) => <option key={t.code} value={t.code}>{t.name} ({t.rate_percent}%)</option>)}</select></div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Capture &amp; Run 3-Way Match</button></div>
          </form>
        </div>
      )}

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead><tr><th>Invoice #</th><th>Supplier &amp; Ref</th><th>PO / GRN</th><th>Gross / Net Payable / Balance</th><th>3-Way Match</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7}>Loading invoices…</td></tr> : (data?.invoices || []).length === 0 ? (
              <tr><td colSpan={7}>No supplier invoices captured yet.</td></tr>
            ) : data.invoices.map((inv) => (
              <tr key={inv.id}>
                <td><strong>{inv.inv_number}</strong><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Due {String(inv.due_date).slice(0, 10)}</div></td>
                <td>{inv.supplier_name}<div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Inv: {inv.supplier_invoice_number}</div></td>
                <td>{inv.po_number || 'Non-PO'}{inv.grn_number ? ` / ${inv.grn_number}` : ''}</td>
                <td>Gross: {inv.currency} {Number(inv.gross_amount).toLocaleString()} · Net: {Number(inv.net_payable).toLocaleString()}<div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Bal: {Number(inv.outstanding_balance).toLocaleString()} (WHT {Number(inv.wht_amount).toLocaleString()})</div></td>
                <td><span className={`erp-tag ${inv.three_way_match_status === 'variance_exception' ? 'is-danger' : 'is-ok'}`}>{inv.three_way_match_status}</span><div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>{inv.match_notes}</div></td>
                <td><span className="erp-tag">{inv.status}</span></td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {canResolve && inv.status === 'exception' && <button type="button" className="erp-btn" onClick={() => resolveException(inv.id)}>Resolve Exception</button>}
                    {canSubmit && ['captured', 'matched', 'returned'].includes(inv.status) && <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitInvoice(inv.id)}>Submit</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ErpLayout>
  );
}
