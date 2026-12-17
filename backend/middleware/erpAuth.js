const jwt = require('jsonwebtoken');
const db = require('../db');

const SCOPE_RANK = { own: 1, team: 2, project: 3, department: 4, all: 5 };

const LEGACY_MODULE_ALIASES = {
  cms_overview: { moduleCode: 'cms', section: null },
  cms_heroes: { moduleCode: 'cms', section: 'heroes' },
  cms_news: { moduleCode: 'cms', section: 'news' },
  cms_partners: { moduleCode: 'cms', section: 'partners' },
  cms_team: { moduleCode: 'cms', section: 'leadership_team' },
  cms_careers: { moduleCode: 'cms', section: 'job_adverts' },
  cms_resources: { moduleCode: 'cms', section: 'resources' },
  cms_job_applications: { moduleCode: 'cms', section: 'job_adverts' },
  cms_enquiries: { moduleCode: 'cms', section: 'careers_jobs' },
  sys_audit: { moduleCode: 'm10_audit_log', section: null },
  sys_settings: { moduleCode: 'm11_system_settings', section: null },
};

function canonicalModuleRequest(moduleCode) {
  return LEGACY_MODULE_ALIASES[moduleCode] || { moduleCode, section: null };
}

async function loadUserWithPermissions(userId) {
  const user = await db.get(
    `SELECT u.*, d.name AS department_name, d.code AS department_code,
            l.name AS location_name, l.code AS location_code,
            rt.code AS role_template_code, rt.name AS role_template_name
     FROM erp_users u
     LEFT JOIN erp_departments d ON d.id = u.department_id
     LEFT JOIN erp_locations l ON l.id = u.location_id
     LEFT JOIN LATERAL (
       SELECT rt_inner.code, rt_inner.name
       FROM erp_user_role_assignments ura
       JOIN erp_role_templates rt_inner ON rt_inner.id = ura.role_template_id
       WHERE ura.user_id = u.id
       ORDER BY ura.assigned_at DESC, ura.id DESC
       LIMIT 1
     ) rt ON TRUE
     WHERE u.id = $1`,
    [userId],
  );
  if (!user) return null;

  const permsRows = await db.all(
    `SELECT p.module_code, p.actions, p.record_scope, p.cms_sections
     FROM erp_user_permissions p
     JOIN erp_modules m ON m.code = p.module_code
     WHERE p.user_id = $1 AND m.is_active = TRUE`,
    [userId],
  );

  const permissions = {};
  for (const r of permsRows) {
    permissions[r.module_code] = {
      actions: Array.isArray(r.actions) ? r.actions : [],
      record_scope: r.record_scope || 'own',
      sections: r.cms_sections && typeof r.cms_sections === 'object' ? r.cms_sections : {},
    };
  }

  // Compatibility view for existing CMS route guards and UI callers. These aliases
  // are derived from the single CMS grant; they are not registry modules or grants.
  const cms = permissions.cms;
  if (cms) {
    for (const [alias, { section }] of Object.entries(LEGACY_MODULE_ALIASES)) {
      if (!alias.startsWith('cms_')) continue;
      if (!section) {
        if (cms.actions.includes('view')) permissions[alias] = { ...cms, actions: ['view'] };
        continue;
      }
      const grant = cms.sections[section];
      if (grant && Array.isArray(grant.actions)) {
        permissions[alias] = { actions: grant.actions, record_scope: grant.record_scope || cms.record_scope, sections: {} };
      }
    }
  }

  // Keep deprecated System route checks working while the registry exposes M10/M11 only.
  if (permissions.m10_audit_log) permissions.sys_audit = permissions.m10_audit_log;
  if (permissions.m11_system_settings) permissions.sys_settings = permissions.m11_system_settings;
  return { user, permissions };
}

function signErpToken(user, { mfaVerified, expiresIn }) {
  return jwt.sign(
    {
      id: user.id,
      adminId: user.admin_id || null,
      email: user.email,
      name: user.full_name,
      tv: user.token_version,
      mfa_verified: Boolean(mfaVerified),
    },
    process.env.JWT_SECRET,
    { expiresIn },
  );
}

