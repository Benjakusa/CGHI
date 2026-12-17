const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission, getPermissionScope } = require('../../middleware/erpAuth');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('erp_search', 'view'), async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return res.json({ query: q, total: 0, groups: [], searchedModules: [] });
    }
    const like = `%${q.toLowerCase()}%`;
    const user = req.erpUser;
    const perms = req.permissions;
    const groups = [];
    const searchedModules = [];

    const activeSet = new Set(
      (await db.all('SELECT code FROM erp_modules WHERE is_active = TRUE')).map((m) => m.code),
    );

    if (activeSet.has('sys_users') && hasPermission(perms, 'sys_users', 'view')) {
      searchedModules.push('sys_users');
      const scope = getPermissionScope(perms, 'sys_users');
      let rows = [];
      if (scope === 'all') {
        rows = await db.all(
          `SELECT id, full_name, email, job_title, status FROM erp_users
           WHERE LOWER(full_name) LIKE $1 OR LOWER(email) LIKE $1 OR LOWER(COALESCE(staff_number,'')) LIKE $1
           ORDER BY full_name ASC LIMIT 10`,
          [like],
        );
      } else if (scope === 'department' && user.department_id) {
        rows = await db.all(
          `SELECT id, full_name, email, job_title, status FROM erp_users
           WHERE department_id = $2 AND (LOWER(full_name) LIKE $1 OR LOWER(email) LIKE $1)
           ORDER BY full_name ASC LIMIT 10`,
          [like, user.department_id],
        );
      } else {
        rows = await db.all(
          `SELECT id, full_name, email, job_title, status FROM erp_users
           WHERE id = $2 AND (LOWER(full_name) LIKE $1 OR LOWER(email) LIKE $1)`,
          [like, user.id],
        );
      }
      if (rows.length) {
        groups.push({
          moduleCode: 'sys_users',
          moduleName: 'Users',
          items: rows.map((r) => ({
            id: `user-${r.id}`,
            title: r.full_name,
            subtitle: `${r.email} · ${r.job_title || 'Staff'} (${r.status})`,
            route: '/erp/system/users',
            type: 'User',
          })),
        });
      }
    }

    if (activeSet.has('erp_approvals') && hasPermission(perms, 'erp_approvals', 'view')) {
      searchedModules.push('erp_approvals');
      const scope = getPermissionScope(perms, 'erp_approvals');
      const clauses = ['(LOWER(document_number) LIKE $1 OR LOWER(title) LIKE $1 OR LOWER(document_type) LIKE $1)'];
      const params = [like];
      if (scope === 'own') {
        params.push(user.id);
        clauses.push(`(requester_user_id = $${params.length} OR current_approver_user_id = $${params.length})`);
      } else if (scope === 'department' && user.department_id) {
        params.push(user.department_id, user.id);
        clauses.push(`(department_id = $${params.length - 1} OR requester_user_id = $${params.length} OR current_approver_user_id = $${params.length})`);
      }
      const rows = await db.all(
        `SELECT id, document_number, title, document_type, status
         FROM erp_approval_requests WHERE ${clauses.join(' AND ')} ORDER BY submitted_at DESC LIMIT 10`,
        params,
      );
      if (rows.length) {
        groups.push({
          moduleCode: 'erp_approvals',
          moduleName: 'Approval Requests',
          items: rows.map((r) => ({
            id: `app-${r.id}`,
            title: `${r.document_number} — ${r.title}`,
            subtitle: `${r.document_type} · ${r.status}`,
            route: '/erp/approvals',
            type: 'Approval',
          })),
        });
      }
    }

    if (activeSet.has('erp_documents') && hasPermission(perms, 'erp_documents', 'view')) {
      searchedModules.push('erp_documents');
      const scope = getPermissionScope(perms, 'erp_documents');
      const clauses = ['(LOWER(original_filename) LIKE $1 OR LOWER(title) LIKE $1 OR LOWER(module_code) LIKE $1 OR LOWER(record_type) LIKE $1)'];
      const params = [like];
      if (scope !== 'all') {
        params.push(user.id);
        clauses.push(`uploaded_by = $${params.length}`);
      }
      const rows = await db.all(
        `SELECT id, original_filename, title, module_code, record_type, created_at FROM erp_documents
         WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 10`,
        params,
      );
      if (rows.length) {
        groups.push({
          moduleCode: 'erp_documents',
          moduleName: 'Private Documents',
          items: rows.map((r) => ({
            id: `doc-${r.id}`,
            title: r.title || r.original_filename,
            subtitle: `${r.module_code} · ${r.record_type || 'attachment'}`,
            route: '/erp/documents',
            type: 'Document',
          })),
        });
      }
    }

    if (activeSet.has('erp_notifications') && hasPermission(perms, 'erp_notifications', 'view')) {
      searchedModules.push('erp_notifications');
      const rows = await db.all(
        `SELECT id, title, message, event_type, action_url FROM erp_notifications
         WHERE user_id = $2 AND (LOWER(title) LIKE $1 OR LOWER(message) LIKE $1)
         ORDER BY created_at DESC LIMIT 8`,
        [like, user.id],
      );
      if (rows.length) {
        groups.push({
          moduleCode: 'erp_notifications',
          moduleName: 'Notifications',
          items: rows.map((r) => ({
            id: `notif-${r.id}`,
            title: r.title,
            subtitle: r.message,
            route: r.action_url || '/erp/notifications',
            type: 'Notification',
          })),
        });
      }
    }

    if (activeSet.has('cms') && hasPermission(perms, 'cms', 'view')) {
      const cmsResults = [];
      if (hasPermission(perms, 'cms_news', 'view')) {
        searchedModules.push('cms:news');
        const rows = await db.all(
          'SELECT id, title, category, published FROM news WHERE LOWER(title) LIKE $1 OR LOWER(COALESCE(excerpt,\'\')) LIKE $1 ORDER BY created_at DESC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `news-${r.id}`, title: r.title, subtitle: `News · ${r.published ? 'Published' : 'Draft'}`, route: '/erp/cms/news', type: 'News & Insights' })));
      }
      if (hasPermission(perms, 'cms_heroes', 'view')) {
        searchedModules.push('cms:heroes');
        const rows = await db.all(
          'SELECT id, title, published FROM heroes WHERE LOWER(title) LIKE $1 OR LOWER(COALESCE(topic,\'\')) LIKE $1 OR LOWER(COALESCE(description,\'\')) LIKE $1 ORDER BY sort_order ASC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `hero-${r.id}`, title: r.title, subtitle: `Hero Slide · ${r.published ? 'Published' : 'Draft'}`, route: '/erp/cms/heroes', type: 'Homepage Heroes' })));
      }
      if (hasPermission(perms, 'cms_partners', 'view')) {
        searchedModules.push('cms:partners');
        const rows = await db.all(
          'SELECT id, name, website, published FROM partners WHERE LOWER(name) LIKE $1 OR LOWER(COALESCE(website,\'\')) LIKE $1 ORDER BY sort_order ASC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `partner-${r.id}`, title: r.name, subtitle: `Partner · ${r.published ? 'Published' : 'Draft'}`, route: '/erp/cms/partners', type: 'Partners' })));
      }
      if (hasPermission(perms, 'cms_team', 'view')) {
        searchedModules.push('cms:leadership_team');
        const rows = await db.all(
          'SELECT id, name, role, published FROM team_members WHERE LOWER(name) LIKE $1 OR LOWER(COALESCE(role,\'\')) LIKE $1 ORDER BY sort_order ASC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `team-${r.id}`, title: r.name, subtitle: `${r.role || 'Team'} · ${r.published ? 'Published' : 'Draft'}`, route: '/erp/cms/team', type: 'Leadership & Team' })));
      }
      if (hasPermission(perms, 'cms_careers', 'view')) {
        searchedModules.push('cms:job_adverts');
        const rows = await db.all(
          'SELECT id, title, department, published FROM jobs WHERE LOWER(title) LIKE $1 OR LOWER(COALESCE(department,\'\')) LIKE $1 ORDER BY created_at DESC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `job-${r.id}`, title: r.title, subtitle: `Job Advert · ${r.department || 'General'}`, route: '/erp/cms/job-adverts', type: 'Job Adverts' })));
      }
      if (hasPermission(perms, 'cms_resources', 'view')) {
        searchedModules.push('cms:resources');
        const rows = await db.all(
          'SELECT id, title, description FROM resources WHERE LOWER(title) LIKE $1 OR LOWER(COALESCE(description,\'\')) LIKE $1 ORDER BY created_at DESC LIMIT 6',
          [like],
        );
        cmsResults.push(...rows.map((r) => ({ id: `res-${r.id}`, title: r.title, subtitle: `Resource · Document`, route: '/erp/cms/resources', type: 'Resources' })));
      }
      if (hasPermission(perms, 'cms_enquiries', 'view')) {
        searchedModules.push('cms:careers_jobs');
        const [apps, contacts] = await Promise.all([
          db.all(
            "SELECT id, name, job_title, role_title FROM job_applications WHERE LOWER(name) LIKE $1 OR LOWER(COALESCE(job_title, role_title, '')) LIKE $1 ORDER BY created_at DESC LIMIT 5",
            [like],
          ),
          db.all(
            'SELECT id, name, subject FROM contact_messages WHERE LOWER(name) LIKE $1 OR LOWER(COALESCE(subject,\'\')) LIKE $1 ORDER BY created_at DESC LIMIT 5',
            [like],
          ),
        ]);
        cmsResults.push(...apps.map((r) => ({ id: `appn-${r.id}`, title: r.name, subtitle: `Application · ${r.role_title || r.job_title || 'Vacancy'}`, route: '/erp/cms/careers-jobs', type: 'Careers / Jobs' })));
        cmsResults.push(...contacts.map((r) => ({ id: `msg-${r.id}`, title: r.name, subtitle: `Enquiry · ${r.subject || 'Contact'}`, route: '/erp/cms/careers-jobs', type: 'Careers / Jobs' })));
      }
      if (cmsResults.length) {
        groups.push({ moduleCode: 'cms', moduleName: 'Content Management (CMS)', items: cmsResults });
      }
    }

    if (activeSet.has('m1_grants_projects_budgets') && hasPermission(perms, 'm1_grants_projects_budgets', 'view')) {
      searchedModules.push('m1_grants_projects_budgets');
      const [grants, projects] = await Promise.all([
        db.all('SELECT id, grant_code, title, status FROM erp_grants WHERE LOWER(grant_code) LIKE $1 OR LOWER(title) LIKE $1 LIMIT 6', [like]),
        db.all('SELECT id, project_code, name, status FROM erp_projects WHERE LOWER(project_code) LIKE $1 OR LOWER(name) LIKE $1 LIMIT 6', [like]),
      ]);
      const gItems = [
        ...grants.map((g) => ({ id: `grt-${g.id}`, title: `${g.grant_code} — ${g.title}`, subtitle: `Grant · ${g.status}`, route: '/erp/grants', type: 'Grant' })),
        ...projects.map((p) => ({ id: `prj-${p.id}`, title: `${p.project_code} — ${p.name}`, subtitle: `Project · ${p.status}`, route: '/erp/grants', type: 'Project' })),
      ];
      if (gItems.length) groups.push({ moduleCode: 'm1_grants_projects_budgets', moduleName: 'Grants & Projects', items: gItems });
    }

    if (activeSet.has('m2_travel_requisitions') && hasPermission(perms, 'm2_travel_requisitions', 'view')) {
      searchedModules.push('m2_travel_requisitions');
      const trScope = getPermissionScope(perms, 'm2_travel_requisitions');
      const trRows = await db.all(
        `SELECT id, tr_number, destination, purpose, status FROM erp_travel_requisitions
         WHERE (LOWER(tr_number) LIKE $1 OR LOWER(destination) LIKE $1 OR LOWER(purpose) LIKE $1)
           ${trScope === 'own' ? 'AND (requester_user_id = $2 OR traveler_user_id = $2)' : ''}
         ORDER BY created_at DESC LIMIT 8`,
        trScope === 'own' ? [like, user.id] : [like],
      );
      if (trRows.length) {
        groups.push({
          moduleCode: 'm2_travel_requisitions',
          moduleName: 'Travel Requisitions',
          items: trRows.map((r) => ({ id: `tr-${r.id}`, title: `${r.tr_number} — ${r.destination}`, subtitle: `${r.purpose} · ${r.status}`, route: '/erp/travel', type: 'Travel' })),
        });
      }
    }

    if (activeSet.has('m4_procurement') && hasPermission(perms, 'm4_procurement', 'view')) {
      searchedModules.push('m4_procurement');
      const [prs, pos] = await Promise.all([
        db.all('SELECT id, pr_number, justification, status FROM erp_purchase_requisitions WHERE LOWER(pr_number) LIKE $1 OR LOWER(justification) LIKE $1 LIMIT 6', [like]),
        db.all('SELECT id, po_number, status FROM erp_purchase_orders WHERE LOWER(po_number) LIKE $1 LIMIT 6', [like]),
      ]);
      const pItems = [
        ...prs.map((r) => ({ id: `pr-${r.id}`, title: r.pr_number, subtitle: `${r.justification} · ${r.status}`, route: '/erp/procurement', type: 'PR' })),
        ...pos.map((r) => ({ id: `po-${r.id}`, title: r.po_number, subtitle: `Purchase Order · ${r.status}`, route: '/erp/procurement', type: 'PO' })),
      ];
      if (pItems.length) groups.push({ moduleCode: 'm4_procurement', moduleName: 'Procurement', items: pItems });
    }

    if (activeSet.has('m5_suppliers') && hasPermission(perms, 'm5_suppliers', 'view')) {
      searchedModules.push('m5_suppliers');
      const supRows = await db.all('SELECT id, supplier_code, legal_name, status FROM erp_suppliers WHERE LOWER(supplier_code) LIKE $1 OR LOWER(legal_name) LIKE $1 LIMIT 8', [like]);
      if (supRows.length) {
        groups.push({
          moduleCode: 'm5_suppliers',
          moduleName: 'Suppliers',
          items: supRows.map((s) => ({ id: `sup-${s.id}`, title: `${s.supplier_code} — ${s.legal_name}`, subtitle: `Supplier · ${s.status}`, route: '/erp/suppliers', type: 'Supplier' })),
        });
      }
    }

    if (activeSet.has('m6_invoices') && hasPermission(perms, 'm6_invoices', 'view')) {
      searchedModules.push('m6_invoices');
      const invRows = await db.all('SELECT id, inv_number, supplier_invoice_number, status FROM erp_invoices WHERE LOWER(inv_number) LIKE $1 OR LOWER(supplier_invoice_number) LIKE $1 LIMIT 8', [like]);
      if (invRows.length) {
        groups.push({
          moduleCode: 'm6_invoices',
          moduleName: 'Invoices',
          items: invRows.map((i) => ({ id: `inv-${i.id}`, title: `${i.inv_number} (${i.supplier_invoice_number})`, subtitle: `Invoice · ${i.status}`, route: '/erp/invoices', type: 'Invoice' })),
        });
      }
    }

    if (activeSet.has('m7_payments') && hasPermission(perms, 'm7_payments', 'view')) {
      searchedModules.push('m7_payments');
      const payRows = await db.all('SELECT id, pay_number, payee_name, external_reference, status FROM erp_payments WHERE LOWER(pay_number) LIKE $1 OR LOWER(payee_name) LIKE $1 OR LOWER(external_reference) LIKE $1 LIMIT 8', [like]);
      if (payRows.length) {
        groups.push({
          moduleCode: 'm7_payments',
          moduleName: 'Payments',
          items: payRows.map((p) => ({ id: `pay-${p.id}`, title: `${p.pay_number} — ${p.payee_name}`, subtitle: `Payment · ${p.status}`, route: '/erp/payments', type: 'Payment' })),
        });
      }
    }

    if (activeSet.has('m10_audit_log') && hasPermission(perms, 'm10_audit_log', 'view')) {
      searchedModules.push('m10_audit_log');
      const scope = getPermissionScope(perms, 'm10_audit_log');
      const params = [like];
      const clauses = ['(LOWER(action) LIKE $1 OR LOWER(module_code) LIKE $1 OR LOWER(COALESCE(record_number,\'\')) LIKE $1 OR LOWER(COALESCE(actor_email,\'\')) LIKE $1)'];
      if (scope !== 'all') {
        params.push(user.id);
        clauses.push(`actor_user_id = $${params.length}`);
      }
      const rows = await db.all(
        `SELECT id, action, module_code, record_number, actor_email, created_at FROM erp_audit_logs
         WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 8`,
        params,
      );
      if (rows.length) {
        groups.push({
          moduleCode: 'm10_audit_log',
          moduleName: 'Audit Log',
          items: rows.map((r) => ({
            id: `aud-${r.id}`,
            title: `${r.module_code}: ${r.action}`,
            subtitle: `${r.actor_email || 'system'} · ${r.record_number || `#${r.id}`}`,
            route: '/erp/system/audit',
            type: 'Audit Event',
          })),
        });
      }
    }

    const total = groups.reduce((s, g) => s + g.items.length, 0);
    res.json({ query: q, total, groups, searchedModules });
  } catch (e) { next(e); }
});

module.exports = router;
