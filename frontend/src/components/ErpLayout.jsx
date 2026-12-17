import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { erpFetch } from '../lib/erpApi';
import { BRAND } from '../config/site';
import '../styles/erp.css';

const SAFE_ICON_MAP = {
  'cash-coin': 'cash-stack',
  airplane: 'geo-alt',
  'cart-check': 'clipboard-data',
  'building-gear': 'buildings-fill',
  receipt: 'file-earmark-text',
  'credit-card': 'cash-stack',
  'bar-chart-line': 'graph-up-arrow',
  'signpost-split': 'briefcase-fill',
  'window-stack': 'globe',
  'clipboard2-check': 'clipboard-data',
};

function safeIcon(icon) {
  return SAFE_ICON_MAP[icon] || icon || 'circle';
}

function isRouteMatch(pathname, route) {
  if (!route || route === '#logout') return false;
  if (route === '/erp' || route === '/erp/cms') return pathname === route;
  return pathname === route || pathname.startsWith(`${route}/`);
}

function loadStoredSidebarPrefs(user) {
  const fromServer = user?.sidebar_preferences;
  let fromLocal = null;
  if (user?.id) {
    try {
      const raw = localStorage.getItem(`cghi_sidebar_${user.id}`);
      if (raw) fromLocal = JSON.parse(raw);
    } catch {
      fromLocal = null;
    }
  }
  const source = fromLocal || fromServer || {};
  const collapsedMap = {};
  if (Array.isArray(source.collapsedGroups)) {
    for (const k of source.collapsedGroups) collapsedMap[k] = true;
  }
  return {
    collapsedMap,
    railCollapsed: Boolean(source.sidebarCollapsed),
  };
}

