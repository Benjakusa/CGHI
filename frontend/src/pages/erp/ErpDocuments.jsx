import React, { useCallback, useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch, fetchPrivateBlobUrl, newIdempotencyKey } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function ErpDocuments() {
  const { hasPermission } = useAuth();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('supporting_document');
  const [previewDoc, setPreviewDoc] = useState(null);
  const [versionsDoc, setVersionsDoc] = useState(null);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      setDocs(await erpFetch('/api/erp/documents'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadDocs(); }, [loadDocs]);

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('module_code', 'erp_documents');
      fd.append('record_type', 'vault');
      fd.append('record_id', '0');
      fd.append('title', title || file.name);
      fd.append('category', category);
      await erpFetch('/api/erp/documents/upload', {
        method: 'POST',
        body: fd,
        isFormData: true,
        idempotencyKey: newIdempotencyKey(),
      });
      setTitle('');
      e.target.value = '';
      await loadDocs();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(doc) {
    try {
      const blobUrl = await fetchPrivateBlobUrl(`/api/erp/documents/${doc.id}/download`);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = doc.original_filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handlePreview(doc) {
    try {
      const blobUrl = await fetchPrivateBlobUrl(`/api/erp/documents/${doc.id}/preview`);
      setPreviewDoc({ doc, blobUrl });
    } catch (err) {
      setError(err.message);
    }
  }

  async function openVersions(doc) {
    try {
      const versions = await erpFetch(`/api/erp/documents/${doc.id}/versions`);
      setVersionsDoc({ doc, versions });
    } catch (err) {
      setError(err.message);
    }
  }

  async function replaceVersion(docId, file) {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('change_note', 'Replaced via Document Vault');
      await erpFetch(`/api/erp/documents/${docId}/versions`, {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      setVersionsDoc(null);
      await loadDocs();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <ErpLayout title="Private Documents" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Private Documents' }]}>
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}

      {hasPermission('erp_documents', 'create') && (
        <div className="erp-card" style={{ marginBottom: '18px' }}>
          <h2 style={{ marginTop: 0, fontSize: '1rem' }}>Upload Private Document</h2>
          <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
            Stored in private storage with permission-checked streaming downloads (never public URLs). Supports mobile camera capture.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'end' }}>
            <div className="erp-field" style={{ marginBottom: 0 }}>
              <label htmlFor="doc-title">Document Title</label>
              <input id="doc-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Field Receipt or Contract" />
            </div>
            <div className="erp-field" style={{ marginBottom: 0 }}>
              <label htmlFor="doc-cat">Category</label>
              <select id="doc-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="supporting_document">Supporting Document</option>
                <option value="receipt">Receipt</option>
                <option value="invoice">Invoice</option>
                <option value="contract">Contract / Agreement</option>
              </select>
            </div>
            <div className="erp-field" style={{ marginBottom: 0 }}>
              <label htmlFor="doc-file">File or Camera Capture</label>
              <input id="doc-file" type="file" capture="environment" accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.docx,.doc,.txt" disabled={uploading} onChange={handleUpload} />
            </div>
          </div>
        </div>
      )}

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Title / File</th>
              <th>Module</th>
              <th>Version</th>
              <th>Size</th>
              <th>Uploaded By</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6}>Loading private documents…</td></tr>
            ) : docs.length === 0 ? (
              <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>No documents stored yet.</td></tr>
            ) : docs.map((d) => (
              <tr key={d.id}>
                <td>
                  <strong>{d.title || d.original_filename}</strong>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', fontFamily: 'var(--mono)' }}>{d.original_filename}</div>
                </td>
                <td><span className="erp-tag">{d.module_code}</span></td>
                <td>v{d.current_version}</td>
                <td>{(Number(d.file_size) / 1024).toFixed(1)} KB</td>
                <td>{d.uploaded_by_name || 'System'}</td>
                <td style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {(d.mime_type?.startsWith('image/') || d.mime_type === 'application/pdf') && (
                    <button type="button" className="erp-btn" onClick={() => handlePreview(d)}>
                      <i className="bi bi-eye" aria-hidden="true" /> Preview
                    </button>
                  )}
                  <button type="button" className="erp-btn" onClick={() => handleDownload(d)}>
                    <i className="bi bi-file-earmark-arrow-down" aria-hidden="true" /> Download
                  </button>
                  <button type="button" className="erp-btn" onClick={() => openVersions(d)}>
                    <i className="bi bi-clock-history" aria-hidden="true" /> Versions
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {previewDoc && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal" style={{ maxWidth: '880px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>{previewDoc.doc.original_filename}</h2>
              <button
                type="button"
                className="erp-btn"
                onClick={() => { URL.revokeObjectURL(previewDoc.blobUrl); setPreviewDoc(null); }}
              >
                <i className="bi bi-x-lg" aria-hidden="true" />
              </button>
            </div>
            {previewDoc.doc.mime_type === 'application/pdf' ? (
              <iframe title={previewDoc.doc.original_filename} src={previewDoc.blobUrl} style={{ width: '100%', height: '70vh', border: '1px solid var(--border)' }} />
            ) : (
              <img src={previewDoc.blobUrl} alt={previewDoc.doc.original_filename} style={{ maxWidth: '100%', maxHeight: '70vh', display: 'block', margin: '0 auto' }} />
            )}
          </div>
        </div>
      )}

      {versionsDoc && (
        <div className="erp-modal-backdrop" role="dialog" aria-modal="true">
          <div className="erp-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Document History: {versionsDoc.doc.title}</h2>
              <button type="button" className="erp-btn" onClick={() => setVersionsDoc(null)}><i className="bi bi-x-lg" aria-hidden="true" /></button>
            </div>
            <ul style={{ paddingLeft: '18px', fontSize: '0.86rem', marginBottom: '16px' }}>
              {versionsDoc.versions.map((v) => (
                <li key={v.id} style={{ marginBottom: '6px' }}>
                  <strong>v{v.version_number}</strong> — {v.original_filename} ({(v.file_size / 1024).toFixed(1)} KB) · {v.uploaded_by_name || 'System'} · {new Date(v.created_at).toLocaleString()}
                  {v.change_note ? ` (${v.change_note})` : ''}
                </li>
              ))}
            </ul>
            {hasPermission('erp_documents', 'edit') && (
              <div className="erp-field">
                <label htmlFor="replace-ver">Upload New Version</label>
                <input id="replace-ver" type="file" onChange={(e) => replaceVersion(versionsDoc.doc.id, e.target.files?.[0])} />
              </div>
            )}
          </div>
        </div>
      )}
    </ErpLayout>
  );
}
