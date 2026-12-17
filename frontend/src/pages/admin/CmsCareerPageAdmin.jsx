import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';
import { useAuth } from '../../context/AuthContext';

export default function CmsCareerPageAdmin() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('cms', 'edit', 'career');
  const canPublish = hasPermission('cms', 'publish', 'career');

  const [form, setForm] = useState({
    headline: '',
    intro: '',
    culture_heading: '',
    culture_body: '',
    recruitment_note: '',
    benefitsText: '',
    status: 'published',
  });
  const [stats, setStats] = useState({ openAdverts: { published: 0, total: 0 }, applications: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    erpFetch('/api/erp/cms/career-page')
      .then((res) => {
        const c = res.content || {};
        setForm({
          headline: c.headline || '',
          intro: c.intro || '',
          culture_heading: c.culture_heading || '',
          culture_body: c.culture_body || '',
          recruitment_note: c.recruitment_note || '',
          benefitsText: Array.isArray(c.benefits) ? c.benefits.join('\n') : '',
          status: c.status || 'published',
        });
        setStats(res.stats || { openAdverts: { published: 0, total: 0 }, applications: 0 });
      })
      .catch((e) => setError(e.message || 'Could not load Careers page content.'))
      .finally(() => setLoading(false));
  }, []);

  async function onSave(e) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setError('');
    try {
      const payload = {
        headline: form.headline,
        intro: form.intro,
        culture_heading: form.culture_heading,
        culture_body: form.culture_body,
        recruitment_note: form.recruitment_note,
        benefits: form.benefitsText.split('\n').map((s) => s.trim()).filter(Boolean),
        status: form.status,
      };
      await erpFetch('/api/erp/cms/career-page', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setMsg('Careers landing page content updated.');
    } catch (err) {
      setError(err.message || 'Failed to save Careers page content.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ErpLayout
      title="Career (Public Careers Page Content)"
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'CMS', to: '/erp/cms' }, { label: 'Career' }]}
      actions={
        <>
          <Link to="/erp/cms/job-adverts" className="erp-btn erp-btn-secondary">Job Adverts ({stats.openAdverts.published} open)</Link>
          <Link to="/erp/cms/careers-jobs" className="erp-btn erp-btn-secondary">Careers / Jobs Applications ({stats.applications})</Link>
        </>
      }
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {msg && <div className="erp-alert erp-alert-success">{msg}</div>}

      <div className="erp-alert erp-alert-info">
        <strong>CMS Careers Organization:</strong> This page manages the editorial intro &amp; culture copy rendered on the public <code>/careers</code> page. Individual vacancies are managed in <Link to="/erp/cms/job-adverts">Job Adverts</Link>, and applicant submissions / enquiries live in <Link to="/erp/cms/careers-jobs">Careers / Jobs</Link>.
      </div>

      <div className="erp-card" style={{ maxWidth: '820px' }}>
        {loading ? (
          <div>Loading Career page settings…</div>
        ) : (
          <form onSubmit={onSave}>
            <div className="erp-form-grid">
              <div className="erp-field">
                <label>Page Headline *</label>
                <input required disabled={!canEdit} value={form.headline} onChange={(e) => setForm((p) => ({ ...p, headline: e.target.value }))} />
              </div>
              <div className="erp-field">
                <label>Publication Status</label>
                <select disabled={!canEdit || !canPublish} value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}>
                  <option value="published">Published (Live on /careers)</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>

            <div className="erp-field" style={{ marginTop: '12px' }}>
              <label>Hero / Overview Intro</label>
              <textarea rows="3" disabled={!canEdit} value={form.intro} onChange={(e) => setForm((p) => ({ ...p, intro: e.target.value }))} />
            </div>

            <div className="erp-field" style={{ marginTop: '12px' }}>
              <label>Culture Section Heading</label>
              <input disabled={!canEdit} value={form.culture_heading} onChange={(e) => setForm((p) => ({ ...p, culture_heading: e.target.value }))} />
            </div>

            <div className="erp-field" style={{ marginTop: '12px' }}>
              <label>Culture &amp; Working Here Copy</label>
              <textarea rows="4" disabled={!canEdit} value={form.culture_body} onChange={(e) => setForm((p) => ({ ...p, culture_body: e.target.value }))} />
            </div>

            <div className="erp-field" style={{ marginTop: '12px' }}>
              <label>Key Highlights (one per line)</label>
              <textarea rows="3" disabled={!canEdit} value={form.benefitsText} onChange={(e) => setForm((p) => ({ ...p, benefitsText: e.target.value }))} />
            </div>

            <div className="erp-field" style={{ marginTop: '12px' }}>
              <label>Equal Opportunity / Recruitment Notice</label>
              <textarea rows="2" disabled={!canEdit} value={form.recruitment_note} onChange={(e) => setForm((p) => ({ ...p, recruitment_note: e.target.value }))} />
            </div>

            {canEdit && (
              <div style={{ marginTop: '14px', display: 'flex', gap: '8px' }}>
                <button type="submit" className="erp-btn erp-btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Career Page'}
                </button>
                <a href="/careers" target="_blank" rel="noopener noreferrer" className="erp-btn erp-btn-secondary">View Public /careers</a>
              </div>
            )}
          </form>
        )}
      </div>
    </ErpLayout>
  );
}
