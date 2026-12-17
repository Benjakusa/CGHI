const VALID_SCOPES = new Set(['own', 'team', 'project', 'department', 'all']);

function invalidGrant(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

async function validatePermissionGrant(client, input) {
  const moduleCode = String(input?.module_code || '').trim();
  if (!moduleCode) throw invalidGrant('Permission grant requires a module_code.');

  const module = (await client.query(
    'SELECT code, available_actions, sections, is_active FROM erp_modules WHERE code = $1',
    [moduleCode],
  )).rows[0];
  if (!module || !module.is_active) throw invalidGrant(`Module "${moduleCode}" is not active in the registry.`);

  const available = Array.isArray(module.available_actions) ? module.available_actions : [];
  const actions = [...new Set(Array.isArray(input.actions) ? input.actions : [])];
  if (actions.some((action) => !available.includes(action))) {
    throw invalidGrant(`Permission grant for "${moduleCode}" contains an unsupported action.`);
  }

  const scope = input.record_scope || 'own';
  if (!VALID_SCOPES.has(scope)) throw invalidGrant(`Invalid record scope "${scope}".`);

  const sections = {};
  if (moduleCode === 'cms') {
    const knownSections = new Map((Array.isArray(module.sections) ? module.sections : []).map((section) => [section.code, section]));
    for (const [sectionCode, grant] of Object.entries(input.cms_sections || {})) {
      if (!knownSections.has(sectionCode)) throw invalidGrant(`Unknown CMS section "${sectionCode}".`);
      const sectionActions = [...new Set(Array.isArray(grant?.actions) ? grant.actions : [])];
      if (sectionActions.some((action) => !available.includes(action))) {
        throw invalidGrant(`CMS section "${sectionCode}" contains an unsupported action.`);
      }
      const sectionScope = grant?.record_scope || scope;
      if (!VALID_SCOPES.has(sectionScope)) throw invalidGrant(`Invalid record scope "${sectionScope}" for CMS section.`);
      if (sectionActions.length) sections[sectionCode] = { actions: sectionActions, record_scope: sectionScope };
    }
    for (const sectionAction of Object.values(sections).flatMap((grant) => grant.actions)) {
      if (!actions.includes(sectionAction)) actions.push(sectionAction);
    }
  } else if (input.cms_sections && Object.keys(input.cms_sections).length) {
    throw invalidGrant('CMS section grants can only be assigned on the CMS module.');
  }

  return { module_code: moduleCode, actions, record_scope: scope, cms_sections: sections };
}

module.exports = { validatePermissionGrant, VALID_SCOPES };
