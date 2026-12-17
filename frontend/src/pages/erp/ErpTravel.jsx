import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpTravel() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m2_travel_requisitions', 'create');
  const canSubmit = hasPermission('m2_travel_requisitions', 'submit');
  const canEdit = hasPermission('m2_travel_requisitions', 'edit');
  const canCancel = hasPermission('m2_travel_requisitions', 'cancel');

  const [reqs, setReqs] = useState([]);
  const [compliance, setCompliance] = useState({ outstandingAdvancesCount: 0, outstandingAdvancesBalance: 0, overdueBtorCount: 0 });
  const [options, setOptions] = useState({ projects: [], budgetLines: [], users: [] });
  const [perDiemInfo, setPerDiemInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const [form, setForm] = useState({
    project_id: '', budget_line_id: '', purpose: '', destination: '', location_tier: 'standard',
    departure_date: new Date().toISOString().slice(0, 10),
    return_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    transport_mode: 'public_transport', accommodation_required: false,
    estimated_total: '', currency: 'KES', advance_requested: false, advance_amount: '', advance_method: 'mpesa',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [trData, opts] = await Promise.all([
        erpFetch('/api/erp/travel/requisitions'),
        erpFetch('/api/erp/grants/options'),
      ]);
      setReqs(trData.requisitions || []);
      setCompliance(trData.compliance || { outstandingAdvancesCount: 0, outstandingAdvancesBalance: 0, overdueBtorCount: 0 });
      setOptions(opts);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function computePerDiem(nextForm) {
    try {
      const q = new URLSearchParams({
        location_tier: nextForm.location_tier,
        departure_date: nextForm.departure_date,
        return_date: nextForm.return_date,
        currency: nextForm.currency,
      });
      const pd = await erpFetch(`/api/erp/travel/per-diem-estimate?${q.toString()}`);
      setPerDiemInfo(pd);
    } catch { setPerDiemInfo(null); }
  }

  async function createRequisition(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/travel/requisitions', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...form,
          project_id: Number(form.project_id),
          budget_line_id: Number(form.budget_line_id),
          estimated_total: form.estimated_total ? Number(form.estimated_total) : undefined,
          advance_amount: form.advance_requested ? Number(form.advance_amount || 0) : 0,
        },
      });
      setFormOpen(false);
      setMsg('Travel requisition saved as draft.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitReq(id) {
    setError(''); setMsg('');
    try {
      const res = await erpFetch(`/api/erp/travel/requisitions/${id}/submit`, { method: 'POST' });
      setMsg(`Submitted ${res.requisition.tr_number} into approval workflow.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function completeTrip(id) {
    setError(''); setMsg('');
    try {
      const res = await erpFetch(`/api/erp/travel/requisitions/${id}/complete-trip`, { method: 'POST' });
      setMsg(`Trip completed. BTOR ${res.btor.btor_number} generated in Back-to-Office Reports.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function cancelReq(id) {
    const reason = window.prompt('Enter mandatory cancellation reason:');
    if (!reason) return;
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/travel/requisitions/${id}/cancel`, { method: 'POST', body: { reason } });
      setMsg('Travel requisition cancelled and budget commitment released.');
      await load();
    } catch (err) { setError(err.message); }
  }

  const projectLines = options.budgetLines.filter((b) => String(b.project_id) === String(form.project_id));

  return (
    <ErpLayout
      title="Travel Requisitions"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Travel Requisitions' }]}
      actions={canCreate && <button type="button" className="erp-btn erp-btn-primary" onClick={() => { setFormOpen(!formOpen); computePerDiem(form); }}>+ New Travel Requisition</button>}
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Travel Requests</span><strong className="erp-kpi-value">{reqs.length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Active / Approved Trips</span><strong className="erp-kpi-value">{reqs.filter((r) => ['approved', 'advance_processing', 'advance_paid', 'in_progress'].includes(r.status)).length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">My Outstanding Advances</span><strong className="erp-kpi-value">{compliance.outstandingAdvancesBalance.toLocaleString()}</strong><span className="erp-kpi-note">{compliance.outstandingAdvancesCount} active</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">My Overdue BTORs</span><strong className="erp-kpi-value">{compliance.overdueBtorCount}</strong></div>
      </div>

      {formOpen && (
        <div className="erp-card" style={{ marginBottom: '14px' }}>
          <h2 style={{ marginTop: 0 }}>Create Travel Requisition</h2>
          <form onSubmit={createRequisition} className="erp-form-grid">
            <div className="erp-field"><label>Project *</label><select required value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value, budget_line_id: '' })}><option value="">Select project…</option>{options.projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}</select></div>
            <div className="erp-field"><label>Budget Line *</label><select required value={form.budget_line_id} onChange={(e) => setForm({ ...form, budget_line_id: e.target.value })}><option value="">Select budget line…</option>{projectLines.map((b) => <option key={b.id} value={b.id}>{b.budget_code} ({b.cost_category})</option>)}</select></div>
            <div className="erp-field"><label>Destination *</label><input required value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} placeholder="Kisumu County" /></div>
            <div className="erp-field"><label>Purpose *</label><input required value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} /></div>
            <div className="erp-field"><label>Departure *</label><input type="date" required value={form.departure_date} onChange={(e) => { const next = { ...form, departure_date: e.target.value }; setForm(next); computePerDiem(next); }} /></div>
            <div className="erp-field"><label>Return *</label><input type="date" required value={form.return_date} onChange={(e) => { const next = { ...form, return_date: e.target.value }; setForm(next); computePerDiem(next); }} /></div>
            <div className="erp-field"><label>Estimated Cost ({form.currency})</label><input type="number" step="0.01" value={form.estimated_total} onChange={(e) => setForm({ ...form, estimated_total: e.target.value })} placeholder={perDiemInfo ? `Per diem auto: ${perDiemInfo.total}` : 'Auto'} /></div>
            <div className="erp-field"><label>Advance Amount ({form.currency})</label><input type="number" step="0.01" value={form.advance_amount} onChange={(e) => setForm({ ...form, advance_amount: e.target.value, advance_requested: Number(e.target.value) > 0 })} placeholder="0 if no advance" /></div>
            <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                {perDiemInfo ? `Configured per diem: ${perDiemInfo.days} day(s) × ${perDiemInfo.currency} ${perDiemInfo.dailyRate} = ${perDiemInfo.currency} ${perDiemInfo.total}` : ''}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setFormOpen(false)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Draft TR</button>
              </div>
            </div>
          </form>
        </div>
      )}

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead><tr><th>TR #</th><th>Traveler &amp; Destination</th><th>Project / Budget</th><th>Dates</th><th>Estimate / Advance</th><th>Status &amp; BTOR</th><th>Actions</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7}>Loading travel requisitions…</td></tr> : reqs.length === 0 ? (
              <tr><td colSpan={7}>No travel requisitions recorded yet.</td></tr>
            ) : reqs.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.tr_number}</strong></td>
                <td><strong>{r.traveler_full_name || r.requester_name}</strong><div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{r.destination} — {r.purpose}</div></td>
                <td>{r.project_code} · {r.budget_code}</td>
                <td>{String(r.departure_date).slice(0, 10)} → {String(r.return_date).slice(0, 10)}</td>
                <td>{r.currency} {Number(r.estimated_total).toLocaleString()}{Number(r.advance_amount) > 0 && <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Adv: {Number(r.advance_amount).toLocaleString()}</div>}</td>
                <td>
                  <span className="erp-tag">{r.status}</span>
                  {r.btor_number && <div style={{ marginTop: '4px', fontSize: '0.75rem' }}><Link to="/erp/btor">{r.btor_number} ({r.btor_status})</Link></div>}
                </td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {canSubmit && ['draft', 'returned'].includes(r.status) && <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitReq(r.id)}>Submit</button>}
                    {canEdit && ['approved', 'advance_processing', 'advance_paid', 'in_progress'].includes(r.status) && <button type="button" className="erp-btn" onClick={() => completeTrip(r.id)}>Complete Trip / Create BTOR</button>}
                    {canCancel && !['settled', 'closed', 'cancelled'].includes(r.status) && <button type="button" className="erp-btn" onClick={() => cancelReq(r.id)}>Cancel</button>}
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