function sanitizeUserForClient(user, permissions = {}) {
  return {
    id: user.id,
    admin_id: user.admin_id,
    staff_number: user.staff_number,
    email: user.email,
    full_name: user.full_name,
    name: user.full_name,
    job_title: user.job_title,
    phone: user.phone,
    department_id: user.department_id,
    department_name: user.department_name || null,
    department_code: user.department_code || null,
    manager_user_id: user.manager_user_id,
    location_id: user.location_id,
    location_name: user.location_name || null,
    staff_grade: user.staff_grade,
    status: user.status,
    access_expires_at: user.access_expires_at,
    is_super_admin: Boolean(user.is_super_admin),
    require_2fa: Boolean(user.require_2fa),
    totp_enabled: Boolean(user.totp_enabled),
    last_login_at: user.last_login_at,
    role_template_code: user.role_template_code || null,
    role_template_name: user.role_template_name || null,
    sidebar_preferences: user.sidebar_preferences && typeof user.sidebar_preferences === 'object' ? user.sidebar_preferences : {},
    permissions,
  };
}

function requireErpAuth({ allowPending2fa = false } = {}) {
  return async function erpAuthMiddleware(req, res, next) {
    try {
      if (!process.env.JWT_SECRET) {
        return res.status(500).json({ error: 'Server misconfigured: JWT_SECRET is not set.' });
      }
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Unauthorized – no token provided' });
      }
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token || token === 'undefined' || token === 'null') {
        return res.status(401).json({ error: 'Unauthorized – malformed token' });
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return res.status(401).json({ error: 'Unauthorized – invalid or expired token' });
      }

      const loaded = await loadUserWithPermissions(decoded.id);
      if (!loaded) {
        return res.status(401).json({ error: 'Unauthorized – user account not found' });
      }
      const { user, permissions } = loaded;

      if (user.status !== 'active') {
        return res.status(403).json({ error: `Access revoked: account is ${user.status}.`, code: 'ACCOUNT_INACTIVE' });
      }
      if (user.access_expires_at && new Date(user.access_expires_at) <= new Date()) {
        return res.status(403).json({ error: 'Temporary access has expired.', code: 'ACCESS_EXPIRED' });
      }
      if (Number(user.token_version) !== Number(decoded.tv || 1)) {
        return res.status(401).json({ error: 'Session invalidated. Please sign in again.', code: 'SESSION_REVOKED' });
      }

      const needs2fa = Boolean(user.totp_enabled || user.require_2fa);
      if (needs2fa && !decoded.mfa_verified && !allowPending2fa) {
        return res.status(403).json({
          error: user.totp_enabled
            ? 'Two-factor authentication verification required.'
            : 'Two-factor authentication enrollment required.',
          code: user.totp_enabled ? 'MFA_REQUIRED' : 'MFA_ENROLLMENT_REQUIRED',
        });
      }

      req.erpUser = user;
      req.permissions = permissions;
      req.mfaVerified = Boolean(decoded.mfa_verified);
      req.admin = { id: user.admin_id || user.id, email: user.email, name: user.full_name };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Enforces deny-by-default module action permissions on the server.
 * Note: 'administer' never implicitly grants 'approve' (Section 4.2).
 */
function requireModulePermission(moduleCode, action, scopeCheckFn = null, explicitSection = null) {
  return async function modulePermissionMiddleware(req, res, next) {
    try {
      const resolved = explicitSection
        ? { moduleCode: moduleCode === 'cms' ? 'cms' : moduleCode, section: explicitSection }
        : canonicalModuleRequest(moduleCode);
      const modulePerm = req.permissions?.[resolved.moduleCode];
      const sectionPerm = resolved.section ? modulePerm?.sections?.[resolved.section] : null;
      const perm = resolved.section ? sectionPerm : modulePerm;
      const moduleAllowsAction = !resolved.section || (Array.isArray(modulePerm?.actions) && modulePerm.actions.includes(action));
      if (!perm || !moduleAllowsAction || !Array.isArray(perm.actions) || !perm.actions.includes(action)) {
        return res.status(403).json({
          error: `Forbidden: missing "${action}" permission for module "${moduleCode}".`,
          code: 'PERMISSION_DENIED',
        });
      }
      req.permissionScope = perm.record_scope || 'own';
      if (typeof scopeCheckFn === 'function') {
        const allowed = await scopeCheckFn(req, req.permissionScope);
        if (!allowed) {
          return res.status(403).json({
            error: 'Forbidden: record is outside your authorized scope.',
            code: 'SCOPE_DENIED',
          });
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

function hasPermission(permissions, moduleCode, action) {
  const resolved = canonicalModuleRequest(moduleCode);
  const modulePerm = permissions?.[resolved.moduleCode];
  if (resolved.section) {
    const perm = modulePerm?.sections?.[resolved.section] || permissions?.[moduleCode];
    return Boolean(modulePerm?.actions?.includes(action) && perm?.actions?.includes(action));
  }
  const perm = modulePerm || permissions?.[moduleCode];
  return Boolean(perm && Array.isArray(perm.actions) && perm.actions.includes(action));
}

function isRecordWithinScope({ scope, user, recordOwnerId, recordDepartmentId, recordProjectId, userProjectIds = [], recordTeamMemberIds = [] }) {
  if (scope === 'all') return true;
  if (scope === 'project') return Boolean(recordProjectId && userProjectIds.map(Number).includes(Number(recordProjectId)));
  if (scope === 'department') {
    return Boolean(user.department_id && Number(recordDepartmentId) === Number(user.department_id));
  }
  if (scope === 'team') {
    return Number(recordOwnerId) === Number(user.id) || recordTeamMemberIds.includes(Number(recordOwnerId));
  }
  return Number(recordOwnerId) === Number(user.id);
}

function requireCmsSectionPermission(sectionCode, action, scopeCheckFn = null) {
  return requireModulePermission('cms', action, scopeCheckFn, sectionCode);
}

function requireCmsPublishOnCreate(sectionCode) {
  return (req, res, next) => {
    const status = req.body?.status;
    const published = req.body?.published;
    const isPublished = status === 'published' || published === true || published === 1 || published === '1' || published === 'true';
    if (!isPublished) return next();
    return requireCmsSectionPermission(sectionCode, 'publish')(req, res, next);
  };
}

function requireCmsPublicationTransition(sectionCode, table) {
  const allowedTables = new Set(['heroes', 'news', 'partners', 'jobs', 'resources']);
  if (!allowedTables.has(table)) throw new Error('Unsupported CMS publication table.');
  return async (req, res, next) => {
    try {
      let target;
      if (req.body?.status === 'published') target = true;
      else if (req.body?.status === 'draft') target = false;
      else if (req.body?.published !== undefined) {
        const value = req.body.published;
        target = value === true || value === 1 || value === '1' || value === 'true';
      } else return next();

      const current = await db.get(`SELECT published FROM ${table} WHERE id = $1`, [req.params.id]);
      if (!current || Boolean(current.published) === target) return next();
      return requireCmsSectionPermission(sectionCode, target ? 'publish' : 'unpublish')(req, res, next);
    } catch (err) { next(err); }
  };
}

function requireAnyModulePermission(candidates = []) {
  return async function anyModulePermissionMiddleware(req, res, next) {
    for (const [modCode, action] of candidates) {
      if (hasPermission(req.permissions, modCode, action)) {
        const resolved = canonicalModuleRequest(modCode);
        const modPerm = req.permissions?.[resolved.moduleCode];
        req.permissionScope = (resolved.section ? modPerm?.sections?.[resolved.section]?.record_scope : modPerm?.record_scope) || 'own';
        return next();
      }
    }
    return res.status(403).json({
      error: 'Forbidden: missing required module permission.',
      code: 'PERMISSION_DENIED',
    });
  };
}

function getPermissionScope(permissions, moduleCode) {
  const resolved = canonicalModuleRequest(moduleCode);
  const modPerm = permissions?.[resolved.moduleCode];
  if (resolved.section) return modPerm?.sections?.[resolved.section]?.record_scope || modPerm?.record_scope || 'own';
  return modPerm?.record_scope || 'own';
}

module.exports = {
  SCOPE_RANK,
  LEGACY_MODULE_ALIASES,
  canonicalModuleRequest,
  loadUserWithPermissions,
  signErpToken,
  sanitizeUserForClient,
  requireErpAuth,
  requireModulePermission,
  requireAnyModulePermission,
  requireCmsSectionPermission,
  requireCmsPublishOnCreate,
  requireCmsPublicationTransition,
  hasPermission,
  getPermissionScope,
  isRecordWithinScope,
};
