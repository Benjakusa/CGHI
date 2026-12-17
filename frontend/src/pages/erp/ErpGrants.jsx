import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

const CATEGORIES = [
  ['personnel', 'Personnel'],
  ['travel', 'Travel'],
  ['procurement', 'Procurement'],
  ['lab_field_supplies', 'Lab & Field Supplies'],
  ['consultants_services', 'Consultants & Services'],
  ['partner_support', 'Partner Support'],
  ['indirect_admin', 'Indirect & Admin'],
  ['other', 'Other'],
];

export default function ErpGrants() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m1_grants_projects_budgets', 'create');
  const canEdit = hasPermission('m1_grants_projects_budgets', 'edit');

  const [tab, setTab] = useState('grants');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [donorForm, setDonorForm] = useState({ name: '', code: '', donor_type: 'institutional', contact_person: '', email: '', default_currency: 'USD' });
  const [grantForm, setGrantForm] = useState({ donor_id: '', grant_code: '', title: '', award_amount: '', currency: 'USD', start_date: '2026-07-01', end_date: '2027-06-30', reporting_deadline: '' });
  const [projectForm, setProjectForm] = useState({ grant_id: '', project_code: '', name: '', start_date: '2026-07-01', end_date: '2027-06-30', description: '' });
  const [budgetForm, setBudgetForm] = useState({ project_id: '', budget_code: '', cost_category: 'travel', description: '', approved_amount: '', currency: 'KES' });
  const [trancheGrant, setTrancheGrant] = useState(null);
  const [trancheForm, setTrancheForm] = useState({ expected_amount: '', actual_amount: '', expected_date: '', reference_number: '' });
  const [revLine, setRevLine] = useState(null);
  const [revForm, setRevForm] = useState({ proposed_amount: '', reason: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await erpFetch('/api/erp/grants/summary');
      setData(res);
    } catch (e) {
      setError(e.message || 'Could not load grants and budgets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createDonor(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/grants/donors', { method: 'POST', idempotencyKey: newIdempotencyKey(), body: donorForm });
      setDonorForm({ name: '', code: '', donor_type: 'institutional', contact_person: '', email: '', default_currency: 'USD' });
      setMsg('Donor registered.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function createGrant(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/grants/grants', { method: 'POST', idempotencyKey: newIdempotencyKey(), body: grantForm });
      setGrantForm({ donor_id: '', grant_code: '', title: '', award_amount: '', currency: 'USD', start_date: '2026-07-01', end_date: '2027-06-30', reporting_deadline: '' });
      setMsg('Grant created.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function createProject(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/grants/projects', { method: 'POST', idempotencyKey: newIdempotencyKey(), body: projectForm });
      setProjectForm({ grant_id: '', project_code: '', name: '', start_date: '2026-07-01', end_date: '2027-06-30', description: '' });
      setMsg('Project created.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function createBudgetLine(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/grants/budget-lines', { method: 'POST', idempotencyKey: newIdempotencyKey(), body: budgetForm });
      setBudgetForm({ project_id: '', budget_code: '', cost_category: 'travel', description: '', approved_amount: '', currency: 'KES' });
      setMsg('Budget line established.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function saveTranche(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/grants/grants/${trancheGrant.id}/tranches`, { method: 'POST', body: trancheForm });
      setTrancheGrant(null);
      setMsg('Grant tranche recorded.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function saveRevision(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/grants/budget-lines/${revLine.id}/revisions`, { method: 'POST', body: revForm });
      setRevLine(null);
      setMsg('Budget revision submitted/recorded.');
      await load();
    } catch (err) { setError(err.message); }
  }

  const k = data?.kpis || {};

  return (
    <ErpLayout title="Grants, Projects & Budgets" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Grants, Projects & Budgets' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Awarded Funding</span><strong className="erp-kpi-value">{Number(k.totalAwarded || 0).toLocaleString()}</strong><span className="erp-kpi-note">{data?.grants?.length || 0} grants</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Tranches Received</span><strong className="erp-kpi-value">{Number(k.fundingReceived || 0).toLocaleString()}</strong><span className="erp-kpi-note">Expected: {Number(k.expectedFunding || 0).toLocaleString()}</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Approved Budgets</span><strong className="erp-kpi-value">{Number(k.totalBudget || 0).toLocaleString()}</strong><span className="erp-kpi-note">KES / multi-currency lines</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Actual + Commitments</span><strong className="erp-kpi-value">{Number((k.actualExpenditure || 0) + (k.activeCommitments || 0)).toLocaleString()}</strong><span className="erp-kpi-note">Actual {Number(k.actualExpenditure || 0).toLocaleString()} · Commit {Number(k.activeCommitments || 0).toLocaleString()}</span></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Available Balance</span><strong className="erp-kpi-value">{Number(k.availableFunding || 0).toLocaleString()}</strong><span className="erp-kpi-note">{k.expiringSoonCount || 0} grants ending ≤90d</span></div>
      </div>

      <div className="erp-tabs">
        {[
          ['grants', `Grants (${data?.grants?.length || 0})`],
          ['projects', `Projects (${data?.projects?.length || 0})`],
          ['budgets', `Budget Lines (${data?.budgetLines?.length || 0})`],
          ['donors', `Donors (${data?.donors?.length || 0})`],
        ].map(([id, label]) => (
          <button key={id} type="button" className={`erp-btn${tab === id ? ' erp-btn-primary' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {loading ? <div className="erp-card">Loading grants, projects and budgets…</div> : (
        <>
          {tab === 'grants' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Register Grant</h2>
                  <form onSubmit={createGrant} className="erp-form-grid">
                    <div className="erp-field"><label>Donor *</label><select required value={grantForm.donor_id} onChange={(e) => setGrantForm({ ...grantForm, donor_id: e.target.value })}><option value="">Select donor…</option>{(data?.donors || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
                    <div className="erp-field"><label>Grant Code</label><input value={grantForm.grant_code} onChange={(e) => setGrantForm({ ...grantForm, grant_code: e.target.value })} placeholder="Auto if blank" /></div>
                    <div className="erp-field"><label>Title *</label><input required value={grantForm.title} onChange={(e) => setGrantForm({ ...grantForm, title: e.target.value })} /></div>
                    <div className="erp-field"><label>Award Amount *</label><input type="number" step="0.01" required value={grantForm.award_amount} onChange={(e) => setGrantForm({ ...grantForm, award_amount: e.target.value })} /></div>
                    <div className="erp-field"><label>Currency</label><select value={grantForm.currency} onChange={(e) => setGrantForm({ ...grantForm, currency: e.target.value })}><option value="USD">USD</option><option value="KES">KES</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></div>
                    <div className="erp-field"><label>Start Date *</label><input type="date" required value={grantForm.start_date} onChange={(e) => setGrantForm({ ...grantForm, start_date: e.target.value })} /></div>
                    <div className="erp-field"><label>End Date *</label><input type="date" required value={grantForm.end_date} onChange={(e) => setGrantForm({ ...grantForm, end_date: e.target.value })} /></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Create Grant</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Grant</th><th>Donor</th><th>Award</th><th>Received</th><th>Period</th><th>Status</th>{canEdit && <th>Tranches</th>}</tr></thead>
                  <tbody>
                    {(data?.grants || []).length ? data.grants.map((g) => (
                      <tr key={g.id}>
                        <td><strong>{g.grant_code}</strong><div>{g.title}</div></td>
                        <td>{g.donor_name}</td>
                        <td>{g.currency} {Number(g.award_amount).toLocaleString()}</td>
                        <td>{g.currency} {Number(g.received_amount || 0).toLocaleString()}</td>
                        <td>{String(g.start_date).slice(0, 10)} → {String(g.end_date).slice(0, 10)}</td>
                        <td><span className="erp-tag">{g.status}</span></td>
                        {canEdit && <td><button type="button" className="erp-btn" onClick={() => { setTrancheGrant(g); setTrancheForm({ expected_amount: '', actual_amount: '', expected_date: String(g.start_date).slice(0, 10), reference_number: '' }); }}>+ Record Tranche</button></td>}
                      </tr>
                    )) : <tr><td colSpan={7}>No grants registered yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'projects' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Create Project under Grant</h2>
                  <form onSubmit={createProject} className="erp-form-grid">
                    <div className="erp-field"><label>Grant *</label><select required value={projectForm.grant_id} onChange={(e) => setProjectForm({ ...projectForm, grant_id: e.target.value })}><option value="">Select grant…</option>{(data?.grants || []).map((g) => <option key={g.id} value={g.id}>{g.grant_code} — {g.title}</option>)}</select></div>
                    <div className="erp-field"><label>Project Code</label><input value={projectForm.project_code} onChange={(e) => setProjectForm({ ...projectForm, project_code: e.target.value })} placeholder="Auto if blank" /></div>
                    <div className="erp-field"><label>Project Name *</label><input required value={projectForm.name} onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })} /></div>
                    <div className="erp-field"><label>Start Date *</label><input type="date" required value={projectForm.start_date} onChange={(e) => setProjectForm({ ...projectForm, start_date: e.target.value })} /></div>
                    <div className="erp-field"><label>End Date *</label><input type="date" required value={projectForm.end_date} onChange={(e) => setProjectForm({ ...projectForm, end_date: e.target.value })} /></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Create Project</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Project</th><th>Grant</th><th>Budget</th><th>Actual</th><th>Commitments</th><th>Status</th></tr></thead>
                  <tbody>
                    {(data?.projects || []).length ? data.projects.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.project_code}</strong><div>{p.name}</div></td>
                        <td>{p.grant_code}</td>
                        <td>{Number(p.approved_budget || 0).toLocaleString()}</td>
                        <td>{Number(p.actual_expenditure || 0).toLocaleString()}</td>
                        <td>{Number(p.active_commitments || 0).toLocaleString()}</td>
                        <td><span className="erp-tag">{p.status}</span></td>
                      </tr>
                    )) : <tr><td colSpan={6}>No projects created yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'budgets' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Create Project Budget Line</h2>
                  <form onSubmit={createBudgetLine} className="erp-form-grid">
                    <div className="erp-field"><label>Project *</label><select required value={budgetForm.project_id} onChange={(e) => setBudgetForm({ ...budgetForm, project_id: e.target.value })}><option value="">Select project…</option>{(data?.projects || []).map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}</select></div>
                    <div className="erp-field"><label>Cost Category *</label><select value={budgetForm.cost_category} onChange={(e) => setBudgetForm({ ...budgetForm, cost_category: e.target.value })}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                    <div className="erp-field"><label>Description</label><input value={budgetForm.description} onChange={(e) => setBudgetForm({ ...budgetForm, description: e.target.value })} placeholder="Field surveillance travel" /></div>
                    <div className="erp-field"><label>Approved Amount *</label><input type="number" step="0.01" required value={budgetForm.approved_amount} onChange={(e) => setBudgetForm({ ...budgetForm, approved_amount: e.target.value })} /></div>
                    <div className="erp-field"><label>Currency</label><select value={budgetForm.currency} onChange={(e) => setBudgetForm({ ...budgetForm, currency: e.target.value })}><option value="KES">KES</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Add Budget Line</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Budget Code</th><th>Project</th><th>Category</th><th>Approved</th><th>Actual</th><th>Committed</th><th>Available</th><th>Util %</th>{canEdit && <th>Revision</th>}</tr></thead>
                  <tbody>
                    {(data?.budgetLines || []).length ? data.budgetLines.map((bl) => (
                      <tr key={bl.id}>
                        <td><strong>{bl.budget_code}</strong><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{bl.description}</div></td>
                        <td>{bl.project_code}</td>
                        <td>{bl.cost_category}</td>
                        <td>{bl.currency} {Number(bl.approved_amount).toLocaleString()}</td>
                        <td>{Number(bl.actual_expenditure).toLocaleString()}</td>
                        <td>{Number(bl.active_commitments).toLocaleString()}</td>
                        <td><strong>{Number(bl.available_budget).toLocaleString()}</strong></td>
                        <td>{bl.utilization_percent}%</td>
                        {canEdit && <td><button type="button" className="erp-btn" onClick={() => { setRevLine(bl); setRevForm({ proposed_amount: String(bl.approved_amount), reason: '' }); }}>Revise</button></td>}
                      </tr>
                    )) : <tr><td colSpan={9}>No budget lines defined yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'donors' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Register Donor</h2>
                  <form onSubmit={createDonor} className="erp-form-grid">
                    <div className="erp-field"><label>Donor Name *</label><input required value={donorForm.name} onChange={(e) => setDonorForm({ ...donorForm, name: e.target.value })} /></div>
                    <div className="erp-field"><label>Code</label><input value={donorForm.code} onChange={(e) => setDonorForm({ ...donorForm, code: e.target.value })} placeholder="Auto" /></div>
                    <div className="erp-field"><label>Contact Person</label><input value={donorForm.contact_person} onChange={(e) => setDonorForm({ ...donorForm, contact_person: e.target.value })} /></div>
                    <div className="erp-field"><label>Email</label><input type="email" value={donorForm.email} onChange={(e) => setDonorForm({ ...donorForm, email: e.target.value })} /></div>
                    <div className="erp-field"><label>Currency</label><select value={donorForm.default_currency} onChange={(e) => setDonorForm({ ...donorForm, default_currency: e.target.value })}><option value="USD">USD</option><option value="KES">KES</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Register Donor</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Code</th><th>Donor Name</th><th>Type</th><th>Contact</th><th>Default Currency</th></tr></thead>
                  <tbody>
                    {(data?.donors || []).length ? data.donors.map((d) => (
                      <tr key={d.id}><td><code>{d.code}</code></td><td><strong>{d.name}</strong></td><td>{d.donor_type}</td><td>{d.contact_person} {d.email ? `(${d.email})` : ''}</td><td>{d.default_currency}</td></tr>
                    )) : <tr><td colSpan={5}>No donors registered yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {trancheGrant && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '480px' }}>
            <h2 style={{ marginTop: 0 }}>Record Grant Tranche: {trancheGrant.grant_code}</h2>
            <form onSubmit={saveTranche} className="erp-form-grid">
              <div className="erp-field"><label>Expected Amount</label><input type="number" step="0.01" required value={trancheForm.expected_amount} onChange={(e) => setTrancheForm({ ...trancheForm, expected_amount: e.target.value })} /></div>
              <div className="erp-field"><label>Actual Received</label><input type="number" step="0.01" value={trancheForm.actual_amount} onChange={(e) => setTrancheForm({ ...trancheForm, actual_amount: e.target.value })} /></div>
              <div className="erp-field"><label>Expected Date</label><input type="date" required value={trancheForm.expected_date} onChange={(e) => setTrancheForm({ ...trancheForm, expected_date: e.target.value })} /></div>
              <div className="erp-field"><label>Bank Reference</label><input value={trancheForm.reference_number} onChange={(e) => setTrancheForm({ ...trancheForm, reference_number: e.target.value })} /></div>
              <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setTrancheGrant(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Tranche</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {revLine && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '480px' }}>
            <h2 style={{ marginTop: 0 }}>Budget Revision: {revLine.budget_code}</h2>
            <form onSubmit={saveRevision}>
              <div className="erp-field" style={{ marginBottom: '10px' }}><label>Proposed New Amount ({revLine.currency}) *</label><input type="number" step="0.01" required value={revForm.proposed_amount} onChange={(e) => setRevForm({ ...revForm, proposed_amount: e.target.value })} /></div>
              <div className="erp-field" style={{ marginBottom: '12px' }}><label>Revision Reason *</label><textarea required value={revForm.reason} onChange={(e) => setRevForm({ ...revForm, reason: e.target.value })} /></div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setRevLine(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Submit Revision</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