export default function ErpLayout({ children, title, breadcrumbs = null, actions = null }) {
  const { user, sidebar, badges, profileType, logout, hasPermission } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpenPath, setDrawerOpenPath] = useState(null);
  const [search, setSearch] = useState('');

  const initialPrefs = useMemo(() => loadStoredSidebarPrefs(user), [user]);
  const [railCollapsed, setRailCollapsed] = useState(initialPrefs.railCollapsed);
  const [collapsedGroups, setCollapsedGroups] = useState(initialPrefs.collapsedMap);
  const saveTimerRef = useRef(null);

  useEffect(() => {
    setRailCollapsed(initialPrefs.railCollapsed);
    setCollapsedGroups(initialPrefs.collapsedMap);
  }, [initialPrefs]);

  // Ensure the group containing the active route automatically opens.
  useEffect(() => {
    if (!sidebar.length) return;
    const activeGroup = sidebar.find((g) => g.items.some((item) => isRouteMatch(location.pathname, item.route)));
    if (activeGroup) {
      setCollapsedGroups((prev) => (prev[activeGroup.key] ? { ...prev, [activeGroup.key]: false } : prev));
    }
  }, [location.pathname, sidebar]);

  const drawerOpen = drawerOpenPath === location.pathname;
  const setDrawerOpen = (updater) => {
    setDrawerOpenPath((prev) => {
      const currentOpen = prev === location.pathname;
      const nextOpen = typeof updater === 'function' ? updater(currentOpen) : updater;
      return nextOpen ? location.pathname : null;
    });
  };

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setDrawerOpenPath(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [drawerOpen]);

  function persistSidebarPrefs(nextCollapsedMap, nextRailCollapsed) {
    if (!user?.id) return;
    const collapsedGroupsList = Object.entries(nextCollapsedMap)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k);
    const payload = { collapsedGroups: collapsedGroupsList, sidebarCollapsed: Boolean(nextRailCollapsed) };
    try {
      localStorage.setItem(`cghi_sidebar_${user.id}`, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues.
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      erpFetch('/api/erp/auth/sidebar-preferences', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }).catch(() => {});
    }, 300);
  }

  function toggleGroup(groupKey) {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupKey]: !prev[groupKey] };
      persistSidebarPrefs(next, railCollapsed);
      return next;
    });
  }

  function toggleRail() {
    if (window.matchMedia('(max-width: 900px)').matches) {
      setDrawerOpen((o) => !o);
    } else {
      setRailCollapsed((prev) => {
        const next = !prev;
        persistSidebarPrefs(collapsedGroups, next);
        return next;
      });
    }
  }

  const quickJumpMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const flat = sidebar.flatMap((g) => g.items
      .filter((item) => item.actionType !== 'logout')
      .map((item) => ({ ...item, groupLabel: g.label })));
    return flat.filter(
      (item) => item.label.toLowerCase().includes(q) || item.groupLabel.toLowerCase().includes(q),
    ).slice(0, 7);
  }, [sidebar, search]);

  async function handleSignOut() {
    await logout();
    navigate('/erp/login');
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    const q = search.trim();
    if (!q) return;
    if (hasPermission('erp_search', 'view')) {
      setSearch('');
      navigate(`/erp/search?q=${encodeURIComponent(q)}`);
    } else if (quickJumpMatches[0]) {
      const dest = quickJumpMatches[0].route;
      setSearch('');
      navigate(dest);
    }
  }

  const roleBadgeLabel = user?.is_super_admin
    ? 'Super Admin'
    : (user?.role_template_name || profileType.replaceAll('_', ' '));

  return (
    <div className={`erp-shell${railCollapsed ? ' is-rail-collapsed' : ''}`}>
      <div
        className={`erp-drawer-backdrop${drawerOpen ? ' is-open' : ''}`}
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside className={`erp-rail${drawerOpen ? ' is-open' : ''}`} aria-label="ERP navigation">
        <Link to="/erp" className="erp-rail-brand">
          <picture>
            <source srcSet={BRAND.logoDisplayWebp} type="image/webp" />
            <img src={BRAND.logoDisplay} alt={BRAND.abbr} />
          </picture>
          <span className="erp-rail-brand-text">
            <span className="erp-rail-brand-title">CGP ERP</span>
            <span className="erp-rail-brand-sub">Unified Platform</span>
          </span>
        </Link>

        <nav className="erp-rail-nav">
          {sidebar.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.key]);
            return (
              <div key={group.key} className="erp-rail-group">
                <button
                  type="button"
                  className="erp-rail-group-title"
                  aria-label={group.label}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleGroup(group.key)}
                >
                  <span>{group.label}</span>
                  <i className={`bi ${isCollapsed ? 'bi-chevron-up' : 'bi-chevron-down'}`} aria-hidden="true" />
                </button>
                {!isCollapsed && group.items.map((item) => {
                  const iconName = safeIcon(item.icon);
                  if (item.actionType === 'logout') {
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className="erp-nav-link erp-nav-action-btn"
                        title={item.label}
                        data-tooltip={item.label}
                        onClick={handleSignOut}
                      >
                        <i className={`bi bi-${iconName}`} aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    );
                  }
                  const exactRoute = item.route === '/erp' || item.route === '/erp/cms';
                  return (
                    <NavLink
                      key={item.key}
                      to={item.route}
                      title={item.label}
                      data-tooltip={item.label}
                      end={exactRoute}
                      className={({ isActive }) => `erp-nav-link${isActive ? ' active' : ''}`}
                    >
                      <i className={`bi bi-${iconName}`} aria-hidden="true" />
                      <span>{item.label}</span>
                      {item.badgeCount > 0 && <span className="erp-nav-badge">{item.badgeCount}</span>}
                      {item.pending && <span className="erp-nav-pending">Pending</span>}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="erp-main-col">
        <header className="erp-topbar">
          <div className="erp-topbar-left">
            <button
              type="button"
              className="erp-mobile-toggle erp-sidebar-toggle"
              aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={window.matchMedia('(max-width: 900px)').matches ? drawerOpen : !railCollapsed}
              onClick={toggleRail}
            >
              <i className={`bi ${drawerOpen ? 'bi-x-lg' : 'bi-list'}`} aria-hidden="true" />
            </button>

            <div>
              {breadcrumbs && breadcrumbs.length > 0 && (
                <nav className="erp-breadcrumbs" aria-label="Breadcrumb">
                  {breadcrumbs.map((b, idx) => (
                    <React.Fragment key={b.label}>
                      {idx > 0 && <span aria-hidden="true">/</span>}
                      {b.to ? <Link to={b.to}>{b.label}</Link> : <span>{b.label}</span>}
                    </React.Fragment>
                  ))}
                </nav>
              )}
              {title && <h1 className="erp-topbar-title">{title}</h1>}
            </div>
          </div>

          <div className="erp-topbar-right">
            <form className="erp-search-box" onSubmit={handleSearchSubmit}>
              <i className="bi bi-search" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={hasPermission('erp_search', 'view') ? 'Search records or jump…' : 'Jump to module…'}
                aria-label="Global search"
              />
              {(quickJumpMatches.length > 0 || (search.trim().length >= 2 && hasPermission('erp_search', 'view'))) && (
                <div className="erp-search-results" role="listbox">
                  {search.trim().length >= 2 && hasPermission('erp_search', 'view') && (
                    <button
                      type="button"
                      onClick={() => {
                        const q = search.trim();
                        setSearch('');
                        navigate(`/erp/search?q=${encodeURIComponent(q)}`);
                      }}
                    >
                      <span>Search all authorized records for “{search.trim()}”</span>
                      <span className="erp-tag">Enter</span>
                    </button>
                  )}
                  {quickJumpMatches.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        setSearch('');
                        navigate(m.route);
                      }}
                    >
                      <span>{m.label}</span>
                      <span className="erp-tag">{m.pending ? 'Pending' : m.groupLabel}</span>
                    </button>
                  ))}
                </div>
              )}
            </form>

            {hasPermission('erp_approvals', 'view') && (
              <Link to="/erp/approvals" className="erp-icon-btn" aria-label="Approvals Queue" title="Approvals Queue">
                <i className="bi bi-check-circle-fill" aria-hidden="true" />
                {badges.pendingApprovals > 0 && <span className="erp-pill-badge">{badges.pendingApprovals}</span>}
              </Link>
            )}

            {hasPermission('erp_notifications', 'view') && (
              <Link to="/erp/notifications" className="erp-icon-btn" aria-label="Notifications" title="Notifications">
                <i className="bi bi-envelope" aria-hidden="true" />
                {(Number(badges.unreadNotifications || 0) + Number(badges.unreadChatMessages || 0)) > 0 && <span className="erp-pill-badge">{Number(badges.unreadNotifications || 0) + Number(badges.unreadChatMessages || 0)}</span>}
              </Link>
            )}

            <Link to="/erp/account/profile" className="erp-icon-btn" title="My Profile">
              <i className="bi bi-person" aria-hidden="true" />
              <span>{user?.full_name?.split(' ')[0] || 'Staff'}</span>
              <span className="erp-user-role">{roleBadgeLabel}</span>
            </Link>

            <button type="button" className="erp-icon-btn" onClick={handleSignOut}>
              <i className="bi bi-box-arrow-right" aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        </header>

        <main id="main-content" className="erp-content">
          {actions && <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>{actions}</div>}
          {children}
        </main>
      </div>
    </div>
  );
}
