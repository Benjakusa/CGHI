import React, { useEffect, useState } from 'react';
import ErpLayout from '../../components/ErpLayout';
import { useAuth } from '../../context/AuthContext';
import { erpFetch } from '../../lib/erpApi';
import SuperAdminDashboard from './SuperAdminDashboard';
import { RoleDashboardContent } from './RoleDashboards';

export default function ErpWorkspace() {
  const { user, profileType } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const isSuper = Boolean(user?.is_super_admin || profileType === 'super_admin');

  useEffect(() => {
    if (isSuper) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    erpFetch('/api/erp/dashboard')
      .then((d) => { if (active) setDashboard(d); })
      .catch((e) => { if (active) setError(e.message || 'Could not load dashboard.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isSuper]);

  if (isSuper) return <SuperAdminDashboard />;

  const titles = {
    executive: 'Executive Dashboard',
    finance: 'Finance Dashboard',
    project_manager: 'Project Manager Dashboard',
    procurement: 'Procurement Dashboard',
    auditor: 'Auditor Dashboard',
    cms_editor: 'CMS Workspace Dashboard',
    staff: 'My ERP Dashboard',
  };

  return (
    <ErpLayout
      title={titles[profileType] || 'ERP Dashboard'}
      breadcrumbs={[{ label: 'ERP', to: '/erp' }, { label: titles[profileType] || 'Dashboard' }]}
    >
      {error && <div className="erp-alert erp-alert-danger">{error}</div>}
      {loading ? (
        <div className="erp-card" style={{ padding: '24px' }}>Loading your role dashboard…</div>
      ) : (
        <RoleDashboardContent data={dashboard} />
      )}
    </ErpLayout>
  );
}
