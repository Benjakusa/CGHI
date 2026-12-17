import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpBtor() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('m3_btor', 'edit');
  const canSubmit = hasPermission('m3_btor', 'submit');

  const [reports, setReports] = useState([]);
  const [actionItems, setActionItems] = useState([]);
  const [editing, setEditing] = useState(null);
  const [newAction, setNewAction] = useState({ btorId: '', description: '', due_date: '', priority: 'medium' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await erpFetch('/api/erp/travel/btor');
      setReports(data.reports || []);
      setActionItems(data.actionItems || []);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function saveBtor(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/travel/btor/${editing.id}`, {
        method: 'PUT',
        body: {
          objectives_met: editing.objectives_met,
          activities_undertaken: editing.activities_undertaken,
          sites_visited: editing.sites_visited,
          findings: editing.findings,
          challenges: editing.challenges,
          recommendations: editing.recommendations,
          deviation_notes: editing.deviation_notes,
          recalculated_per_diem: Number(editing.recalculated_per_diem || 0),
          actual_expenses: editing.actual_expenses,
        },
      });
      setEditing(null);
      setMsg('BTOR updated with settlement calculation.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitBtor(id) {
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/travel/btor/${id}/submit`, { method: 'POST' });
      setMsg('BTOR submitted for supervisor and finance settlement approval.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function addAction(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/travel/btor/${newAction.btorId}/actions`, {
        method: 'POST',
        body: { description: newAction.description, due_date: newAction.due_date || null, priority: newAction.priority },
      });
      setNewAction({ btorId: '', description: '', due_date: '', priority: 'medium' });
      setMsg('Follow-up action item recorded.');
      await load();
    } catch (err) { setError(err.message); }
  }

  return (
    <ErpLayout title="Back-to-Office Reports (BTOR)" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Back-to-Office Reports' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">BTOR Records</span><strong className="erp-kpi-value">{reports.length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Draft / Pending Submission</span><strong className="erp-kpi-value">{reports.filter((r) => ['draft', 'returned'].includes(r.status)).length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">In Review</span><strong className="erp-kpi-value">{reports.filter((r) => ['submitted', 'supervisor_review', 'finance_review'].includes(r.status)).length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Settled</span><strong className="erp-kpi-value">{reports.filter((r) => r.status === 'settled').length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Open Action Items</span><strong className="erp-kpi-value">{actionItems.filter((a) => a.status !== 'completed').length}</strong></div>
      </div>

      <div className="erp-table-wrap" style={{ marginBottom: '16px' }}>
        <table className="erp-table">
          <thead><tr><th>BTOR #</th><th>Travel Ref &amp; Traveler</th><th>Destination</th><th>Advance vs Actual</th><th>Settlement</th><th>Due Date</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={8}>Loading BTOR records…</td></tr> : reports.length === 0 ? (
              <tr><td colSpan={8}>No BTORs yet. Complete a trip in Travel Requisitions to auto-generate its BTOR.</td></tr>
            ) : reports.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.btor_number}</strong></td>
                <td>{r.tr_number} · {r.traveler_name}</td>
                <td>{r.destination}</td>
                <td>Adv: {r.currency} {Number(r.advance_paid).toLocaleString()} · Act: {Number(r.total_actual_expense).toLocaleString()}</td>
                <td>{r.settlement_type} ({r.currency} {Number(r.settlement_amount).toLocaleString()})</td>
                <td>{r.due_date ? String(r.due_date).slice(0, 10) : '—'}</td>
                <td><span className="erp-tag">{r.status}</span></td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {canEdit && ['draft', 'returned'].includes(r.status) && (
                      <button type="button" className="erp-btn" onClick={() => setEditing({ ...r, actual_expenses: Array.isArray(r.actual_expenses) && r.actual_expenses.length ? r.actual_expenses : [{ category: 'per_diem', actual_amount: r.total_actual_expense || 0, description: 'Actual travel expense' }] })}>Complete Report</button>
                    )}
                    {canSubmit && ['draft', 'returned'].includes(r.status) && (
                      <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitBtor(r.id)}>Submit</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {reports.length > 0 && canEdit && (
        <div className="erp-card" style={{ marginBottom: '14px' }}>
          <h2 style={{ marginTop: 0 }}>Add BTOR Follow-up Action Item</h2>
          <form onSubmit={addAction} className="erp-form-grid">
            <div className="erp-field"><label>BTOR *</label><select required value={newAction.btorId} onChange={(e) => setNewAction({ ...newAction, btorId: e.target.value })}><option value="">Select BTOR…</option>{reports.map((r) => <option key={r.id} value={r.id}>{r.btor_number} — {r.destination}</option>)}</select></div>
            <div className="erp-field"><label>Action Description *</label><input required value={newAction.description} onChange={(e) => setNewAction({ ...newAction, description: e.target.value })} /></div>
            <div className="erp-field"><label>Due Date</label><input type="date" value={newAction.due_date} onChange={(e) => setNewAction({ ...newAction, due_date: e.target.value })} /></div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Add Action Item</button></div>
          </form>
        </div>
      )}

      {editing && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '820px' }}>
            <h2 style={{ marginTop: 0 }}>Edit BTOR: {editing.btor_number}</h2>
            <form onSubmit={saveBtor}>
              <div className="erp-form-grid">
                <div className="erp-field" style={{ gridColumn: '1/-1' }}><label>Objectives Met *</label><textarea required rows="2" value={editing.objectives_met} onChange={(e) => setEditing({ ...editing, objectives_met: e.target.value })} /></div>
                <div className="erp-field" style={{ gridColumn: '1/-1' }}><label>Activities Undertaken *</label><textarea required rows="2" value={editing.activities_undertaken} onChange={(e) => setEditing({ ...editing, activities_undertaken: e.target.value })} /></div>
                <div className="erp-field"><label>Sites / Facilities Visited</label><input value={editing.sites_visited} onChange={(e) => setEditing({ ...editing, sites_visited: e.target.value })} /></div>
                <div className="erp-field"><label>Itinerary Deviations</label><input value={editing.deviation_notes} onChange={(e) => setEditing({ ...editing, deviation_notes: e.target.value })} /></div>
                <div className="erp-field"><label>Key Findings</label><textarea rows="2" value={editing.findings} onChange={(e) => setEditing({ ...editing, findings: e.target.value })} /></div>
                <div className="erp-field"><label>Recommendations</label><textarea rows="2" value={editing.recommendations} onChange={(e) => setEditing({ ...editing, recommendations: e.target.value })} /></div>
                <div className="erp-field"><label>Actual Total Expense ({editing.currency})</label><input type="number" step="0.01" value={editing.actual_expenses[0]?.actual_amount ?? 0} onChange={(e) => setEditing({ ...editing, actual_expenses: [{ category: 'travel_settlement', actual_amount: Number(e.target.value || 0), description: 'Reconciled trip expenses' }] })} /></div>
                <div className="erp-field"><label>Recalculated Per Diem</label><input type="number" step="0.01" value={editing.recalculated_per_diem} onChange={(e) => setEditing({ ...editing, recalculated_per_diem: e.target.value })} /></div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
                <button type="button" className="erp-btn" onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save &amp; Calculate Settlement</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
