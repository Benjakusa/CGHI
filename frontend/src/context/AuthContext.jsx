import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';

// In development, send API calls through Vite's same-origin proxy so the
// configured production API URL cannot cause local CORS failures.
export const API_BASE = import.meta.env.DEV
  ? ''
  : (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000');

export function getToken() {
  return localStorage.getItem('cghi_token');
}

export function resolveAssetUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_BASE}${url}`;
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(() => {
    try {
      const stored = localStorage.getItem('cghi_admin');
      return stored ? JSON.parse(stored) : null;
    } catch { return null; }
  });
  const [user, setUser] = useState(null);
  const [modules, setModules] = useState([]);
  const [registryModules, setRegistryModules] = useState([]);
  const [sidebar, setSidebar] = useState([]);
  const [profileType, setProfileType] = useState('staff');
  const [badges, setBadges] = useState({ unreadNotifications: 0, unreadChatMessages: 0, pendingApprovals: 0 });
  const [compliance, setCompliance] = useState({ activeSuperAdmins: 1, needsSecondSuperAdmin: false, pendingConfirmations: {} });
  const [bootstrapping, setBootstrapping] = useState(() => Boolean(getToken()));
  const [pending2fa, setPending2fa] = useState({ required: false, enrollmentRequired: false });

  const clearClientSession = useCallback(() => {
    localStorage.removeItem('cghi_token');
    localStorage.removeItem('cghi_admin');
    setAdmin(null);
    setUser(null);
    setModules([]);
    setRegistryModules([]);
    setSidebar([]);
    setProfileType('staff');
    setBadges({ unreadNotifications: 0, unreadChatMessages: 0, pendingApprovals: 0 });
    setPending2fa({ required: false, enrollmentRequired: false });
    setBootstrapping(false);
  }, []);

  const logout = useCallback(async () => {
    const token = getToken();
    clearClientSession();
    if (token) {
      try {
        await fetch(`${API_BASE}/api/erp/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        });
      } catch {
        // Ignore network errors on logout after client token removal.
      }
    }
  }, [clearClientSession]);

  const refreshBootstrap = useCallback(async (tokenOverride = null) => {
    const token = tokenOverride || getToken();
    if (!token) {
      setBootstrapping(false);
      return null;
    }
    setBootstrapping(true);
    try {
      const res = await fetch(`${API_BASE}/api/erp/bootstrap`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (res.status === 401) {
        clearClientSession();
        return null;
      }
      const data = await res.json();
      if (res.status === 403 && (data.code === 'MFA_REQUIRED' || data.code === 'MFA_ENROLLMENT_REQUIRED')) {
        setPending2fa({
          required: true,
          enrollmentRequired: data.code === 'MFA_ENROLLMENT_REQUIRED',
        });
        setUser(null);
        setModules([]);
        setRegistryModules([]);
        setSidebar([]);
        setBootstrapping(false);
        return null;
      }
      if (!res.ok) {
        if (data.code === 'ACCOUNT_INACTIVE' || data.code === 'ACCESS_EXPIRED') clearClientSession();
        setBootstrapping(false);
        return null;
      }
      setPending2fa({ required: false, enrollmentRequired: false });
      setUser(data.user);
      setModules(Array.isArray(data.modules) ? data.modules : []);
      setRegistryModules(Array.isArray(data.registryModules) ? data.registryModules : []);
      setSidebar(Array.isArray(data.sidebar) ? data.sidebar : []);
      setProfileType(data.profileType || 'staff');
      setBadges(data.badges || { unreadNotifications: 0, unreadChatMessages: 0, pendingApprovals: 0 });
      setCompliance(data.compliance || { activeSuperAdmins: 1, needsSecondSuperAdmin: false, pendingConfirmations: {} });
      const adminSummary = { id: data.user.admin_id || data.user.id, email: data.user.email, name: data.user.full_name };
      localStorage.setItem('cghi_admin', JSON.stringify(adminSummary));
      setAdmin(adminSummary);
      setBootstrapping(false);
      return data;
    } catch {
      setBootstrapping(false);
      return null;
    }
  }, [logout]);

  useEffect(() => {
    if (getToken()) {
      refreshBootstrap();
    }
    const handleUnauth = () => logout();
    window.addEventListener('erp:unauthorized', handleUnauth);
    return () => window.removeEventListener('erp:unauthorized', handleUnauth);
  }, [refreshBootstrap, logout]);

  const login = useCallback(async (token, adminData, options = {}) => {
    localStorage.setItem('cghi_token', token);
    if (options.requires2fa) {
      setPending2fa({
        required: true,
        enrollmentRequired: Boolean(options.enrollmentRequired),
      });
      setAdmin(null);
      setUser(null);
      return null;
    }
    localStorage.setItem('cghi_admin', JSON.stringify(adminData));
    setAdmin(adminData);
    setPending2fa({ required: false, enrollmentRequired: false });
    return refreshBootstrap(token);
  }, [refreshBootstrap]);

  const hasPermission = useCallback((moduleCode, action = 'view', sectionCode = null) => {
    if (moduleCode === 'cms' && sectionCode) {
      const module = user?.permissions?.cms;
      const section = module?.sections?.[sectionCode];
      return Boolean(module?.actions?.includes(action) && section?.actions?.includes(action));
    }
    const aliases = { sys_audit: 'm10_audit_log', sys_settings: 'm11_system_settings' };
    const perm = user?.permissions?.[moduleCode] || user?.permissions?.[aliases[moduleCode]];
    if (moduleCode === 'cms') {
      return Boolean(perm?.actions?.includes(action));
    }
    return Boolean(perm && Array.isArray(perm.actions) && perm.actions.includes(action));
  }, [user]);

  const isAuthenticated = Boolean(getToken() && user && !pending2fa.required);

  return (
    <AuthContext.Provider
      value={{
        admin,
        user,
        modules,
        registryModules,
        sidebar,
        profileType,
        badges,
        compliance,
        bootstrapping,
        pending2fa,
        login,
        logout,
        refreshBootstrap,
        hasPermission,
        isAuthenticated,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
