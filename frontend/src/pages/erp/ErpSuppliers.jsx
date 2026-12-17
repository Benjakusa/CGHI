import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpSuppliers() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m5_suppliers', 'create');
  const canEdit = hasPermission('m5_suppliers', 'edit');
  const canApprove = hasPermission('m5_suppliers', 'approve');

  const [tab, setTab] = useState('directory');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [supForm, setSupForm] = useState({ legal_name: '', category: 'goods_services', contact_person: '', email: '', phone: '', tax_pin: '', bank_name: '', bank_account_number: '', payment_preference: 'bank_transfer' });
  const [bankTarget, setBankTarget] = useState(null);
  const [bankForm, setBankForm] = useState({ new_bank_name: '', new_account_holder: '', new_account_number: '', reason: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await erpFetch('/api/erp/suppliers')); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createSupplier(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/suppliers', { method: 'POST', idempotencyKey: newIdempotencyKey(), body: supForm });
      setSupForm({ legal_name: '', category: 'goods_services', contact_person: '', email: '', phone: '', tax_pin: '', bank_name: '', bank_account_number: '', payment_preference: 'bank_transfer' });
      setMsg('Supplier submitted for onboarding vetting.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function updateStatus(id, status) {
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/suppliers/${id}/status`, { method: 'POST', body: { status } });
      setMsg(`Supplier marked ${status}.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitBankChange(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/suppliers/${bankTarget.id}/bank-change`, { method: 'POST', body: bankForm });
      setBankTarget(null);
      setMsg('Bank change submitted for independent verification.');
      await load();
    } catch (err) { setError(err.message); }
  }

  async function decideBankChange(id, decision) {
    setError(''); setMsg('');
    try {
      await erpFetch(`/api/erp/suppliers/bank-changes/${id}/decision`, { method: 'POST', body: { decision } });
      setMsg(`Bank detail change ${decision}d.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  const sups = data?.suppliers || [];

  return (
    <ErpLayout title="Supplier Management" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Suppliers' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Total Suppliers</span><strong className="erp-kpi-value">{sups.length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Approved / Preferred</span><strong className="erp-kpi-value">{sups.filter((s) => ['approved', 'preferred'].includes(s.status)).length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Awaiting Vetting</span><strong className="erp-kpi-value">{sups.filter((s) => ['draft', 'submitted', 'verification', 'pending_approval'].includes(s.status)).length}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Docs Expiring ≤60d</span><strong className="erp-kpi-value">{data?.expiringDocs?.length || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Pending Bank Controls</span><strong className="erp-kpi-value">{(data?.bankChanges || []).filter((b) => b.status === 'pending_approval').length}</strong></div>
      </div>

      <div className="erp-tabs">
        <button type="button" className={`erp-btn${tab === 'directory' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('directory')}>Supplier Directory ({sups.length})</button>
        <button type="button" className={`erp-btn${tab === 'bank' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('bank')}>Bank Detail Controls ({data?.bankChanges?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'docs' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('docs')}>Expiring Docs ({data?.expiringDocs?.length || 0})</button>
      </div>

      {loading ? <div className="erp-card">Loading suppliers…</div> : (
        <>
          {tab === 'directory' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Onboard New Supplier</h2>
                  <form onSubmit={createSupplier} className="erp-form-grid">
                    <div className="erp-field"><label>Legal Name *</label><input required value={supForm.legal_name} onChange={(e) => setSupForm({ ...supForm, legal_name: e.target.value })} /></div>
                    <div className="erp-field"><label>Category</label><input value={supForm.category} onChange={(e) => setSupForm({ ...supForm, category: e.target.value })} /></div>
                    <div className="erp-field"><label>Contact Person</label><input value={supForm.contact_person} onChange={(e) => setSupForm({ ...supForm, contact_person: e.target.value })} /></div>
                    <div className="erp-field"><label>Email</label><input type="email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} /></div>
                    <div className="erp-field"><label>Tax PIN</label><input value={supForm.tax_pin} onChange={(e) => setSupForm({ ...supForm, tax_pin: e.target.value })} /></div>
                    <div className="erp-field"><label>Bank Name</label><input value={supForm.bank_name} onChange={(e) => setSupForm({ ...supForm, bank_name: e.target.value })} /></div>
                    <div className="erp-field"><label>Account Number</label><input value={supForm.bank_account_number} onChange={(e) => setSupForm({ ...supForm, bank_account_number: e.target.value })} /></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Register Supplier</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Supplier</th><th>Tax &amp; Contact</th><th>Bank / Payment</th><th>Rating</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {sups.length ? sups.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.legal_name}</strong><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{s.supplier_code} · {s.category}</div></td>
                        <td><div>{s.tax_pin || 'No PIN'}</div><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{s.contact_person} {s.email}</div></td>
                        <td><div>{s.bank_name || s.payment_preference}</div><div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{s.bank_account_number || '—'}</div></td>
                        <td>{s.avg_rating ? `${s.avg_rating}/5` : '—'}</td>
                        <td><span className="erp-tag">{s.status}</span></td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {canApprove && ['draft', 'submitted', 'verification', 'pending_approval'].includes(s.status) && (
                              <button type="button" className="erp-btn erp-btn-primary" onClick={() => updateStatus(s.id, 'approved')}>Approve</button>
                            )}
                            {canEdit && (
                              <button type="button" className="erp-btn" onClick={() => { setBankTarget(s); setBankForm({ new_bank_name: '', new_account_holder: s.legal_name, new_account_number: '', reason: '' }); }}>Change Bank</button>
                            )}
                            {canEdit && s.status !== 'blacklisted' && (
                              <button type="button" className="erp-btn" onClick={() => updateStatus(s.id, s.status === 'suspended' ? 'approved' : 'suspended')}>
                                {s.status === 'suspended' ? 'Reinstate' : 'Suspend'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )) : <tr><td colSpan={6}>No suppliers registered yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'bank' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Supplier</th><th>New Bank Details</th><th>Reason</th><th>Submitted By</th><th>Status</th>{canApprove && <th>Verify</th>}</tr></thead>
                <tbody>
                  {(data?.bankChanges || []).length ? data.bankChanges.map((bc) => (
                    <tr key={bc.id}>
                      <td><strong>{bc.supplier_name}</strong></td>
                      <td>{bc.new_bank_name} — {bc.new_account_holder} ({bc.new_account_number})</td>
                      <td>{bc.reason}</td>
                      <td>{bc.submitted_by_name}</td>
                      <td><span className="erp-tag">{bc.status}</span></td>
                      {canApprove && (
                        <td>
                          {bc.status === 'pending_approval' && (
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button type="button" className="erp-btn erp-btn-primary" onClick={() => decideBankChange(bc.id, 'approve')}>Approve</button>
                              <button type="button" className="erp-btn erp-btn-danger" onClick={() => decideBankChange(bc.id, 'reject')}>Reject</button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  )) : <tr><td colSpan={6}>No supplier bank detail change requests recorded.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'docs' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Supplier</th><th>Document Type</th><th>Number</th><th>Expiry Date</th></tr></thead>
                <tbody>
                  {(data?.expiringDocs || []).length ? data.expiringDocs.map((d) => (
                    <tr key={d.id}><td>{d.supplier_name} ({d.supplier_code})</td><td>{d.doc_type}</td><td>{d.document_number}</td><td>{String(d.expiry_date).slice(0, 10)}</td></tr>
                  )) : <tr><td colSpan={4}>No supplier compliance documents expiring within 60 days.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {bankTarget && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '480px' }}>
            <h2 style={{ marginTop: 0 }}>Controlled Bank Update: {bankTarget.legal_name}</h2>
            <form onSubmit={submitBankChange} className="erp-form-grid">
              <div className="erp-field"><label>New Bank Name *</label><input required value={bankForm.new_bank_name} onChange={(e) => setBankForm({ ...bankForm, new_bank_name: e.target.value })} /></div>
              <div className="erp-field"><label>Account Holder *</label><input required value={bankForm.new_account_holder} onChange={(e) => setBankForm({ ...bankForm, new_account_holder: e.target.value })} /></div>
              <div className="erp-field"><label>Account Number *</label><input required value={bankForm.new_account_number} onChange={(e) => setBankForm({ ...bankForm, new_account_number: e.target.value })} /></div>
              <div className="erp-field"><label>Verification Reason *</label><input required value={bankForm.reason} onChange={(e) => setBankForm({ ...bankForm, reason: e.target.value })} /></div>
              <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setBankTarget(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Submit for Independent Verification</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
