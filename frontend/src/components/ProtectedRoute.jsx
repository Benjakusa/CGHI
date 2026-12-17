import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import ErpLayout from './ErpLayout';

export default function ProtectedRoute({ children, moduleCode = null, action = 'view', sectionCode = null, anyOf = null }) {
  const { isAuthenticated, bootstrapping, hasPermission } = useAuth();

  if (bootstrapping) {
    return (
      <div style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: '40px' }}>
        <div style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>
          <i className="bi bi-hourglass-split" style={{ fontSize: '1.5rem' }} aria-hidden="true" />
          <p style={{ marginTop: '12px' }}>Verifying CGP ERP session…</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/erp/login" replace />;
  }

  const anyAllowed = Array.isArray(anyOf) && anyOf.some(([code, act, sec]) => hasPermission(code, act || 'view', sec || null));
  if ((moduleCode && !hasPermission(moduleCode, action, sectionCode)) || (Array.isArray(anyOf) && !anyAllowed)) {
    return (
      <ErpLayout title="Access Denied" breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: 'Access Denied' }]}>
        <div className="erp-card" style={{ padding: '32px', maxWidth: '560px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
            <i className="bi bi-shield-check" style={{ fontSize: '1.5rem', color: 'var(--brand)' }} aria-hidden="true" />
            <h2 style={{ margin: 0 }}>Permission Required</h2>
          </div>
          <p>
            Your account does not have the required permission ({moduleCode ? <code>{moduleCode}:{action}</code> : 'restricted module'}) to access this page.
            Contact a Super Administrator if you require access.
          </p>
        </div>
      </ErpLayout>
    );
  }

  return children;
}
