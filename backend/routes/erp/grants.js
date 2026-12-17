const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission, getPermissionScope } = require('../../middleware/erpAuth');
const { checkBudgetLine } = require('../../services/budgetEngine');
const { submitForApproval } = require('../../services/approvalEngine');
const { nextDocumentNumber } = require('../../services/numberingService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

function projectScopeClause(req, alias = 'p') {
  const scope = getPermissionScope(req.permissions, 'm1_grants_projects_budgets');
  if (scope === 'all') return { sql: '', params: [] };
  if (scope === 'department' && req.erpUser.department_id) {
    return { sql: `AND (${alias}.department_id = $1 OR ${alias}.project_lead_user_id = $2)`, params: [req.erpUser.department_id, req.erpUser.id] };
  }
  if (scope === 'project' || scope === 'team') {
    return { sql: `AND (${alias}.project_lead_user_id = $1 OR ${alias}.department_id = $2)`, params: [req.erpUser.id, req.erpUser.department_id || -1] };
  }
  return { sql: `AND ${alias}.project_lead_user_id = $1`, params: [req.erpUser.id] };
}

router.get('/summary', requireModulePermission('m1_grants_projects_budgets', 'view'), async (req, res, next) => {
  try {
    const scopeInfo = projectScopeClause(req, 'p');
    const [donors, grants, trancheTotals, projects, budgetTotals, grantsExpiring] = await Promise.all([
      db.all('SELECT * FROM erp_donors ORDER BY name ASC'),
      db.all(
        `SELECT g.*, d.name AS donor_name, dep.name AS department_name, u.full_name AS pm_name,
                COALESCE((SELECT SUM(t.actual_amount) FROM erp_grant_tranches t WHERE t.grant_id = g.id), 0)::numeric AS received_amount
         FROM erp_grants g
         JOIN erp_donors d ON d.id = g.donor_id
         LEFT JOIN erp_departments dep ON dep.id = g.department_id
         LEFT JOIN erp_users u ON u.id = g.project_manager_user_id
         ORDER BY g.created_at DESC`,
      ),
      db.get(
        `SELECT
           COALESCE(SUM(expected_amount), 0)::numeric AS expected_total,
           COALESCE(SUM(actual_amount), 0)::numeric AS received_total
         FROM erp_grant_tranches`,
      ),
      db.all(
        `SELECT p.*, g.grant_code, g.title AS grant_title, g.currency AS grant_currency,
                d.name AS department_name, u.full_name AS lead_name,
                COALESCE((SELECT SUM(bl.approved_amount) FROM erp_budget_lines bl WHERE bl.project_id = p.id), 0)::numeric AS approved_budget,
                COALESCE((SELECT SUM(fp.amount) FROM erp_financial_postings fp WHERE fp.project_id = p.id AND fp.entry_kind = 'actual'), 0)::numeric AS actual_expenditure,
                GREATEST(0, COALESCE((SELECT SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment') - COALESCE(SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment_release'), 0) FROM erp_financial_postings fp WHERE fp.project_id = p.id), 0))::numeric AS active_commitments
         FROM erp_projects p
         JOIN erp_grants g ON g.id = p.grant_id
         LEFT JOIN erp_departments d ON d.id = p.department_id
         LEFT JOIN erp_users u ON u.id = p.project_lead_user_id
         WHERE 1=1 ${scopeInfo.sql}
         ORDER BY p.created_at DESC`,
        scopeInfo.params,
      ),
      db.get(
        `SELECT
           COALESCE(SUM(approved_amount), 0)::numeric AS total_budget,
           COALESCE((SELECT SUM(amount) FROM erp_financial_postings WHERE entry_kind = 'actual'), 0)::numeric AS total_actual,
           GREATEST(0, COALESCE((SELECT SUM(amount) FILTER (WHERE entry_kind = 'commitment') - COALESCE(SUM(amount) FILTER (WHERE entry_kind = 'commitment_release'), 0) FROM erp_financial_postings), 0))::numeric AS total_commitments
         FROM erp_budget_lines`,
      ),
      db.all(
        `SELECT id, grant_code, title, end_date, reporting_deadline, currency, award_amount
         FROM erp_grants
         WHERE status = 'active' AND end_date <= CURRENT_DATE + INTERVAL '90 days'
         ORDER BY end_date ASC`,
      ),
    ]);

    const budgetLines = await db.all(
      `SELECT bl.*, p.project_code, p.name AS project_name, g.grant_code,
              COALESCE((SELECT SUM(fp.amount) FROM erp_financial_postings fp WHERE fp.budget_line_id = bl.id AND fp.entry_kind = 'actual'), 0)::numeric AS actual_expenditure,
              GREATEST(0, COALESCE((SELECT SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment') - COALESCE(SUM(fp.amount) FILTER (WHERE fp.entry_kind = 'commitment_release'), 0) FROM erp_financial_postings fp WHERE fp.budget_line_id = bl.id), 0))::numeric AS active_commitments
       FROM erp_budget_lines bl
       JOIN erp_projects p ON p.id = bl.project_id
       JOIN erp_grants g ON g.id = bl.grant_id
       WHERE 1=1 ${scopeInfo.sql}
       ORDER BY p.project_code ASC, bl.budget_code ASC`,
      scopeInfo.params,
    );

    const enrichedLines = budgetLines.map((bl) => {
      const approved = Number(bl.approved_amount || 0);
      const actual = Number(bl.actual_expenditure || 0);
      const commit = Number(bl.active_commitments || 0);
      const available = approved - actual - commit;
      const util = approved > 0 ? Math.round(((actual + commit) / approved) * 1000) / 10 : 0;
      return { ...bl, available_budget: available, utilization_percent: util };
    });

    const totalAwarded = grants.reduce((s, g) => s + Number(g.award_amount || 0), 0);
    const totalBudget = Number(budgetTotals?.total_budget || 0);
    const totalActual = Number(budgetTotals?.total_actual || 0);
    const totalCommitments = Number(budgetTotals?.total_commitments || 0);

    res.json({
      kpis: {
        totalAwarded,
        fundingReceived: Number(trancheTotals?.received_total || 0),
        expectedFunding: Number(trancheTotals?.expected_total || 0),
        totalBudget,
        actualExpenditure: totalActual,
        activeCommitments: totalCommitments,
        availableFunding: totalBudget - totalActual - totalCommitments,
        expiringSoonCount: grantsExpiring.length,
      },
      donors,
      grants,
      projects,
      budgetLines: enrichedLines,
      grantsExpiring,
    });
  } catch (e) { next(e); }
});

router.get('/options', async (req, res, next) => {
  try {
    const [projects, budgetLines, activities, departments, users, fy] = await Promise.all([
      db.all("SELECT p.id, p.project_code, p.name, p.grant_id, p.department_id, p.start_date, p.end_date, g.grant_code, g.title AS grant_title FROM erp_projects p JOIN erp_grants g ON g.id = p.grant_id WHERE p.status = 'active' ORDER BY p.project_code ASC"),
      db.all('SELECT bl.id, bl.budget_code, bl.project_id, bl.grant_id, bl.cost_category, bl.description, bl.approved_amount, bl.currency FROM erp_budget_lines bl ORDER BY bl.budget_code ASC'),
      db.all("SELECT id, project_id, activity_code, name FROM erp_project_activities WHERE status <> 'cancelled' ORDER BY activity_code ASC"),
      db.all('SELECT id, code, name FROM erp_departments WHERE is_active = TRUE ORDER BY name ASC'),
      db.all("SELECT id, full_name, email, staff_grade, department_id FROM erp_users WHERE status = 'active' ORDER BY full_name ASC"),
      db.all('SELECT id, code, name, is_active FROM erp_financial_years ORDER BY start_date DESC'),
    ]);
    res.json({ projects, budgetLines, activities, departments, users, financialYears: fy });
  } catch (e) { next(e); }
});

router.get('/budget-check', async (req, res, next) => {
  try {
    const budgetLineId = Number(req.query.budget_line_id);
    const amount = Number(req.query.amount || 0);
    if (!budgetLineId) return res.status(400).json({ error: 'budget_line_id is required.' });
    res.json(await checkBudgetLine(db, budgetLineId, amount));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/donors', requireModulePermission('m1_grants_projects_budgets', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ error: 'Donor name is required.' });
    const code = String(b.code || await nextDocumentNumber('DNR')).trim().toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_donors (code, name, donor_type, registration_details, contact_person, email, phone, address, default_currency, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [code, String(b.name).trim(), b.donor_type || 'institutional', b.registration_details || '', b.contact_person || '', b.email || '', b.phone || '', b.address || '', b.default_currency || 'USD', b.notes || '', req.erpUser.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_donor', recordId: String(row.id), recordNumber: row.code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/grants', requireModulePermission('m1_grants_projects_budgets', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.donor_id || !b.title || !b.start_date || !b.end_date) {
      return res.status(400).json({ error: 'Donor, title, start_date, and end_date are required.' });
    }
    const grantCode = String(b.grant_code || await nextDocumentNumber('GRT')).trim().toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_grants (grant_code, donor_id, title, reference_number, award_amount, currency, start_date, end_date, reporting_deadline, department_id, project_manager_user_id, conditions, reporting_requirements, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [grantCode, Number(b.donor_id), String(b.title).trim(), b.reference_number || '', Number(b.award_amount || 0), b.currency || 'USD', b.start_date, b.end_date, b.reporting_deadline || null, b.department_id || null, b.project_manager_user_id || null, b.conditions || '', b.reporting_requirements || '', b.status || 'active', req.erpUser.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_grant', recordId: String(row.id), recordNumber: row.grant_code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/grants/:id/tranches', requireModulePermission('m1_grants_projects_budgets', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const grant = await db.get('SELECT * FROM erp_grants WHERE id = $1', [req.params.id]);
    if (!grant) return res.status(404).json({ error: 'Grant not found.' });
    const count = (await db.get('SELECT COALESCE(MAX(tranche_number), 0)::int AS m FROM erp_grant_tranches WHERE grant_id = $1', [grant.id]))?.m || 0;
    const actualAmt = Number(b.actual_amount || 0);
    const expectedAmt = Number(b.expected_amount || actualAmt || 0);
    const status = actualAmt >= expectedAmt && actualAmt > 0 ? 'received' : (actualAmt > 0 ? 'partial' : (b.status || 'expected'));
    const row = await db.get(
      `INSERT INTO erp_grant_tranches (grant_id, tranche_number, expected_amount, expected_date, actual_amount, actual_receipt_date, currency, reference_number, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [grant.id, b.tranche_number || count + 1, expectedAmt, b.expected_date || grant.start_date, actualAmt, b.actual_receipt_date || (actualAmt > 0 ? new Date().toISOString().slice(0, 10) : null), b.currency || grant.currency, b.reference_number || '', status, b.notes || ''],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_grant_tranche', recordId: String(row.id), recordNumber: grant.grant_code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/projects', requireModulePermission('m1_grants_projects_budgets', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.grant_id || !b.name || !b.start_date || !b.end_date) {
      return res.status(400).json({ error: 'Grant, project name, start date, and end date are required.' });
    }
    const projectCode = String(b.project_code || await nextDocumentNumber('PRJ')).trim().toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_projects (project_code, grant_id, name, description, department_id, project_lead_user_id, location_id, start_date, end_date, objectives, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [projectCode, Number(b.grant_id), String(b.name).trim(), b.description || '', b.department_id || null, b.project_lead_user_id || req.erpUser.id, b.location_id || null, b.start_date, b.end_date, b.objectives || '', b.status || 'active', req.erpUser.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_project', recordId: String(row.id), recordNumber: row.project_code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/projects/:id/activities', requireModulePermission('m1_grants_projects_budgets', 'edit'), async (req, res, next) => {
  try {
    const project = await db.get('SELECT * FROM erp_projects WHERE id = $1', [req.params.id]);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ error: 'Activity name is required.' });
    const count = (await db.get('SELECT COUNT(*)::int AS c FROM erp_project_activities WHERE project_id = $1', [project.id]))?.c || 0;
    const actCode = String(b.activity_code || `${project.project_code}-ACT-${count + 1}`).toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_project_activities (project_id, activity_code, name, description, responsible_user_id, start_date, end_date, allocated_budget, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [project.id, actCode, String(b.name).trim(), b.description || '', b.responsible_user_id || project.project_lead_user_id, b.start_date || project.start_date, b.end_date || project.end_date, Number(b.allocated_budget || 0), b.status || 'active'],
    );
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/budget-lines', requireModulePermission('m1_grants_projects_budgets', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const project = await db.get('SELECT * FROM erp_projects WHERE id = $1', [b.project_id]);
    if (!project) return res.status(400).json({ error: 'Valid project is required.' });
    const count = (await db.get('SELECT COUNT(*)::int AS c FROM erp_budget_lines WHERE project_id = $1', [project.id]))?.c || 0;
    const budgetCode = String(b.budget_code || `${project.project_code}-BL-${count + 1}`).toUpperCase();
    const row = await db.get(
      `INSERT INTO erp_budget_lines (budget_code, project_id, grant_id, financial_year_id, cost_category, subcategory, description, approved_amount, currency, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [budgetCode, project.id, project.grant_id, b.financial_year_id || null, b.cost_category || 'other', b.subcategory || '', b.description || '', Number(b.approved_amount || 0), b.currency || 'KES', b.notes || '', req.erpUser.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_budget_line', recordId: String(row.id), recordNumber: row.budget_code, action: 'create', newValues: row });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/budget-lines/:id/revisions', requireModulePermission('m1_grants_projects_budgets', 'edit'), async (req, res, next) => {
  try {
    const line = await db.get('SELECT * FROM erp_budget_lines WHERE id = $1', [req.params.id]);
    if (!line) return res.status(404).json({ error: 'Budget line not found.' });
    const b = req.body || {};
    const proposed = Number(b.proposed_amount);
    if (!Number.isFinite(proposed) || proposed < 0 || !String(b.reason || '').trim()) {
      return res.status(400).json({ error: 'Proposed amount and revision reason are required.' });
    }
    const revNum = ((await db.get('SELECT COALESCE(MAX(revision_number), 0)::int AS m FROM erp_budget_revisions WHERE budget_line_id = $1', [line.id]))?.m || 0) + 1;

    // Submit revision via approval engine if submit=true and confirmed workflow exists; otherwise allow direct admin update only if no workflow configured? Never bypass required approvals when workflow exists; require workflow submission if submit flag or check direct edit.
    const wf = await db.get("SELECT * FROM erp_approval_workflows WHERE document_type = 'budget_revision' AND is_active = TRUE AND is_confirmed = TRUE LIMIT 1");
    if (wf || b.submitForApproval) {
      const rev = await db.get(
        `INSERT INTO erp_budget_revisions (budget_line_id, revision_number, previous_amount, proposed_amount, difference_amount, reason, status, requested_by)
         VALUES ($1,$2,$3,$4,$5,$6,'pending_approval',$7) RETURNING *`,
        [line.id, revNum, line.approved_amount, proposed, proposed - Number(line.approved_amount), String(b.reason).trim(), req.erpUser.id],
      );
      const appReq = await submitForApproval({
        documentType: 'budget_revision',
        documentId: rev.id,
        documentNumber: `${line.budget_code}-REV${revNum}`,
        moduleCode: 'm1_grants_projects_budgets',
        title: `Budget revision for ${line.budget_code}`,
        requester: req.erpUser,
        projectId: line.project_id,
        amount: Math.abs(proposed - Number(line.approved_amount)),
        currency: line.currency,
        req,
      });
      await db.run('UPDATE erp_budget_revisions SET approval_request_id = $1 WHERE id = $2', [appReq.id, rev.id]);
      return res.status(201).json({ ...rev, approval_request_id: appReq.id });
    }

    if (!hasPermission(req.permissions, 'm1_grants_projects_budgets', 'administer')) {
      return res.status(422).json({ error: 'Budget revision requires an approved workflow or M1 administer permission.' });
    }

    const rev = await db.withTransaction(async (client) => {
      const r = (await client.query(
        `INSERT INTO erp_budget_revisions (budget_line_id, revision_number, previous_amount, proposed_amount, difference_amount, reason, status, requested_by, approved_by)
         VALUES ($1,$2,$3,$4,$5,$6,'approved',$7,$7) RETURNING *`,
        [line.id, revNum, line.approved_amount, proposed, proposed - Number(line.approved_amount), String(b.reason).trim(), req.erpUser.id],
      )).rows[0];
      await client.query('UPDATE erp_budget_lines SET approved_amount = $1, updated_at = NOW() WHERE id = $2', [proposed, line.id]);
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm1_grants_projects_budgets', recordType: 'erp_budget_revision', recordId: String(r.id), recordNumber: `${line.budget_code}-REV${revNum}`, action: 'budget_revision', previousValues: { approved_amount: line.approved_amount }, newValues: { approved_amount: proposed }, reason: b.reason });
      return r;
    });
    res.status(201).json(rev);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

module.exports = router;
