import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpApprovals() {
  const { hasPermission, refreshBootstrap } = useAuth();
  const [tab, setTab] = useState('queue');
  const [queue, setQueue] = useState([]);
  const [requests, setRequests] = useState([]);
  const [delegations, setDelegations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [q, r, d] = await Promise.all([
        erpFetch('/api/erp/approvals/queue'),
        erpFetch('/api/erp/approvals/requests'),
        erpFetch('/api/erp/approvals/delegations'),
      ]);
      setQueue(q);
      setRequests(r);
      setDelegations(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  async function openDetail(id) {
    try {
      const detail = await erpFetch(`/api/erp/approvals/requests/${id}`);
      setSelected(detail);
      setComment('');
    } catch (err) {
      setError(err.message);
    }
  }

  async function submitDecision(decision) {
    if (!selected) return;
    setError('');
    setNotice('');
    try {
      await erpFetch(`/api/erp/approvals/requests/${selected.id}/decision`, {
        method: 'POST',
        body: { decision, comment },
        idempotencyKey: newIdempotencyKey(),
      });
      setNotice(`Decision "${decision}" recorded.`);
      setSelected(null);
      await loadAll();
      await refreshBootstrap();
    } catch (err) {
      setError(err.message);
    }
  }

  const list = tab === 'queue' ? queue : requests;

  return (
    <ErpLayout title="Approvals Queue" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Approvals' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert">{notice}</div>}

      <div className="erp-tabs">
        <button type="button" className={`erp-btn${tab === 'queue' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('queue')}>
          Awaiting My Approval ({queue.length})
        </button>
        <button type="button" className={`erp-btn${tab === 'all' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('all')}>
          All Scoped Requests ({requests.length})
        </button>
        <button type="button" className={`erp-btn${tab === 'delegations' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('delegations')}>
          Delegations ({delegations.length})
        </button>
      </div>

      {loading ? (
        <div className="erp-card">Loading approval records…</div>
      ) : tab === 'delegations' ? (
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Delegator</th>
                <th>Delegate</th>
                <th>Document Type</th>
                <th>Window</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {delegations.length === 0 ? (
                <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No active delegations.</td></tr>
              ) : delegations.map((d) => (
                <tr key={d.id}>
                  <td>{d.delegator_name}</td>
                  <td>{d.delegate_name}</td>
                  <td>{d.document_type || 'All document types'}</td>
                  <td>{new Date(d.starts_at).toLocaleDateString()} – {new Date(d.ends_at).toLocaleDateString()}</td>
                  <td>{d.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Title</th>
                <th>Requester</th>
                <th>Amount</th>
                <th>Workflow</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No approval requests in this view.</td></tr>
              ) : list.map((r) => (
                <tr key={r.id}>
                  <td><code>{r.document_number}</code></td>
                  <td>{r.title}</td>
                  <td>{r.requester_name}</td>
                  <td>{r.currency} {Number(r.amount).toLocaleString()}</td>
                  <td>{r.workflow_name}</td>
                  <td><span className={`erp-tag${r.status === 'approved' ? ' erp-tag-ok' : r.status === 'rejected' ? ' erp-tag-danger' : ''}`}>{r.status}</span></td>
                  <td>
                    <button type="button" className="erp-btn" onClick={() => openDetail(r.id)}>
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Approval Request Detail">
          <div className="erp-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>{selected.document_number} — {selected.title}</h2>
              <button type="button" className="erp-btn" onClick={() => setSelected(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
              Requester: <strong>{selected.requester_name}</strong> · Amount: <strong>{selected.currency} {Number(selected.amount).toLocaleString()}</strong> · Status: <strong>{selected.status}</strong>
            </p>

            <h3 style={{ fontSize: '0.95rem', marginTop: '16px' }}>Approval Timeline</h3>
            <ul style={{ paddingLeft: '18px', fontSize: '0.86rem', marginBottom: '16px' }}>
              {(selected.actions || []).map((a) => (
                <li key={a.id} style={{ marginBottom: '6px' }}>
                  <strong>{a.action.toUpperCase()}</strong> by {a.actor_name} ({new Date(a.created_at).toLocaleString()})
                  {a.comment ? ` — "${a.comment}"` : ''}
                </li>
              ))}
            </ul>

            {selected.status === 'pending' && hasPermission('erp_approvals', 'approve') && (
              <div>
                <div className="erp-field">
                  <label htmlFor="approval-comment">Decision Comment (mandatory for Reject / Return)</label>
                  <textarea id="approval-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="erp-btn erp-btn-primary" onClick={() => submitDecision('approve')}>Approve</button>
                  <button type="button" className="erp-btn" onClick={() => submitDecision('return')}>Return for Correction</button>
                  <button type="button" className="erp-btn erp-btn-danger" onClick={() => submitDecision('reject')}>Reject</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
