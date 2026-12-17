import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpPayments() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('m7_payments', 'create');
  const canSubmit = hasPermission('m7_payments', 'submit');
  const canEdit = hasPermission('m7_payments', 'edit');

  const [tab, setTab] = useState('vouchers');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const [payForm, setPayForm] = useState({ payment_type: 'supplier_payment', invoice_id: '', payee_name: '', amount: '', payment_method: 'bank_transfer', justification: '' });
  const [execTarget, setExecTarget] = useState(null);
  const [execForm, setExecForm] = useState({ financial_account_id: '', external_reference: '' });
  const [pcForm, setPcForm] = useState({ financial_account_id: '', txn_type: 'expense', amount: '', description: '', receipt_ref: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await erpFetch('/api/erp/payments')); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  function onSelectInvoice(invId) {
    const inv = (data?.payableInvoices || []).find((i) => String(i.id) === String(invId));
    setPayForm((prev) => ({
      ...prev,
      invoice_id: invId,
      payee_name: inv ? inv.supplier_name : '',
      amount: inv ? String(inv.remaining) : '',
      justification: inv ? `Settlement for ${inv.inv_number} (${inv.supplier_invoice_number})` : '',
    }));
  }

  async function createPayment(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const p = await erpFetch('/api/erp/payments', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...payForm,
          invoice_id: payForm.invoice_id ? Number(payForm.invoice_id) : null,
          amount: Number(payForm.amount),
        },
      });
      setPayForm({ payment_type: 'supplier_payment', invoice_id: '', payee_name: '', amount: '', payment_method: 'bank_transfer', justification: '' });
      setMsg(`Payment voucher ${p.pay_number} drafted.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function submitPayment(id) {
    setError(''); setMsg('');
    try {
      const res = await erpFetch(`/api/erp/payments/${id}/submit`, { method: 'POST' });
      setMsg(`Payment ${res.payment.pay_number} submitted for approval.`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function executePayment(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const p = await erpFetch(`/api/erp/payments/${execTarget.id}/execute`, { method: 'POST', body: execForm });
      setExecTarget(null);
      setMsg(`Payment ${p.pay_number} executed (Ref: ${p.external_reference}).`);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function recordPettyCash(e) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      await erpFetch('/api/erp/payments/petty-cash', { method: 'POST', body: pcForm });
      setPcForm({ financial_account_id: '', txn_type: 'expense', amount: '', description: '', receipt_ref: '' });
      setMsg('Petty cash movement recorded.');
      await load();
    } catch (err) { setError(err.message); }
  }

  const k = data?.kpis || {};
  const pettyAccounts = (data?.accounts || []).filter((a) => a.account_type === 'petty_cash');

  return (
    <ErpLayout title="Payments, Advances & Petty Cash" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Payments' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-kpi-grid erp-admin-kpis">
        <div className="erp-kpi-card"><span className="erp-kpi-label">Awaiting Approval</span><strong className="erp-kpi-value">{k.awaitingApproval || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Ready for Execution</span><strong className="erp-kpi-value">{k.readyToExecute || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Completed / Reconciled</span><strong className="erp-kpi-value">{k.paidCount || 0}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Outstanding Advances</span><strong className="erp-kpi-value">{Number(k.outstandingAdvancesTotal || 0).toLocaleString()}</strong></div>
        <div className="erp-kpi-card"><span className="erp-kpi-label">Petty Cash Float</span><strong className="erp-kpi-value">{Number(k.pettyCashBalance || 0).toLocaleString()}</strong></div>
      </div>

      <div className="erp-tabs">
        <button type="button" className={`erp-btn${tab === 'vouchers' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('vouchers')}>Payment Vouchers ({data?.payments?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'advances' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('advances')}>Staff Advances Ledger ({data?.advances?.length || 0})</button>
        <button type="button" className={`erp-btn${tab === 'petty' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('petty')}>Petty Cash &amp; Accounts ({data?.accounts?.length || 0})</button>
      </div>

      {loading ? <div className="erp-card">Loading payments and advances…</div> : (
        <>
          {tab === 'vouchers' && (
            <>
              {canCreate && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Create Payment Voucher</h2>
                  <form onSubmit={createPayment} className="erp-form-grid">
                    <div className="erp-field"><label>Approved Payable Invoice</label><select value={payForm.invoice_id} onChange={(e) => onSelectInvoice(e.target.value)}><option value="">Select invoice or enter custom payee…</option>{(data?.payableInvoices || []).map((i) => <option key={i.id} value={i.id}>{i.inv_number} — {i.supplier_name} (Bal: {i.currency} {Number(i.remaining).toLocaleString()})</option>)}</select></div>
                    <div className="erp-field"><label>Payment Type</label><select value={payForm.payment_type} onChange={(e) => setPayForm({ ...payForm, payment_type: e.target.value })}><option value="supplier_payment">Supplier Payment</option><option value="staff_reimbursement">Staff Reimbursement</option><option value="travel_advance">Travel Advance</option><option value="partner_support">Partner Support</option></select></div>
                    <div className="erp-field"><label>Payee *</label><input required value={payForm.payee_name} onChange={(e) => setPayForm({ ...payForm, payee_name: e.target.value })} /></div>
                    <div className="erp-field"><label>Amount *</label><input type="number" step="0.01" required value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} /></div>
                    <div className="erp-field"><label>Method</label><select value={payForm.payment_method} onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value })}><option value="bank_transfer">Bank Transfer</option><option value="mpesa">M-Pesa</option><option value="cheque">Cheque</option><option value="petty_cash">Petty Cash</option></select></div>
                    <div className="erp-field"><label>Justification *</label><input required value={payForm.justification} onChange={(e) => setPayForm({ ...payForm, justification: e.target.value })} /></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Draft Voucher</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Voucher #</th><th>Payee &amp; Source</th><th>Amount</th><th>Method &amp; Reference</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {(data?.payments || []).length ? data.payments.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.pay_number}</strong></td>
                        <td>{p.payee_name}<div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{p.payment_type} {p.source_number ? `· ${p.source_number}` : ''}</div></td>
                        <td>{p.currency} {Number(p.amount).toLocaleString()}</td>
                        <td>{p.payment_method}{p.external_reference ? ` · Ref: ${p.external_reference}` : ''}</td>
                        <td><span className="erp-tag">{p.status}</span></td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {canSubmit && p.status === 'draft' && <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitPayment(p.id)}>Submit</button>}
                            {canEdit && ['approved', 'scheduled', 'failed'].includes(p.status) && <button type="button" className="erp-btn erp-btn-primary" onClick={() => { setExecTarget(p); setExecForm({ financial_account_id: data?.accounts?.[0]?.id || '', external_reference: '' }); }}>Record Execution</button>}
                          </div>
                        </td>
                      </tr>
                    )) : <tr><td colSpan={6}>No payment vouchers yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'advances' && (
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead><tr><th>Advance #</th><th>Staff Member</th><th>Travel / BTOR</th><th>Original</th><th>Retired</th><th>Outstanding</th><th>Status</th></tr></thead>
                <tbody>
                  {(data?.advances || []).length ? data.advances.map((a) => (
                    <tr key={a.id}>
                      <td><strong>{a.advance_number}</strong></td>
                      <td>{a.staff_name}</td>
                      <td>{a.tr_number || '—'} {a.btor_number ? `→ ${a.btor_number}` : ''}</td>
                      <td>{a.currency} {Number(a.original_amount).toLocaleString()}</td>
                      <td>{Number(a.amount_retired).toLocaleString()}</td>
                      <td><strong>{Number(a.outstanding_balance).toLocaleString()}</strong></td>
                      <td><span className="erp-tag">{a.status}</span></td>
                    </tr>
                  )) : <tr><td colSpan={7}>No staff advances recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'petty' && (
            <>
              {canCreate && pettyAccounts.length > 0 && (
                <div className="erp-card" style={{ marginBottom: '12px' }}>
                  <h2 style={{ marginTop: 0 }}>Record Petty Cash Transaction</h2>
                  <form onSubmit={recordPettyCash} className="erp-form-grid">
                    <div className="erp-field"><label>Petty Cash Account *</label><select required value={pcForm.financial_account_id} onChange={(e) => setPcForm({ ...pcForm, financial_account_id: e.target.value })}><option value="">Select box…</option>{pettyAccounts.map((a) => <option key={a.id} value={a.id}>{a.account_name} (Bal: {a.currency} {Number(a.current_balance).toLocaleString()})</option>)}</select></div>
                    <div className="erp-field"><label>Type</label><select value={pcForm.txn_type} onChange={(e) => setPcForm({ ...pcForm, txn_type: e.target.value })}><option value="expense">Expense (-)</option><option value="replenishment">Replenishment (+)</option><option value="opening">Opening Float (+)</option></select></div>
                    <div className="erp-field"><label>Amount *</label><input type="number" step="0.01" required value={pcForm.amount} onChange={(e) => setPcForm({ ...pcForm, amount: e.target.value })} /></div>
                    <div className="erp-field"><label>Description *</label><input required value={pcForm.description} onChange={(e) => setPcForm({ ...pcForm, description: e.target.value })} /></div>
                    <div className="erp-field"><label>Receipt Ref</label><input value={pcForm.receipt_ref} onChange={(e) => setPcForm({ ...pcForm, receipt_ref: e.target.value })} /></div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}><button type="submit" className="erp-btn erp-btn-primary">Record Petty Cash</button></div>
                  </form>
                </div>
              )}
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead><tr><th>Date</th><th>Account</th><th>Type</th><th>Description</th><th>Receipt</th><th>Amount</th></tr></thead>
                  <tbody>
                    {(data?.pettyCashTxns || []).length ? data.pettyCashTxns.map((t) => (
                      <tr key={t.id}><td>{String(t.txn_date).slice(0, 10)}</td><td>{t.account_name}</td><td>{t.txn_type}</td><td>{t.description}</td><td>{t.receipt_ref || '—'}</td><td>{t.currency} {Number(t.amount).toLocaleString()}</td></tr>
                    )) : <tr><td colSpan={6}>No petty cash movements recorded yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {execTarget && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '480px' }}>
            <h2 style={{ marginTop: 0 }}>Execute Payment: {execTarget.pay_number}</h2>
            <p style={{ color: 'var(--ink-muted)' }}>Payee: {execTarget.payee_name} · {execTarget.currency} {Number(execTarget.amount).toLocaleString()}</p>
            <form onSubmit={executePayment} className="erp-form-grid">
              <div className="erp-field"><label>Financial Account *</label><select required value={execForm.financial_account_id} onChange={(e) => setExecForm({ ...execForm, financial_account_id: e.target.value })}>{(data?.accounts || []).map((a) => <option key={a.id} value={a.id}>{a.account_name}</option>)}</select></div>
              <div className="erp-field"><label>Bank / M-Pesa Reference *</label><input required value={execForm.external_reference} onChange={(e) => setExecForm({ ...execForm, external_reference: e.target.value })} placeholder="MPESA-TXN-88412" /></div>
              <div style={{ gridColumn: '1/-1', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="erp-btn" onClick={() => setExecTarget(null)}>Cancel</button>
                <button type="submit" className="erp-btn erp-btn-primary">Confirm Payment Executed</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
