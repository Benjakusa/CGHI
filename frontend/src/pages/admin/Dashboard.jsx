import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getToken, API_BASE, useAuth } from '../../context/AuthContext';
import ErpLayout from '../../components/ErpLayout';

export default function DashboardLayout({ children, title }) {
  return (
    <ErpLayout
      title={title}
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'CMS', to: '/erp/cms' }, ...(title && title !== 'CMS Overview' ? [{ label: title }] : [])]}
    >
      {children}
    </ErpLayout>
  );
}

export function Dashboard() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { logout, hasPermission } = useAuth();

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setError('Not authenticated');
      setLoading(false);
      return;
    }

    fetch(`${API_BASE}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => {
        if (r.status === 401) {
          logout();
          throw new Error('Session expired. Please sign in again.');
        }
        if (!r.ok) throw new Error('Failed to fetch CMS statistics');
        return r.json();
      })
      .then((data) => {
        setStats(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, [logout]);

  if (loading) {
    return (
      <DashboardLayout title="CMS Overview">
        <div className="erp-card" style={{ textAlign: 'center', padding: '40px' }}>Loading CMS statistics…</div>
      </DashboardLayout>
    );
  }

  if (error || !stats) {
    return (
      <DashboardLayout title="CMS Overview">
        <div className="erp-alert erp-alert-danger">
          <i className="bi bi-exclamation-triangle-fill" style={{ marginRight: '8px' }} aria-hidden="true" />
          Error loading CMS overview: {error || 'No data available'}
        </div>
      </DashboardLayout>
    );
  }

  const cards = [
    { section: 'heroes', title: 'Homepage Heroes', data: stats.heroes, link: '/erp/cms/heroes' },
    { section: 'news', title: 'News & Insights', data: stats.news, link: '/erp/cms/news' },
    { section: 'partners', title: 'Partners', data: stats.partners, link: '/erp/cms/partners' },
    { section: 'careers_jobs', title: 'Careers / Jobs', data: stats.applications, link: '/erp/cms/careers-jobs' },
    { section: 'resources', title: 'Resources', data: stats.resources, link: '/erp/cms/resources' },
    { section: 'career', title: 'Career', data: stats.career, link: '/erp/cms/career' },
    { section: 'job_adverts', title: 'Job Adverts', data: stats.jobs, link: '/erp/cms/job-adverts' },
    { section: 'leadership_team', title: 'Leadership & Team', data: stats.team, link: '/erp/cms/team' },
  ].filter((c) => hasPermission('cms', 'view', c.section));

  return (
    <DashboardLayout title="CMS Overview">
      <div className="erp-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
        {cards.map((card) => (
          <div key={card.section} className="erp-card" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>{card.title}</h2>
              <span className="erp-tag">{card.data?.total || 0} Total</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '6px', textAlign: 'center' }}>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--brand)' }}>{card.data?.published || 0}</div>
                <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--ink-muted)', fontWeight: 600 }}>Published</div>
              </div>
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '6px', textAlign: 'center' }}>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--ink)' }}>{card.data?.unpublished || 0}</div>
                <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--ink-muted)', fontWeight: 600 }}>Drafts</div>
              </div>
            </div>
            <Link to={card.link} className="erp-btn erp-btn-primary" style={{ marginTop: 'auto' }}>
              Manage {card.title}
            </Link>
          </div>
        ))}
      </div>
    </DashboardLayout>
  );
}
