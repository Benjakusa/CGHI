import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import ErpTeamChat from './ErpTeamChat';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpNotifications() {
  const { hasPermission, refreshBootstrap } = useAuth();
  const [items, setItems] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [tab, setTab] = useState('inbox');
  const [typeFilter, setTypeFilter] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unreadChatMessages, setUnreadChatMessages] = useState(0);

  const canManageOutbox = hasPermission('sys_settings', 'view');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (typeFilter) params.set('type', typeFilter);
      if (unreadOnly) params.set('unread', 'true');
      const qs = params.toString() ? `?${params.toString()}` : '';
      const list = await erpFetch(`/api/erp/notifications${qs}`);
      setItems(list);
      if (canManageOutbox) {
        setOutbox(await erpFetch('/api/erp/notifications/outbox'));
      }
    } catch (err) {
      setError(err.message);
    }
  }, [canManageOutbox, typeFilter, unreadOnly]);

  useEffect(() => { load(); }, [load]);

  async function markRead(id) {
    await erpFetch(`/api/erp/notifications/${id}/read`, { method: 'POST' });
    await load();
    await refreshBootstrap();
  }

  async function markAllRead() {
    await erpFetch('/api/erp/notifications/read-all', { method: 'POST' });
    await load();
    await refreshBootstrap();
  }

  async function processOutbox() {
    setNotice('');
    try {
      const res = await erpFetch('/api/erp/notifications/outbox/process', { method: 'POST' });
      setNotice(`Outbox processed ${res.processed} queued message(s).`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout title="Notifications & Email Outbox" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Notifications' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {notice && <div className="erp-alert">{notice}</div>}

      <div className="erp-tabs" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className={`erp-btn${tab === 'inbox' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('inbox')}>
            In-App Notifications ({items.length})
          </button>
          <button type="button" className={`erp-btn${tab === 'chat' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('chat')}>
            Team Chat{unreadChatMessages > 0 ? ` (${unreadChatMessages})` : ''}
          </button>
          {canManageOutbox && (
            <button type="button" className={`erp-btn${tab === 'outbox' ? ' erp-btn-primary' : ''}`} onClick={() => setTab('outbox')}>
              Email Outbox ({outbox.length})
            </button>
          )}
        </div>
        {tab === 'inbox' ? (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border)' }} aria-label="Filter notifications by type">
              <option value="">All Types</option>
              <option value="approval_assigned">Approval Assigned</option>
              <option value="approval_approved">Approval Approved</option>
              <option value="approval_rejected">Approval Rejected</option>
              <option value="approval_returned">Returned for Correction</option>
              <option value="user_invited">User Account</option>
            </select>
            <label style={{ display: 'inline-flex', gap: '5px', alignItems: 'center', fontSize: '0.84rem' }}>
              <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
              Unread only
            </label>
            <button type="button" className="erp-btn" onClick={markAllRead}>Mark All Read</button>
          </div>
        ) : tab === 'outbox' ? (
          hasPermission('sys_settings', 'edit') && (
            <button type="button" className="erp-btn erp-btn-primary" onClick={processOutbox}>Process Email Outbox</button>
          )
        ) : null}
      </div>

      {tab === 'chat' ? <ErpTeamChat onUnreadChange={setUnreadChatMessages} /> : tab === 'inbox' ? (
        <div className="erp-card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {items.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--ink-muted)' }}>No notifications yet.</p>
          ) : items.map((n) => (
            <div key={n.id} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '6px', background: n.is_read ? '#ffffff' : '#f0f9ff', display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{n.title}</div>
                <div style={{ fontSize: '0.85rem', color: 'var(--ink-muted)', marginTop: '3px' }}>{n.message}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', marginTop: '4px' }}>
                  {new Date(n.created_at).toLocaleString()} · {n.module_code}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {n.action_url && <Link to={n.action_url} className="erp-btn">Open</Link>}
                {!n.is_read && <button type="button" className="erp-btn" onClick={() => markRead(n.id)}>Mark Read</button>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Recipient</th>
                <th>Subject</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Last Error</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {outbox.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No queued emails.</td></tr>
              ) : outbox.map((o) => (
                <tr key={o.id}>
                  <td>{o.recipient_email}</td>
                  <td>{o.subject}</td>
                  <td><span className={`erp-tag${o.status === 'sent' ? ' erp-tag-ok' : o.status === 'failed' || o.status === 'dead' ? ' erp-tag-danger' : ''}`}>{o.status}</span></td>
                  <td>{o.attempts}/{o.max_attempts}</td>
                  <td style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{o.last_error || '—'}</td>
                  <td>{new Date(o.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ErpLayout>
  );
}
