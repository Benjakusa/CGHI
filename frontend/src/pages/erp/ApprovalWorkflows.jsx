import React, { useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

const DOC_TYPES = [
  ['travel_requisition', 'Travel Requisition'],
  ['btor', 'Back-to-Office Report'],
  ['purchase_requisition', 'Purchase Requisition'],
  ['purchase_order', 'Purchase Order'],
  ['supplier_invoice', 'Supplier Invoice'],
  ['payment_voucher', 'Payment Voucher'],
  ['supplier_bank_change', 'Supplier Bank Change'],
  ['budget_revision', 'Budget Revision'],
];

const APPROVER_TYPES = [
  ['named_user', 'Named Approver'],
  ['role_template', 'Role-Based Approver'],
  ['reporting_manager', 'Reporting Manager'],
  ['department_head', 'Department Head'],
  ['finance', 'Finance Lead'],
  ['project_lead', 'Project Lead'],
];

export default function ApprovalWorkflows() {
  const { hasPermission, refreshBootstrap } = useAuth();
  const canEdit = hasPermission('sys_approval_workflows', 'edit') || hasPermission('m11_system_settings', 'edit');
  const canCreate = hasPermission('sys_approval_workflows', 'create') || canEdit;

  const [workflows, setWorkflows] = useState([]);
  const [options, setOptions] = useState({ users: [], roles: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [wfs, opts] = await Promise.all([
        erpFetch('/api/erp/approvals/workflows'),
        erpFetch('/api/erp/approvals/approver-options'),
      ]);
      setWorkflows(wfs);
      setOptions(opts);
    } catch (e) {
      setError(e.message || 'Could not load workflows.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadAll(); }, []);

  function startCreate() {
    setEditing({
      isNew: true,
      code: '',
      name: '',
      document_type: 'purchase_requisition',
      min_amount: '',
      max_amount: '',
      currency: 'KES',
      is_active: true,
      is_confirmed: false,
      steps: [
        { step_order: 1, step_name: 'Reporting Manager Review', approver_type: 'reporting_manager', approver_user_id: '', approver_role_code: '', escalation_hours: 48, allow_delegation: true },
      ],
    });
  }

  function startEdit(wf) {
    setEditing({
      ...wf,
      isNew: false,
      min_amount: wf.min_amount ?? '',
      max_amount: wf.max_amount ?? '',
      steps: (wf.steps || []).map((s, idx) => ({
        step_order: s.step_order || idx + 1,
        step_name: s.step_name || `Step ${idx + 1}`,
        approver_type: s.approver_type || 'role_template',
        approver_user_id: s.approver_user_id || '',
        approver_role_code: s.approver_role_code || '',
        escalation_hours: s.escalation_hours || 48,
        allow_delegation: s.allow_delegation !== false,
      })),
    });
  }

  function addStep() {
    setEditing((prev) => ({
      ...prev,
      steps: [
        ...prev.steps,
        {
          step_order: prev.steps.length + 1,
          step_name: `Approval Stage ${prev.steps.length + 1}`,
          approver_type: 'role_template',
          approver_user_id: '',
          approver_role_code: options.roles[0]?.code || '',
          escalation_hours: 48,
          allow_delegation: true,
        },
      ],
    }));
  }

  function updateStep(index, patch) {
    setEditing((prev) => ({
      ...prev,
      steps: prev.steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)),
    }));
  }

  function removeStep(index) {
    setEditing((prev) => ({
      ...prev,
      steps: prev.steps.filter((_, idx) => idx !== index).map((s, idx) => ({ ...s, step_order: idx + 1 })),
    }));
  }

  async function saveWorkflow(e) {
    e.preventDefault();
    setError('');
    setMsg('');
    const payload = {
      code: editing.code.trim(),
      name: editing.name.trim(),
      document_type: editing.document_type,
      min_amount: editing.min_amount === '' ? null : Number(editing.min_amount),
      max_amount: editing.max_amount === '' ? null : Number(editing.max_amount),
      currency: editing.currency || 'KES',
      is_active: Boolean(editing.is_active),
      is_confirmed: Boolean(editing.is_confirmed),
      steps: editing.steps.map((s, idx) => ({
        step_order: idx + 1,
        step_name: s.step_name,
        approver_type: s.approver_type,
        approver_user_id: s.approver_type === 'named_user' && s.approver_user_id ? Number(s.approver_user_id) : null,
        approver_role_code: s.approver_type === 'role_template' && s.approver_role_code ? s.approver_role_code : null,
        escalation_hours: Number(s.escalation_hours) || 48,
        allow_delegation: Boolean(s.allow_delegation),
      })),
    };
    try {
      if (editing.isNew) {
        await erpFetch('/api/erp/approvals/workflows', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`Workflow "${payload.name}" created.`);
      } else {
        await erpFetch(`/api/erp/approvals/workflows/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`Workflow "${payload.name}" updated.`);
      }
      setEditing(null);
      await loadAll();
      await refreshBootstrap();
    } catch (err) {
      setError(err.message || 'Could not save workflow.');
    }
  }

  async function toggleActive(wf) {
    setError('');
    setMsg('');
    try {
      await erpFetch(`/api/erp/approvals/workflows/${wf.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !wf.is_active }),
      });
      setMsg(`Workflow "${wf.name}" ${!wf.is_active ? 'enabled' : 'disabled'}.`);
      await loadAll();
      await refreshBootstrap();
    } catch (err) {
      setError(err.message || 'Failed to update status.');
    }
  }

  async function confirmWorkflow(wf) {
    setError('');
    setMsg('');
    try {
      await erpFetch(`/api/erp/approvals/workflows/${wf.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_confirmed: !wf.is_confirmed }),
      });
      setMsg(`Workflow "${wf.name}" marked ${!wf.is_confirmed ? 'confirmed' : 'unconfirmed'}.`);
      await loadAll();
      await refreshBootstrap();
    } catch (err) {
      setError(err.message || 'Failed to update confirmation.');
    }
  }

  return (
    <ErpLayout
      title="Approval Workflows"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Approval Workflows' }]}
      actions={canCreate && <button type="button" className="erp-btn erp-btn-primary" onClick={startCreate}>+ New Workflow</button>}
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-alert erp-alert-info">
        Super Administrators configure workflows and explicit approver assignments here, but cannot self-approve or approve transactions without an explicit workflow step assignment. Unconfirmed workflows block live financial bypasses.
      </div>

      <div className="erp-card">
        {loading ? (
          <div>Loading approval workflows…</div>
        ) : (
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Document Type</th>
                  <th>Amount Band</th>
                  <th>Stages & Approvers</th>
                  <th>Policy</th>
                  <th>Status</th>
                  {canEdit && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {workflows.map((wf) => (
                  <tr key={wf.id}>
                    <td><strong>{wf.name}</strong><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{wf.code}</div></td>
                    <td><code>{wf.document_type}</code></td>
                    <td>{wf.min_amount != null || wf.max_amount != null ? `${wf.currency} ${wf.min_amount ?? 0} – ${wf.max_amount ?? '∞'}` : `${wf.currency} Any`}</td>
                    <td>
                      {wf.steps?.length ? wf.steps.map((s) => (
                        <div key={s.id} style={{ fontSize: '0.78rem' }}>
                          {s.step_order}. {s.step_name}: <strong>{s.approver_user_name || s.approver_role_code || s.approver_type}</strong>
                        </div>
                      )) : <span style={{ color: 'var(--ink-muted)' }}>No stages defined</span>}
                    </td>
                    <td>
                      <span className={`erp-tag ${wf.is_confirmed ? 'is-ok' : 'is-warn'}`}>
                        {wf.is_confirmed ? 'Confirmed' : 'Pending confirmation'}
                      </span>
                    </td>
                    <td>
                      <span className={`erp-tag ${wf.is_active ? 'is-ok' : 'is-danger'}`}>
                        {wf.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    {canEdit && (
                      <td>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <button type="button" className="erp-btn erp-btn-secondary" onClick={() => startEdit(wf)}>Edit</button>
                          <button type="button" className="erp-btn erp-btn-secondary" onClick={() => toggleActive(wf)}>
                            {wf.is_active ? 'Disable' : 'Enable'}
                          </button>
                          <button type="button" className="erp-btn erp-btn-secondary" onClick={() => confirmWorkflow(wf)}>
                            {wf.is_confirmed ? 'Unconfirm' : 'Confirm'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit Approval Workflow">
          <div className="erp-modal">
            <h2 style={{ marginTop: 0 }}>{editing.isNew ? 'Create Approval Workflow' : `Edit Workflow: ${editing.name}`}</h2>
            <form onSubmit={saveWorkflow}>
              <div className="erp-form-grid">
                <div className="erp-field">
                  <label>Workflow Code *</label>
                  <input required disabled={!editing.isNew} value={editing.code} onChange={(e) => setEditing((p) => ({ ...p, code: e.target.value }))} />
                </div>
                <div className="erp-field">
                  <label>Workflow Name *</label>
                  <input required value={editing.name} onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))} />
                </div>
                <div className="erp-field">
                  <label>Document Type *</label>
                  <select disabled={!editing.isNew} value={editing.document_type} onChange={(e) => setEditing((p) => ({ ...p, document_type: e.target.value }))}>
                    {DOC_TYPES.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                  </select>
                </div>
                <div className="erp-field">
                  <label>Currency</label>
                  <select value={editing.currency} onChange={(e) => setEditing((p) => ({ ...p, currency: e.target.value }))}>
                    <option value="KES">KES</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                </div>
                <div className="erp-field">
                  <label>Minimum Amount</label>
                  <input type="number" step="0.01" value={editing.min_amount} onChange={(e) => setEditing((p) => ({ ...p, min_amount: e.target.value }))} placeholder="0" />
                </div>
                <div className="erp-field">
                  <label>Maximum Amount</label>
                  <input type="number" step="0.01" value={editing.max_amount} onChange={(e) => setEditing((p) => ({ ...p, max_amount: e.target.value }))} placeholder="No limit" />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '16px', margin: '10px 0 14px', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <input type="checkbox" checked={Boolean(editing.is_active)} onChange={(e) => setEditing((p) => ({ ...p, is_active: e.target.checked }))} />
                  Workflow Enabled
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <input type="checkbox" checked={Boolean(editing.is_confirmed)} onChange={(e) => setEditing((p) => ({ ...p, is_confirmed: e.target.checked }))} />
                  CGP Management Confirmed
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <h3 style={{ margin: 0 }}>Approval Stages ({editing.steps.length})</h3>
                <button type="button" className="erp-btn erp-btn-secondary" onClick={addStep}>+ Add Stage</button>
              </div>

              <div style={{ display: 'grid', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
                {editing.steps.map((s, idx) => (
                  <div key={idx} style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '10px', background: '#f8fafc' }}>
                    <div className="erp-form-grid">
                      <div className="erp-field">
                        <label>Stage {idx + 1} Name</label>
                        <input value={s.step_name} onChange={(e) => updateStep(idx, { step_name: e.target.value })} />
                      </div>
                      <div className="erp-field">
                        <label>Approver Assignment Type</label>
                        <select value={s.approver_type} onChange={(e) => updateStep(idx, { approver_type: e.target.value })}>
                          {APPROVER_TYPES.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                        </select>
                      </div>
                      {s.approver_type === 'named_user' && (
                        <div className="erp-field">
                          <label>Explicit Named Approver</label>
                          <select value={s.approver_user_id} onChange={(e) => updateStep(idx, { approver_user_id: e.target.value })}>
                            <option value="">-- Select User --</option>
                            {options.users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
                          </select>
                        </div>
                      )}
                      {s.approver_type === 'role_template' && (
                        <div className="erp-field">
                          <label>Role Template</label>
                          <select value={s.approver_role_code} onChange={(e) => updateStep(idx, { approver_role_code: e.target.value })}>
                            <option value="">-- Select Role --</option>
                            {options.roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                          </select>
                        </div>
                      )}
                      <div className="erp-field">
                        <label>Escalation (Hours)</label>
                        <input type="number" min="1" value={s.escalation_hours} onChange={(e) => updateStep(idx, { escalation_hours: e.target.value })} />
                      </div>
                    </div>
                    {editing.steps.length > 1 && (
                      <button type="button" className="erp-btn erp-btn-secondary" onClick={() => removeStep(idx)} style={{ marginTop: '6px' }}>
                        Remove Stage
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
                <button type="button" className="erp-btn erp-btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Save Workflow</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
