import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpProcurement() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m4_procurement', 'create');
  const canSubmit = hasPermission('m4_procurement', 'submit');
  const canEdit = hasPermission('m4_procurement', 'edit');

  const [tab, setTab] = useState('prs');
  const [data, setData] = useState(null);
  const [options, setOptions] = useState({ projects: [], budgetLines: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [prForm, setPrForm] = useState({ project_id: '', budget_line_id: '', category: 'goods', justification: '', description: '', quantity: '1', unit_price: '', currency: 'KES', is_emergency: false, emergency_justification: '' });
  const [quotePr, setQuotePr] = useState(null);
  const [quoteForm, setQuoteForm] = useState({ supplier_id: '', total_quoted: '', delivery_days: '7', payment_terms: 'Net 30', technical_score: '85' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, opts] = await Promise.all([
        erpFetch('/api/erp/procurement/overview'),
        erpFetch('/api/erp/grants/options'),
      ]);
      setData(ov);
      setOptions(opts);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createPr(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/procurement/requisitions', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          project_id: Number(prForm.project_id),
          budget_line_id: Number(prForm.budget_line_id),
          category: prForm.category,
          justification: prForm.justification,
          currency: prForm.currency,
          is_emergency: prForm.is_emergency,
          emergency_justification: prForm.emergency_justification,
          items: [{ description: prForm.description || prForm.justification, quantity: Number(prForm.quantity || 1), unit: 'Unit', unit_price: Number(prForm.unit_price || 0) }],
        },
      });
      setPrForm({ project_id: '', budget_line_id: '', category: 'goods', justification: '', description: '', quantity: '1', unit_price: '', currency: 'KES', is_emergency: false, emergency_justification: '' });
      setMsg('Purchase requisition created.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitPr(id) {
    setError(''); setMsg('');
    try {
      const res = await erpFetch(`/api/erp/procurement/requisitions/${id}/submit`, { method: 'POST' });
      setMsg(`PR ${res.requisition.pr_number} submitted for approval.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function addQuotation(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/procurement/requisitions/${quotePr.id}/quotations`, { method: 'POST', body: quoteForm });
      setQuotePr(null);
      setMsg('Supplier quotation recorded.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function selectQuotation(prId, quoteId) {
    const justification = window.prompt('Enter committee / evaluation justification for selecting this supplier:');
    if (!justification) return;
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/procurement/requisitions/${prId}/select-quotation`, {
        method: 'POST',
        body: { quotation_id: quoteId, justification },
      });
      setMsg('Quotation evaluated and selected.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function issuePo(pr) {
    setError(''); setMsg('');
    try {
      const po = await erpFetch(`/api/erp/procurement/requisitions/${pr.id}/issue-po`, { method: 'POST' });
      setMsg(`Purchase Order ${po.po_number} issued.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function recordGrn(poId) {
    setError(''); setMsg('');
    try {
      const grn = await erpFetch(`/api/erp/procurement/purchase-orders/${poId}/grn`, { method: 'POST', body: { status: 'accepted', condition_notes: 'Delivered in good condition' } });
      setMsg(`GRN ${grn.grn_number} recorded.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  const projectLines = options.budgetLines.filter((b) => String(b.project_id) === String(prForm.project_id));
  const k = data?.kpis || {};

  return (
    <ErpLayout title="Procurement Management" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Procurement' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Purchase Requisitions</span><strong className="erp-kpi-value">{k.requisitionsCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Open Purchase Orders</span><strong className="erp-kpi-value">{k.openPOsCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Received Not Invoiced</span><strong className="erp-kpi-value">{k.receivedNotInvoicedCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">GRNs Recorded</span><strong className="erp-kpi-value">{k.grnsCount || 0}</strong></div>
      </div>

      <div className="erp-tabs">
        <button type="button" className={`erp-btn${tab === 'prs' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('prs')}>Purchase Requisitions ({data?.requisitions?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'quotes' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('quotes')}>Quotations &amp; Evaluation ({data?.quotations?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'pos' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('pos')}>Purchase Orders ({data?.purchaseOrders?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'grns' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('grns')}>GRNs ({data?.grns?.length || 0})</button>
      </div>

      {loading ? <div className="erp-card">Loading procurement data…</div> : (
        <>
          {tab === 'prs' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Create Purchase Requisition</h2>
                  <form onSubmit={createPr} className="erp-form-grid">
                    <div className="erp-field"><label>Project *</label><select required value={prForm.project_id} onChange={(e) => setPrForm({ ...prForm, project_id: e.target.value, budget_line_id: '' })}><option value="">Select project…</option>{options.projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}</select></div>
                    <div className="erp-field"><label>Budget Line *</label><select required value={prForm.budget_line_id} onChange={(e) => setPrForm({ ...prForm, budget_line_id: e.target.value })}><option value="">Select line…</option>{projectLines.map((b) => <option key={b.id} value={b.id}>{b.budget_code} ({b.cost_category})</option>)}</select></div>
                    <div className="erp-field"><label>Item Description *</label><input required value={prForm.description} onChange={(e) => setPrForm({ ...prForm, description: e.target.value })} /></div>
                    <div className="erp-field"><label>Quantity</label><input type="number" min="1" value={prForm.quantity} onChange={(e) => setPrForm({ ...prForm, quantity: e.target.value })} /></div>
                    <div className="erp-field"><label>Unit Price ({prForm.currency}) *</label><input type="number" step="0.01" required value={prForm.unit_price} onChange={(e) => setPrForm({ ...prForm, unit_price: e.target.value })} /></div>
                    <div className="erp-field"><label>Justification *</label><input required value={prForm.justification} onChange={(e) => setPrForm({ ...prForm, justification: e.target.value })} /></div>
                    <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <label style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', fontSize: '0.84rem' }}>
                        <input type="checkbox" checked={prForm.is_emergency} onChange={(e) => setPrForm({ ...prForm, is_emergency: e.target.checked })} />
                        Emergency / Outbreak Procurement
                      </label>
                      {prForm.is_emergency && <input required placeholder="Emergency justification" value={prForm.emergency_justification} onChange={(e) => setPrForm({ ...prForm, emergency_justification: e.target.value })} />}
                      <button type="submit" className="erp-btn erp-btn-primary">Create PR</button>
                    </div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>PR #</th><th>Requester &amp; Need</th><th>Method</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {(data?.requisitions || []).length ? data.requisitions.map((pr) => (
                      <tr key={pr.id}>
                        <td><strong>{pr.pr_number}</strong></td>
                        <td>{pr.requester_name}<div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{pr.justification}</div></td>
                        <td><code>{pr.procurement_method}</code></td>
                        <td>{pr.currency} {Number(pr.total_amount).toLocaleString()}</td>
                        <td><span className="erp-tag">{pr.status}</span></td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {canSubmit && ['draft', 'returned'].includes(pr.status) && <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitPr(pr.id)}>Submit</button>}
                            {canEdit && ['approved', 'sourcing', 'evaluated'].includes(pr.status) && <button type="button" className="erp-btn" onClick={() => { setQuotePr(pr); setQuoteForm({ supplier_id: '', total_quoted: String(pr.total_amount), delivery_days: '7', payment_terms: 'Net 30', technical_score: '85' }); }}>+ Quotation</button>}
                            {canCreate && ['approved', 'sourcing', 'evaluated'].includes(pr.status) && <button type="button" className="erp-btn" onClick={() => issuePo(pr)}>Issue PO</button>}
                          </div>
                        </td>
                      </tr>
                    )) : <tr><td colSpan={6}>No purchase requisitions recorded yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'quotes' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>PR #</th><th>Supplier</th><th>Quoted Amount</th><th>Delivery</th><th>Tech Score</th><th>Selected</th>{canEdit && <th>Evaluate</th>}</tr></thead>
                <tbody>
                  {(data?.quotations || []).length ? data.quotations.map((q) => (
                    <tr key={q.id}>
                      <td><strong>{q.pr_number}</strong></td>
                      <td>{q.supplier_name}</td>
                      <td>{q.currency} {Number(q.total_quoted).toLocaleString()}</td>
                      <td>{q.delivery_days} days · {q.payment_terms}</td>
                      <td>{q.technical_score}</td>
                      <td>{q.is_selected ? <span className="erp-tag is-ok">Winner</span> : 'Candidate'}</td>
                      {canEdit && <td>{!q.is_selected && <button type="button" className="erp-btn" onClick={() => selectQuotation(q.pr_id, q.id)}>Select Winner</button>}</td>}
                    </tr>
                  )) : <tr><td colSpan={7}>No quotations recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'pos' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>PO #</th><th>PR #</th><th>Supplier</th><th>Total</th><th>Status</th>{canEdit && <th>Delivery / GRN</th>}</tr></thead>
                <tbody>
                  {(data?.purchaseOrders || []).length ? data.purchaseOrders.map((po) => (
                    <tr key={po.id}>
                      <td><strong>{po.po_number}</strong></td>
                      <td>{po.pr_number}</td>
                      <td>{po.supplier_name}</td>
                      <td>{po.currency} {Number(po.total_amount).toLocaleString()}</td>
                      <td><span className="erp-tag">{po.status}</span></td>
                      {canEdit && <td>{['issued', 'partially_delivered'].includes(po.status) && <button type="button" className="erp-btn erp-btn-primary" onClick={() => recordGrn(po.id)}>Record GRN</button>}</td>}
                    </tr>
                  )) : <tr><td colSpan={6}>No purchase orders issued yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'grns' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>GRN #</th><th>PO #</th><th>Supplier</th><th>Date</th><th>Received By</th><th>Status</th></tr></thead>
                <tbody>
                  {(data?.grns || []).length ? data.grns.map((g) => (
                    <tr key={g.id}><td><strong>{g.grn_number}</strong></td><td>{g.po_number}</td><td>{g.supplier_name}</td><td>{String(g.received_date).slice(0, 10)}</td><td>{g.receiver_name}</td><td><span className="erp-tag">{g.status}</span></td></tr>
                  )) : <tr><td colSpan={6}>No Goods Received Notes recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {quotePr && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '500px' }}>
            <h2 style={{ marginTop: 0 }}>Record Quotation for {quotePr.pr_number}</h2>
            <form onSubmit={addQuotation} className="erp-form-grid">
              <div className="erp-field"><label>Approved Supplier *</label><select required value={quoteForm.supplier_id} onChange={(e) => setQuoteForm({ ...quoteForm, supplier_id: e.target.value })}><option value="">Select supplier…</option>{(data?.approvedSuppliers || []).map((s) => <option key={s.id} value={s.id}>{s.supplier_code} — {s.legal_name}</option>)}</select></div>
              <div className="erp-field"><label>Total Quoted *</label><input type="number" step="0.01" required value={quoteForm.total_quoted} onChange={(e) => setQuoteForm({ ...quoteForm, total_quoted: e.target.value })} /></div>
              <div className="erp-field"><label>Delivery Days</label><input type="number" value={quoteForm.delivery_days} onChange={(e) => setQuoteForm({ ...quoteForm, delivery_days: e.target.value })} /></div>
              <div className="erp-field"><label>Technical Score</label><input type="number" value={quoteForm.technical_score} onChange={(e) => setQuoteForm({ ...quoteForm, technical_score: e.target.value })} /></div>
              <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setQuotePr(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Quotation</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
