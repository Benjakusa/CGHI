import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ErpLayout from '../../components/ErpLayout';
import { erpFetch } from '../../lib/erpApi';

export default function GlobalSearch() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQ);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState({ query: initialQ, total: 0, groups: [], searchedModules: [] });

  useEffect(() => {
    const q = searchParams.get('q') || '';
    setQuery(q);
    if (q.trim().length < 2) {
      setData({ query: q, total: 0, groups: [], searchedModules: [] });
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    erpFetch(`/api/erp/search?q=${encodeURIComponent(q.trim())}`)
      .then((res) => { if (active) setData(res); })
      .catch((e) => { if (active) setError(e.message || 'Search failed.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [searchParams]);

  function onSubmit(e) {
    e.preventDefault();
    setSearchParams(query.trim() ? { q: query.trim() } : {});
  }

  return (
    <ErpLayout title="Global Search" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Global Search' }]}>
      <div className="erp-card" style={{ marginBottom: '16px' }}>
        <form onSubmit={onSubmit} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="erp-field" style={{ flex: '1 1 300px', margin: 0 }}>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search users, approvals, documents, CMS stories, audit events…"
              aria-label="Search authorized ERP records"
            />
          </div>
          <button type="submit" className="erp-btn erp-btn-primary">
            <i className="bi bi-search" aria-hidden="true" /> Search
          </button>
        </form>
        <p style={{ margin: '10px 0 0', fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
          Searches strictly within modules and record scopes granted to your account.
        </p>
      </div>

      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {loading && <div className="erp-card">Searching authorized records…</div>}

      {!loading && data.query && data.query.trim().length >= 2 && (
        <div className="erp-card">
          <div className="erp-panel-heading">
            <div>
              <h2 style={{ margin: 0 }}>Search Results ({data.total})</h2>
              <p>Query: “{data.query}” · Searched modules: {data.searchedModules.join(', ') || 'none'}</p>
            </div>
          </div>
          {data.groups.length ? (
            <div style={{ display: 'grid', gap: '16px', marginTop: '12px' }}>
              {data.groups.map((g) => (
                <div key={g.moduleCode}>
                  <h3 style={{ margin: '0 0 8px', fontSize: '0.95rem', color: '#123b63' }}>{g.moduleName} ({g.items.length})</h3>
                  <div className="erp-quick-links">
                    {g.items.map((item) => (
                      <Link key={item.id} to={item.route}>
                        <i className="bi bi-box-arrow-up-right" aria-hidden="true" />
                        <span>
                          <strong>{item.title}</strong>
                          <span style={{ display: 'block', fontSize: '12px', color: 'var(--ink-muted)' }}>{item.subtitle}</span>
                        </span>
                        <span className="erp-tag">{item.type}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="erp-empty-note" style={{ marginTop: '12px' }}>No matching records found within your authorized modules and scope.</p>
          )}
        </div>
      )}
    </ErpLayout>
  );
}
