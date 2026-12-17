import React, { useCallback, useEffect, useState } from 'react';
import DashboardLayout from './Dashboard';
import { API_BASE, getToken, resolveAssetUrl } from '../../context/AuthContext';
import ArticleView from '../../components/ArticleView';
import RichTextEditor from '../../components/RichTextEditor';
import { resolveArticleHtml, stripHtml } from '../../lib/sanitizeHtml';

const blank = () => ({
  type: 'news',
  title: '',
  category: '',
  author: '',
  excerpt: '',
  cover_image: '',
  cover_caption: '',
  published: 0,
  published_at: new Date().toISOString().slice(0, 10),
  content: '',
});

function toDateInputValue(val) {
  if (!val) return '';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export default function NewsAdmin() {
  const [items, setItems] = useState([]);
  const [article, setArticle] = useState(null);
  const [preview, setPreview] = useState(false);
  const [filterType, setFilterType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const authHeaders = useCallback(() => ({ Authorization: `Bearer ${getToken()}` }), []);

  const load = useCallback(async () => {
    const response = await fetch(`${API_BASE}/api/news/admin`, { headers: authHeaders() });
    if (response.ok) setItems(await response.json());
  }, [authHeaders]);

  useEffect(() => {
    load();
  }, [load]);

  const update = (key, value) => setArticle((current) => ({ ...current, [key]: value }));

  const uploadCover = async (file) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPG, PNG or WebP cover image up to 5 MB.');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const data = new FormData();
      data.append('images', file);
      const response = await fetch(`${API_BASE}/api/news/admin/upload`, {
        method: 'POST',
        headers: authHeaders(),
        body: data,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      update('cover_image', result.urls[0]);
    } catch (exception) {
      setError(exception.message);
    } finally {
      setUploading(false);
    }
  };

  const openEdit = async (item) => {
    setError('');
    if (!item) {
      setArticle(blank());
      setPreview(false);
      return;
    }
    const response = await fetch(`${API_BASE}/api/news/admin/${item.id}`, { headers: authHeaders() });
    if (response.ok) {
      const data = await response.json();
      setArticle({
        ...data,
        content: resolveArticleHtml(data),
        published_at: toDateInputValue(data.published_at) || '',
      });
      setPreview(false);
    }
  };

  const validate = () => {
    const issues = [];
    if (!article.title.trim()) issues.push('Add a title.');
    if (!article.excerpt.trim()) issues.push('Add an excerpt.');
    if (!article.cover_image) issues.push('Add a cover image.');
    const hasBodyText = stripHtml(article.content).length > 0;
    const hasBodyImage = /<img\b/i.test(article.content || '');
    if (!hasBodyText && !hasBodyImage) issues.push('Add article content.');
    setError(issues.join(' '));
    return issues.length === 0;
  };

  const save = async (publishOverride = null) => {
    const nextPublished = publishOverride !== null ? publishOverride : Boolean(article.published);
    if (nextPublished && !validate()) return;
    if (!article.title.trim()) {
      setError('Add a title.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...article,
        published: nextPublished ? 1 : 0,
        status: nextPublished ? 'published' : 'draft',
        published_at: article.published_at ? new Date(`${article.published_at}T00:00:00.000Z`).toISOString() : null,
      };
      const url = `${API_BASE}/api/news/admin${article.id ? `/${article.id}` : ''}`;
      const response = await fetch(url, {
        method: article.id ? 'PUT' : 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save article.');
      setArticle({
        ...result,
        content: resolveArticleHtml(result),
        published_at: toDateInputValue(result.published_at) || '',
      });
      await load();
      if (nextPublished) setPreview(true);
      else setArticle(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const filtered = items.filter(
    (item) =>
      (filterType === 'all' || item.type === filterType) &&
      (filterStatus === 'all' || (item.published ? 'published' : 'draft') === filterStatus),
  );

  return (
    <DashboardLayout title="Manage News & Research">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select value={filterType} onChange={(event) => setFilterType(event.target.value)} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 6 }}>
            <option value="all">All types</option>
            <option value="news">News</option>
            <option value="research">Research</option>
          </select>
          <select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 6 }}>
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
          </select>
        </div>
        <button type="button" className="erp-btn erp-btn-primary" onClick={() => openEdit(null)}>
          <i className="bi bi-plus-circle" aria-hidden="true" /> New Article
        </button>
      </div>

      <div className="erp-table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              <th>Type</th>
              <th>Title</th>
              <th>Status</th>
              <th>Publish Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr key={item.id}>
                <td><span className="erp-tag">{item.type}</span></td>
                <td><strong>{item.title}</strong></td>
                <td>
                  <span className={`erp-tag${item.published ? ' erp-tag-ok' : ' erp-tag-warn'}`}>
                    {item.published ? 'Published' : 'Draft'}
                  </span>
                </td>
                <td>{toDateInputValue(item.published_at || item.created_at) || '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="news-icon-button" aria-label={`Edit ${item.title}`} title="Edit" onClick={() => openEdit(item)}>
                    <i className="bi bi-pencil-square" aria-hidden="true" />
                  </button>{' '}
                  <button
                    type="button"
                    className="news-icon-button"
                    aria-label={item.published ? `Unpublish ${item.title}` : `Publish ${item.title}`}
                    title={item.published ? 'Unpublish' : 'Publish'}
                    onClick={async () => {
                      await fetch(`${API_BASE}/api/news/admin/${item.id}/publish`, {
                        method: 'PATCH',
                        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status: item.published ? 'draft' : 'published' }),
                      });
                      load();
                    }}
                  >
                    <i className={`bi ${item.published ? 'bi-eye' : 'bi-send'}`} aria-hidden="true" />
                  </button>{' '}
                  <button
                    type="button"
                    className="news-icon-button"
                    aria-label={`Delete ${item.title}`}
                    title="Delete"
                    onClick={async () => {
                      if (window.confirm('Delete this article?')) {
                        await fetch(`${API_BASE}/api/news/admin/${item.id}`, { method: 'DELETE', headers: authHeaders() });
                        load();
                      }
                    }}
                  >
                    <i className="bi bi-trash3" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {article && (
        <div className="news-workspace-overlay" role="dialog" aria-modal="true" aria-labelledby="editor-title">
          <div className="news-workspace-topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button type="button" className="erp-btn" onClick={() => setArticle(null)}>
                <i className="bi bi-arrow-left" aria-hidden="true" /> Back
              </button>
              <h2 id="editor-title" style={{ margin: 0, fontSize: '1.05rem' }}>
                {article.id ? 'Edit Article' : 'New Article'}
              </h2>
              <span className={`erp-tag${article.published ? ' erp-tag-ok' : ' erp-tag-warn'}`}>
                {article.published ? 'Published' : 'Draft'}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`erp-btn${preview ? ' erp-btn-primary' : ''}`}
                onClick={() => setPreview((p) => !p)}
              >
                <i className="bi bi-eye" aria-hidden="true" /> {preview ? 'Back to Editor' : 'Preview'}
              </button>
              <button type="button" className="erp-btn" disabled={saving || uploading} onClick={() => save(false)}>
                Save Draft
              </button>
              <button type="button" className="erp-btn erp-btn-primary" disabled={saving || uploading} onClick={() => save(true)}>
                {saving ? 'Saving…' : 'Publish'}
              </button>
            </div>
          </div>

          <div className="news-workspace-body">
            {error && (
              <div className="erp-alert erp-alert-danger" style={{ maxWidth: 1380, margin: '0 auto 16px' }} role="alert">
                {error}
              </div>
            )}

            {preview ? (
              <div style={{ maxWidth: 960, margin: '0 auto' }}>
                <div className="erp-alert erp-alert-warn">
                  Public Preview — This is how the sanitized article renders on the public website.
                </div>
                <ArticleView article={{ ...article, slug: article.slug || 'preview' }} onCopy={setError} />
              </div>
            ) : (
              <div className="news-workspace-grid">
                <div className="news-workspace-main">
                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-title">Article Title *</label>
                    <input
                      id="article-title"
                      className="news-title-input"
                      placeholder="Enter article headline…"
                      value={article.title}
                      onChange={(e) => update('title', e.target.value)}
                    />
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label>Article Body *</label>
                    <RichTextEditor
                      value={article.content}
                      onChange={(html) => update('content', html)}
                      onError={setError}
                    />
                  </div>
                </div>

                <aside className="news-workspace-side" aria-label="Article settings">
                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-status">Status</label>
                    <select
                      id="article-status"
                      value={article.published ? 'published' : 'draft'}
                      onChange={(e) => update('published', e.target.value === 'published' ? 1 : 0)}
                    >
                      <option value="draft">Draft</option>
                      <option value="published">Published</option>
                    </select>
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-type">Content Type</label>
                    <select id="article-type" value={article.type} onChange={(e) => update('type', e.target.value)}>
                      <option value="news">News</option>
                      <option value="research">Research</option>
                    </select>
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-category">Category</label>
                    <input
                      id="article-category"
                      value={article.category || ''}
                      onChange={(e) => update('category', e.target.value)}
                      placeholder="e.g. One Health, Policy, Research"
                    />
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-author">Author</label>
                    <input
                      id="article-author"
                      value={article.author || ''}
                      onChange={(e) => update('author', e.target.value)}
                      placeholder="CGHPI Communications"
                    />
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-date">Publish Date</label>
                    <input
                      id="article-date"
                      type="date"
                      value={article.published_at || ''}
                      onChange={(e) => update('published_at', e.target.value)}
                    />
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="article-excerpt">Excerpt *</label>
                    <textarea
                      id="article-excerpt"
                      rows={4}
                      value={article.excerpt}
                      onChange={(e) => update('excerpt', e.target.value)}
                      placeholder="Short summary for cards and search previews…"
                    />
                  </div>

                  <div className="erp-field" style={{ marginBottom: 0 }}>
                    <label>Cover Image *</label>
                    <label className="news-upload-button">
                      <i className="bi bi-upload" aria-hidden="true" />
                      <span>{uploading ? 'Uploading…' : 'Choose cover image'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => uploadCover(e.target.files?.[0])}
                      />
                    </label>
                    {article.cover_image && (
                      <img
                        className="news-editor-thumb"
                        src={resolveAssetUrl(article.cover_image)}
                        alt="Cover preview"
                      />
                    )}
                    <input
                      placeholder="Cover caption (optional)"
                      value={article.cover_caption || ''}
                      onChange={(e) => update('cover_caption', e.target.value)}
                    />
                  </div>
                </aside>
              </div>
            )}
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
