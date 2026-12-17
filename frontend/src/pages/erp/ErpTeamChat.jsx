import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { erpFetch, fetchPrivateBlobUrl, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

function formatTime(value) {
  return value ? new Date(value).toLocaleString() : '';
}

export default function ErpTeamChat({ onUnreadChange }) {
  const { user, refreshBootstrap } = useAuth();
  const [conversations, setConversations] = useState([]);
  const [people, setPeople] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [creating, setCreating] = useState(false);
  const [chatName, setChatName] = useState('');
  const [memberIds, setMemberIds] = useState([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const messagePaneRef = useRef(null);
  const lastUnreadRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      const rows = await erpFetch('/api/erp/chat/conversations');
      setConversations(rows);
      const unread = rows.reduce((sum, item) => sum + Number(item.unread_count || 0), 0);
      onUnreadChange?.(unread);
      if (lastUnreadRef.current !== null && lastUnreadRef.current !== unread) refreshBootstrap();
      lastUnreadRef.current = unread;
      setSelectedId((current) => current || rows[0]?.id || null);
    } catch (err) {
      setError(err.message || 'Could not load team chats.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange, refreshBootstrap]);

  const loadMessages = useCallback(async (id) => {
    if (!id) return;
    try {
      const rows = await erpFetch(`/api/erp/chat/conversations/${id}/messages`);
      setMessages(rows);
      await loadConversations();
    } catch (err) {
      setError(err.message || 'Could not load messages.');
    }
  }, [loadConversations]);

  useEffect(() => {
    loadConversations();
    const interval = window.setInterval(loadConversations, 7000);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) { setMessages([]); return undefined; }
    loadMessages(selectedId);
    const interval = window.setInterval(() => loadMessages(selectedId), 4000);
    return () => window.clearInterval(interval);
  }, [selectedId, loadMessages]);

  useEffect(() => {
    const pane = messagePaneRef.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [messages]);

  const selectedConversation = conversations.find((item) => String(item.id) === String(selectedId));
  const visiblePeople = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return people.filter((person) => !q || `${person.full_name} ${person.email} ${person.department_name || ''}`.toLowerCase().includes(q));
  }, [people, memberSearch]);

  async function openCreateDialog() {
    setError('');
    setCreating(true);
    setMemberIds([]);
    setChatName('');
    try {
      setPeople(await erpFetch('/api/erp/chat/users'));
    } catch (err) {
      setError(err.message || 'Could not load team members.');
    }
  }

  async function createConversation(event) {
    event.preventDefault();
    setError('');
    try {
      const conversation = await erpFetch('/api/erp/chat/conversations', {
        method: 'POST',
        body: { name: chatName, member_ids: memberIds },
        idempotencyKey: newIdempotencyKey(),
      });
      setCreating(false);
      await loadConversations();
      setSelectedId(conversation.id);
    } catch (err) {
      setError(err.message || 'Could not create the team chat.');
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!selectedId || (!body.trim() && !file)) return;
    setSending(true);
    setError('');
    try {
      const form = new FormData();
      form.append('body', body.trim());
      if (file) form.append('file', file);
      const message = await erpFetch(`/api/erp/chat/conversations/${selectedId}/messages`, {
        method: 'POST', body: form, isFormData: true, idempotencyKey: newIdempotencyKey(),
      });
      setMessages((current) => [...current, message]);
      setBody('');
      setFile(null);
      const fileInput = document.getElementById('erp-chat-file');
      if (fileInput) fileInput.value = '';
      await loadConversations();
    } catch (err) {
      setError(err.message || 'Could not send your message.');
    } finally {
      setSending(false);
    }
  }

  async function downloadAttachment(attachment) {
    try {
      const url = await fetchPrivateBlobUrl(`/api/erp/chat/attachments/${attachment.id}/download`);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.filename || 'shared-document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || 'Could not download the shared document.');
    }
  }

  return (
    <div className="erp-chat-wrap">
      {error && <div className="erp-alert erp-alert-danger" role="alert">{error}</div>}
      <div className="erp-chat-layout">
        <aside className="erp-chat-list" aria-label="Team conversations">
          <div className="erp-chat-list-head">
            <div><h2>Team chats</h2><p>Private conversations with invited members.</p></div>
            <button type="button" className="erp-btn erp-btn-primary" onClick={openCreateDialog}>
              <i className="bi bi-plus-circle" aria-hidden="true" /> New chat
            </button>
          </div>
          <div className="erp-chat-conversations">
            {loading ? <p className="erp-empty-note">Loading conversations…</p> : conversations.length === 0 ? (
              <div className="erp-chat-empty"><i className="bi bi-envelope-paper" aria-hidden="true" /><strong>No team chats yet</strong><span>Create one and invite colleagues.</span></div>
            ) : conversations.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                className={`erp-chat-conversation${String(selectedId) === String(conversation.id) ? ' is-selected' : ''}`}
                onClick={() => setSelectedId(conversation.id)}
              >
                <span className="erp-chat-avatar"><i className="bi bi-people" aria-hidden="true" /></span>
                <span className="erp-chat-conversation-copy">
                  <strong>{conversation.name}</strong>
                  <span>{conversation.last_message ? `${conversation.last_sender_name}: ${conversation.last_message}` : `${conversation.member_count} members · Start the conversation`}</span>
                  {conversation.last_message_at && <small>{formatTime(conversation.last_message_at)}</small>}
                </span>
                {Number(conversation.unread_count) > 0 && <span className="erp-chat-unread">{conversation.unread_count}</span>}
              </button>
            ))}
          </div>
        </aside>

        <section className="erp-chat-panel" aria-label="Chat messages">
          {selectedConversation ? <>
            <header className="erp-chat-panel-head">
              <span className="erp-chat-avatar"><i className="bi bi-people" aria-hidden="true" /></span>
              <div><h2>{selectedConversation.name}</h2><p>{selectedConversation.member_count} team members</p></div>
            </header>
            <div className="erp-chat-messages" ref={messagePaneRef} aria-live="polite">
              {messages.length === 0 ? <div className="erp-chat-empty"><i className="bi bi-envelope-paper" aria-hidden="true" /><strong>No messages yet</strong><span>Send a message or share a document with this team.</span></div> : messages.map((message) => (
                <article className={`erp-chat-message${Number(message.sender_user_id) === Number(user?.id) ? ' is-mine' : ''}`} key={message.id}>
                  <div className="erp-chat-message-meta"><strong>{message.sender_name}</strong><time>{formatTime(message.created_at)}</time></div>
                  {message.body && <p>{message.body}</p>}
                  {message.attachments?.map((attachment) => (
                    <button type="button" className="erp-chat-attachment" key={attachment.id} onClick={() => downloadAttachment(attachment)}>
                      <i className="bi bi-file-earmark-arrow-down" aria-hidden="true" />
                      <span><strong>{attachment.title || attachment.filename}</strong><small>{attachment.filename} · {(Number(attachment.file_size) / 1024).toFixed(0)} KB</small></span>
                      <i className="bi bi-file-earmark-arrow-down" aria-hidden="true" />
                    </button>
                  ))}
                </article>
              ))}
            </div>
            <form className="erp-chat-composer" onSubmit={sendMessage}>
              {file && <div className="erp-chat-file-chip"><i className="bi bi-file-earmark-text" aria-hidden="true" />{file.name}<button type="button" aria-label="Remove attachment" onClick={() => { setFile(null); const input = document.getElementById('erp-chat-file'); if (input) input.value = ''; }}><i className="bi bi-x-lg" aria-hidden="true" /></button></div>}
              <div className="erp-chat-compose-row">
                <label className="erp-chat-attach-btn" title="Share a document">
                  <i className="bi bi-file-earmark-text" aria-hidden="true" />
                  <span className="sr-only">Attach document</span>
                  <input id="erp-chat-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.docx,.doc,.txt" onChange={(event) => setFile(event.target.files?.[0] || null)} />
                </label>
                <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={2} placeholder="Write a message…" aria-label="Message" />
                <button type="submit" className="erp-btn erp-btn-primary" disabled={sending || (!body.trim() && !file)}>
                  <i className={`bi ${sending ? 'bi-hourglass-split' : 'bi-send'}`} aria-hidden="true" /> Send
                </button>
              </div>
              <small>Messages are visible to conversation members. Documents are stored privately.</small>
            </form>
          </> : <div className="erp-chat-empty erp-chat-no-selection"><i className="bi bi-envelope-paper" aria-hidden="true" /><strong>Select a team chat</strong><span>Or create one and invite colleagues.</span></div>}
        </section>
      </div>

      {creating && <div className="erp-modal-backdrop" role="presentation">
        <form className="erp-modal erp-chat-create-modal" role="dialog" aria-modal="true" aria-labelledby="erp-chat-create-title" onSubmit={createConversation}>
          <div className="erp-chat-modal-head"><div><h2 id="erp-chat-create-title">Create a team chat</h2><p>Only invited active ERP members can see messages and shared files.</p></div><button type="button" className="erp-btn" aria-label="Close" onClick={() => setCreating(false)}><i className="bi bi-x-lg" aria-hidden="true" /></button></div>
          <div className="erp-field"><label htmlFor="erp-chat-name">Chat name</label><input id="erp-chat-name" required maxLength={120} value={chatName} onChange={(event) => setChatName(event.target.value)} placeholder="e.g. Field Operations Team" /></div>
          <div className="erp-field"><label htmlFor="erp-chat-member-search">Invite members</label><input id="erp-chat-member-search" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Search by name, email or department" /></div>
          <div className="erp-chat-member-list">
            {visiblePeople.map((person) => <label key={person.id} className="erp-chat-member-option">
              <input type="checkbox" checked={memberIds.includes(person.id)} onChange={(event) => setMemberIds((current) => event.target.checked ? [...current, person.id] : current.filter((id) => id !== person.id))} />
              <span><strong>{person.full_name}</strong><small>{person.department_name || person.email}</small></span>
            </label>)}
            {visiblePeople.length === 0 && <p className="erp-empty-note">No eligible team members found.</p>}
          </div>
          <div className="erp-chat-modal-foot"><span>{memberIds.length} selected</span><button type="button" className="erp-btn" onClick={() => setCreating(false)}>Cancel</button><button type="submit" className="erp-btn erp-btn-primary" disabled={!chatName.trim() || memberIds.length === 0}>Create chat</button></div>
        </form>
      </div>}
    </div>
  );
}
