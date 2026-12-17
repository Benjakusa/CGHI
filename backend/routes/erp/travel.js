const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, getPermissionScope } = require('../../middleware/erpAuth');
const { checkBudgetLine, postFinancialEntry } = require('../../services/budgetEngine');
const { submitForApproval } = require('../../services/approvalEngine');
const { nextDocumentNumber } = require('../../services/numberingService');
const { getSetting, roundMoney } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

function eligibleDaysBetween(departureDate, returnDate) {
  const start = new Date(`${String(departureDate).slice(0, 10)}T00:00:00Z`);
  const end = new Date(`${String(returnDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 1;
  return Math.max(1, Math.round((end - start) / 86400000) + 1);
}

async function calculatePerDiem({ staffGrade = 'standard', locationTier = 'standard', departureDate, returnDate, currency = 'KES' }) {
  const days = eligibleDaysBetween(departureDate, returnDate);
  const rateRow = await db.get(
    `SELECT * FROM erp_rate_schedules
     WHERE schedule_type = 'per_diem'
       AND is_active = TRUE
       AND (staff_grade = $1 OR staff_grade = 'all')
       AND (location_tier = $2 OR location_tier = 'standard')
       AND currency = $3
     ORDER BY (CASE WHEN staff_grade = $1 THEN 2 ELSE 0 END + CASE WHEN location_tier = $2 THEN 1 ELSE 0 END) DESC,
              effective_from DESC
     LIMIT 1`,
    [staffGrade, locationTier, currency],
  );
  const dailyRate = Number(rateRow?.rate_amount || 0);
  const total = roundMoney(days * dailyRate);
  return {
    days,
    dailyRate,
    total,
    currency: rateRow?.currency || currency,
    scheduleCode: rateRow?.code || null,
    scheduleName: rateRow?.name || 'Configured Per Diem',
    isConfirmedRate: Boolean(rateRow?.is_confirmed),
  };
}

function buildTravelScopeClause(req, alias = 'tr') {
  const scope = getPermissionScope(req.permissions, 'm2_travel_requisitions');
  if (scope === 'all') return { sql: '', params: [] };
  if (scope === 'department' && req.erpUser.department_id) {
    return { sql: `AND (${alias}.department_id = $1 OR ${alias}.requester_user_id = $2 OR ${alias}.traveler_user_id = $2)`, params: [req.erpUser.department_id, req.erpUser.id] };
  }
  return { sql: `AND (${alias}.requester_user_id = $1 OR ${alias}.traveler_user_id = $1)`, params: [req.erpUser.id] };
}

/* ==================== M2: TRAVEL REQUISITIONS ==================== */
router.get('/per-diem-estimate', requireModulePermission('m2_travel_requisitions', 'view'), async (req, res, next) => {
  try {
    const staffGrade = req.query.staff_grade || req.erpUser.staff_grade || 'standard';
    const locationTier = req.query.location_tier || 'standard';
    const currency = req.query.currency || 'KES';
    const calc = await calculatePerDiem({
      staffGrade,
      locationTier,
      departureDate: req.query.departure_date,
      returnDate: req.query.return_date,
      currency,
    });
    res.json(calc);
  } catch (e) { next(e); }
});

router.get('/requisitions', requireModulePermission('m2_travel_requisitions', 'view'), async (req, res, next) => {
  try {
    const scopeInfo = buildTravelScopeClause(req, 'tr');
    const rows = await db.all(
      `SELECT tr.*, u.full_name AS requester_name, tv.full_name AS traveler_full_name,
              p.project_code, p.name AS project_name, g.grant_code, bl.budget_code,
              d.name AS department_name, b.id AS btor_id, b.btor_number, b.status AS btor_status
       FROM erp_travel_requisitions tr
       JOIN erp_users u ON u.id = tr.requester_user_id
       LEFT JOIN erp_users tv ON tv.id = tr.traveler_user_id
       JOIN erp_projects p ON p.id = tr.project_id
       JOIN erp_grants g ON g.id = tr.grant_id
       JOIN erp_budget_lines bl ON bl.id = tr.budget_line_id
       LEFT JOIN erp_departments d ON d.id = tr.department_id
       LEFT JOIN erp_btor_reports b ON b.travel_requisition_id = tr.id
       WHERE 1=1 ${scopeInfo.sql}
       ORDER BY tr.created_at DESC LIMIT 200`,
      scopeInfo.params,
    );
    const outstandingAdvances = (await db.get(
      "SELECT COUNT(*)::int AS c, COALESCE(SUM(original_amount - amount_retired), 0)::numeric AS balance FROM erp_staff_advances WHERE staff_user_id = $1 AND status IN ('outstanding','partially_retired')",
      [req.erpUser.id],
    )) || { c: 0, balance: 0 };
    const overdueBtorCount = (await db.get(
      "SELECT COUNT(*)::int AS c FROM erp_btor_reports WHERE traveler_user_id = $1 AND status IN ('draft','returned') AND due_date < CURRENT_DATE",
      [req.erpUser.id],
    ))?.c || 0;
    res.json({ requisitions: rows, compliance: { outstandingAdvancesCount: outstandingAdvances.c, outstandingAdvancesBalance: Number(outstandingAdvances.balance || 0), overdueBtorCount } });
  } catch (e) { next(e); }
});

router.post('/requisitions', requireModulePermission('m2_travel_requisitions', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.project_id || !b.budget_line_id || !b.purpose || !b.destination || !b.departure_date || !b.return_date) {
      return res.status(400).json({ error: 'Project, budget line, purpose, destination, departure date, and return date are required.' });
    }
    const project = await db.get('SELECT * FROM erp_projects WHERE id = $1', [b.project_id]);
    if (!project || project.status !== 'active') {
      return res.status(400).json({ error: 'Travel requires an active project.' });
    }
    const travelerId = b.traveler_user_id ? Number(b.traveler_user_id) : req.erpUser.id;
    const traveler = await db.get('SELECT id, full_name, staff_grade, department_id FROM erp_users WHERE id = $1', [travelerId]);
    const currency = b.currency || 'KES';
    const perDiemCalc = await calculatePerDiem({
      staffGrade: traveler?.staff_grade || 'standard',
      locationTier: b.location_tier || 'standard',
      departureDate: b.departure_date,
      returnDate: b.return_date,
      currency,
    });
    const expenses = Array.isArray(b.estimated_expenses) ? b.estimated_expenses : [];
    const linesSum = expenses.reduce((s, item) => s + Number(item.amount || 0), 0);
    const estimatedTotal = b.estimated_total !== undefined && Number(b.estimated_total) > 0
      ? roundMoney(b.estimated_total)
      : roundMoney(linesSum > 0 ? linesSum : perDiemCalc.total);

    const trNumber = await nextDocumentNumber('TR');
    const row = await db.get(
      `INSERT INTO erp_travel_requisitions
         (tr_number, requester_user_id, traveler_user_id, traveler_type, traveler_name, additional_travelers,
          department_id, project_id, activity_id, grant_id, budget_line_id, purpose, trip_type, destination,
          location_tier, departure_date, return_date, justification, itinerary, accommodation_required,
          accommodation_notes, transport_mode, vehicle_notes, estimated_expenses, per_diem_calc, estimated_total,
          currency, advance_requested, advance_amount, advance_method, advance_destination, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,'draft')
       RETURNING *`,
      [
        trNumber, req.erpUser.id, traveler?.id || null, b.traveler_type || 'staff', b.traveler_name || traveler?.full_name || '',
        JSON.stringify(b.additional_travelers || []),
        b.department_id || traveler?.department_id || req.erpUser.department_id || null,
        project.id, b.activity_id || null, project.grant_id, Number(b.budget_line_id),
        String(b.purpose).trim(), b.trip_type || 'field_supervision', String(b.destination).trim(),
        b.location_tier || 'standard', b.departure_date, b.return_date, b.justification || '',
        JSON.stringify(b.itinerary || []), Boolean(b.accommodation_required), b.accommodation_notes || '',
        b.transport_mode || 'public_transport', b.vehicle_notes || '', JSON.stringify(expenses),
        JSON.stringify(perDiemCalc), estimatedTotal, currency,
        Boolean(b.advance_requested), roundMoney(b.advance_amount || 0), b.advance_method || 'mpesa', b.advance_destination || '',
      ],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm2_travel_requisitions', recordType: 'travel_requisition', recordId: String(row.id), recordNumber: row.tr_number, action: 'create', newValues: { destination: row.destination, estimated_total: row.estimated_total } });
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/requisitions/:id/submit', requireModulePermission('m2_travel_requisitions', 'submit'), async (req, res, next) => {
  try {
    const tr = await db.get('SELECT * FROM erp_travel_requisitions WHERE id = $1', [req.params.id]);
    if (!tr) return res.status(404).json({ error: 'Travel requisition not found.' });
    if (!['draft', 'returned'].includes(tr.status)) {
      return res.status(409).json({ error: `Cannot submit travel requisition from status "${tr.status}".` });
    }
    if (tr.traveler_user_id) {
      const overdue = await db.get(
        "SELECT btor_number FROM erp_btor_reports WHERE traveler_user_id = $1 AND status IN ('draft','returned') AND due_date < CURRENT_DATE LIMIT 1",
        [tr.traveler_user_id],
      );
      if (overdue) {
        return res.status(422).json({ error: `Travel blocked: traveler has overdue BTOR (${overdue.btor_number}). Complete settlement first.` });
      }
      const unretired = await db.get(
        "SELECT advance_number FROM erp_staff_advances WHERE staff_user_id = $1 AND status IN ('outstanding','partially_retired') AND expected_retirement_date < CURRENT_DATE LIMIT 1",
        [tr.traveler_user_id],
      );
      if (unretired) {
        return res.status(422).json({ error: `Travel blocked: unretired overdue advance (${unretired.advance_number}).` });
      }
      const overlap = await db.get(
        `SELECT tr_number FROM erp_travel_requisitions
         WHERE id <> $1 AND traveler_user_id = $2
           AND status NOT IN ('rejected','cancelled','closed','settled')
           AND departure_date <= $4::date AND return_date >= $3::date LIMIT 1`,
        [tr.id, tr.traveler_user_id, tr.departure_date, tr.return_date],
      );
      if (overlap) {
        return res.status(422).json({ error: `Overlapping travel request exists (${overlap.tr_number}).` });
      }
    }

    const budgetCheck = await checkBudgetLine(db, tr.budget_line_id, tr.estimated_total);
    if (budgetCheck.blocked) {
      return res.status(422).json({ error: `Budget exceeded: ${tr.currency} ${budgetCheck.availableBudget} available vs ${tr.estimated_total} requested.` });
    }

    const project = await db.get('SELECT project_lead_user_id FROM erp_projects WHERE id = $1', [tr.project_id]);
    const approvalReq = await submitForApproval({
      documentType: 'travel_requisition',
      documentId: tr.id,
      documentNumber: tr.tr_number,
      moduleCode: 'm2_travel_requisitions',
      title: `Travel: ${tr.destination} — ${tr.purpose}`,
      requester: req.erpUser,
      departmentId: tr.department_id,
      projectId: tr.project_id,
      amount: tr.estimated_total,
      currency: tr.currency,
      explicitApprovers: { projectLeadUserId: project?.project_lead_user_id || null },
      req,
    });

    const updated = await db.get(
      `UPDATE erp_travel_requisitions
       SET status = 'pending_approval', approval_request_id = $1, submitted_at = NOW(), updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [approvalReq.id, tr.id],
    );
    res.json({ requisition: updated, approvalRequest: approvalReq, budgetWarning: budgetCheck.warning ? budgetCheck : null });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/requisitions/:id/complete-trip', requireModulePermission('m2_travel_requisitions', 'edit'), async (req, res, next) => {
  try {
    const tr = await db.get('SELECT * FROM erp_travel_requisitions WHERE id = $1', [req.params.id]);
    if (!tr) return res.status(404).json({ error: 'Travel requisition not found.' });
    if (!['approved', 'advance_processing', 'advance_paid', 'in_progress'].includes(tr.status)) {
      return res.status(409).json({ error: `Cannot complete trip from status "${tr.status}".` });
    }
    const deadlineSetting = await getSetting('btor_deadline_days', { working_days: 7 });
    const deadlineDays = Number(deadlineSetting?.working_days || 7);

    const btor = await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE erp_travel_requisitions
         SET status = 'awaiting_btor', actual_departure = COALESCE($1::date, departure_date), actual_return = COALESCE($2::date, return_date), updated_at = NOW()
         WHERE id = $3`,
        [req.body?.actual_departure || null, req.body?.actual_return || null, tr.id],
      );
      const existing = (await client.query('SELECT * FROM erp_btor_reports WHERE travel_requisition_id = $1', [tr.id])).rows[0];
      if (existing) return existing;

      const btorNumber = await nextDocumentNumber('BTOR', { client });
      const paidAdv = (await client.query(
        "SELECT COALESCE(SUM(original_amount), 0)::numeric AS adv FROM erp_staff_advances WHERE travel_requisition_id = $1 AND status <> 'pending_payment'",
        [tr.id],
      )).rows[0]?.adv || 0;

      return (await client.query(
        `INSERT INTO erp_btor_reports
           (btor_number, travel_requisition_id, traveler_user_id, department_id, project_id, grant_id, budget_line_id,
            actual_departure, actual_return, actual_itinerary, advance_paid, currency, due_date, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$9::date + ($13 || ' days')::interval,'draft')
         RETURNING *`,
        [
          btorNumber, tr.id, tr.traveler_user_id || tr.requester_user_id, tr.department_id, tr.project_id, tr.grant_id, tr.budget_line_id,
          req.body?.actual_departure || tr.departure_date, req.body?.actual_return || tr.return_date,
          JSON.stringify(tr.itinerary || []), Number(paidAdv || 0), tr.currency, String(deadlineDays),
        ],
      )).rows[0];
    });
    res.json({ ok: true, btor });
  } catch (e) { next(e); }
});

router.post('/requisitions/:id/cancel', requireModulePermission('m2_travel_requisitions', 'cancel'), async (req, res, next) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'Cancellation reason is required.' });
    const tr = await db.get('SELECT * FROM erp_travel_requisitions WHERE id = $1', [req.params.id]);
    if (!tr) return res.status(404).json({ error: 'Travel requisition not found.' });
    if (['settled', 'closed', 'cancelled'].includes(tr.status)) {
      return res.status(409).json({ error: `Cannot cancel travel requisition in status "${tr.status}".` });
    }
    await db.withTransaction(async (client) => {
      await client.query("UPDATE erp_travel_requisitions SET status = 'cancelled', cancellation_reason = $1, updated_at = NOW() WHERE id = $2", [reason, tr.id]);
      if (tr.approval_request_id) {
        await client.query("UPDATE erp_approval_requests SET status = 'cancelled', current_approver_user_id = NULL, decided_at = NOW() WHERE id = $1 AND status = 'pending'", [tr.approval_request_id]);
      }
      const commitRow = (await client.query("SELECT amount FROM erp_financial_postings WHERE source_type = 'travel_requisition' AND source_id = $1 AND entry_kind = 'commitment'", [tr.id])).rows[0];
      if (commitRow) {
        await postFinancialEntry(client, {
          sourceModule: 'm2_travel_requisitions',
          sourceType: 'travel_requisition',
          sourceId: tr.id,
          sourceNumber: tr.tr_number,
          projectId: tr.project_id,
          grantId: tr.grant_id,
          budgetLineId: tr.budget_line_id,
          entryKind: 'commitment_release',
          amount: commitRow.amount,
          currency: tr.currency,
          description: `Released commitment on cancellation: ${reason}`,
          actorId: req.erpUser.id,
        });
      }
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm2_travel_requisitions', recordType: 'travel_requisition', recordId: String(tr.id), recordNumber: tr.tr_number, action: 'cancel', reason });
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ==================== M3: BACK-TO-OFFICE REPORTS (BTOR) ==================== */
router.get('/btor', requireModulePermission('m3_btor', 'view'), async (req, res, next) => {
  try {
    const scope = getPermissionScope(req.permissions, 'm3_btor');
    const clauses = [];
    const params = [];
    if (scope === 'own') {
      params.push(req.erpUser.id);
      clauses.push(`b.traveler_user_id = $${params.length}`);
    } else if (scope === 'department' && req.erpUser.department_id) {
      params.push(req.erpUser.department_id, req.erpUser.id);
      clauses.push(`(b.department_id = $${params.length - 1} OR b.traveler_user_id = $${params.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const reports = await db.all(
      `SELECT b.*, tr.tr_number, tr.destination, tr.purpose, tr.departure_date AS planned_departure, tr.return_date AS planned_return,
              tr.estimated_total AS planned_budget, u.full_name AS traveler_name, p.project_code, p.name AS project_name
       FROM erp_btor_reports b
       JOIN erp_travel_requisitions tr ON tr.id = b.travel_requisition_id
       JOIN erp_users u ON u.id = b.traveler_user_id
       JOIN erp_projects p ON p.id = b.project_id
       ${where}
       ORDER BY b.created_at DESC LIMIT 200`,
      params,
    );
    const actions = await db.all(
      `SELECT a.*, u.full_name AS owner_name, b.btor_number
       FROM erp_btor_action_items a
       JOIN erp_btor_reports b ON b.id = a.btor_id
       LEFT JOIN erp_users u ON u.id = a.owner_user_id
       ORDER BY a.due_date ASC NULLS LAST, a.id DESC LIMIT 100`,
    );
    res.json({ reports, actionItems: actions });
  } catch (e) { next(e); }
});

router.put('/btor/:id', requireModulePermission('m3_btor', 'edit'), async (req, res, next) => {
  try {
    const btor = await db.get('SELECT * FROM erp_btor_reports WHERE id = $1', [req.params.id]);
    if (!btor) return res.status(404).json({ error: 'BTOR not found.' });
    if (!['draft', 'returned'].includes(btor.status)) {
      return res.status(409).json({ error: `Cannot edit BTOR in status "${btor.status}".` });
    }
    const b = req.body || {};
    const expenses = Array.isArray(b.actual_expenses) ? b.actual_expenses : (btor.actual_expenses || []);
    const recalcPerDiem = Number(b.recalculated_per_diem ?? btor.recalculated_per_diem ?? 0);
    const expensesSum = expenses.reduce((s, l) => s + Number(l.actual_amount || 0), 0);
    const totalActual = roundMoney(expensesSum > 0 ? expensesSum : recalcPerDiem);
    const advPaid = Number(btor.advance_paid || 0);
    let settlementType = 'balanced';
    let settlementAmt = 0;
    if (advPaid > totalActual) {
      settlementType = 'refund_due';
      settlementAmt = roundMoney(advPaid - totalActual);
    } else if (totalActual > advPaid) {
      settlementType = 'reimbursement_due';
      settlementAmt = roundMoney(totalActual - advPaid);
    } else if (totalActual === 0 && advPaid === 0) {
      settlementType = 'none';
    }

    const updated = await db.get(
      `UPDATE erp_btor_reports
       SET actual_departure = COALESCE($1::date, actual_departure),
           actual_return = COALESCE($2::date, actual_return),
           actual_itinerary = COALESCE($3::jsonb, actual_itinerary),
           deviation_notes = COALESCE($4, deviation_notes),
           objectives_met = COALESCE($5, objectives_met),
           activities_undertaken = COALESCE($6, activities_undertaken),
           sites_visited = COALESCE($7, sites_visited),
           people_met = COALESCE($8, people_met),
           findings = COALESCE($9, findings),
           challenges = COALESCE($10, challenges),
           decisions_made = COALESCE($11, decisions_made),
           recommendations = COALESCE($12, recommendations),
           lessons_learned = COALESCE($13, lessons_learned),
           actual_expenses = $14::jsonb,
           recalculated_per_diem = $15,
           total_actual_expense = $16,
           settlement_type = $17,
           settlement_amount = $18,
           updated_at = NOW()
       WHERE id = $19 RETURNING *`,
      [
        b.actual_departure || null, b.actual_return || null,
        b.actual_itinerary ? JSON.stringify(b.actual_itinerary) : null,
        b.deviation_notes ?? null, b.objectives_met ?? null, b.activities_undertaken ?? null,
        b.sites_visited ?? null, b.people_met ?? null, b.findings ?? null,
        b.challenges ?? null, b.decisions_made ?? null, b.recommendations ?? null,
        b.lessons_learned ?? null, JSON.stringify(expenses),
        recalcPerDiem, totalActual, settlementType, settlementAmt, btor.id,
      ],
    );
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/btor/:id/actions', requireModulePermission('m3_btor', 'edit'), async (req, res, next) => {
  try {
    const btor = await db.get('SELECT * FROM erp_btor_reports WHERE id = $1', [req.params.id]);
    if (!btor) return res.status(404).json({ error: 'BTOR not found.' });
    const b = req.body || {};
    if (!b.description) return res.status(400).json({ error: 'Action description is required.' });
    const row = await db.get(
      `INSERT INTO erp_btor_action_items (btor_id, project_id, description, owner_user_id, due_date, priority, status)
       VALUES ($1,$2,$3,$4,$5,$6,'open') RETURNING *`,
      [btor.id, btor.project_id, String(b.description).trim(), b.owner_user_id || btor.traveler_user_id, b.due_date || null, b.priority || 'medium'],
    );
    res.status(201).json(row);
  } catch (e) { next(e); }
});

router.post('/btor/:id/submit', requireModulePermission('m3_btor', 'submit'), async (req, res, next) => {
  try {
    const btor = await db.get('SELECT * FROM erp_btor_reports WHERE id = $1', [req.params.id]);
    if (!btor) return res.status(404).json({ error: 'BTOR not found.' });
    if (!['draft', 'returned'].includes(btor.status)) {
      return res.status(409).json({ error: `Cannot submit BTOR in status "${btor.status}".` });
    }
    if (!String(btor.objectives_met || '').trim() || !String(btor.activities_undertaken || '').trim()) {
      return res.status(400).json({ error: 'Complete trip objectives and activities undertaken before submitting BTOR.' });
    }
    const project = await db.get('SELECT project_lead_user_id FROM erp_projects WHERE id = $1', [btor.project_id]);
    const approvalReq = await submitForApproval({
      documentType: 'btor',
      documentId: btor.id,
      documentNumber: btor.btor_number,
      moduleCode: 'm3_btor',
      title: `BTOR Settlement (${btor.btor_number})`,
      requester: req.erpUser,
      departmentId: btor.department_id,
      projectId: btor.project_id,
      amount: btor.total_actual_expense,
      currency: btor.currency,
      explicitApprovers: { projectLeadUserId: project?.project_lead_user_id || null },
      req,
    });
    const updated = await db.get(
      `UPDATE erp_btor_reports SET status = 'supervisor_review', approval_request_id = $1, submitted_at = NOW(), updated_at = NOW() WHERE id = $2 RETURNING *`,
      [approvalReq.id, btor.id],
    );
    await db.run("UPDATE erp_travel_requisitions SET status = 'btor_submitted', updated_at = NOW() WHERE id = $1", [btor.travel_requisition_id]);
    res.json({ btor: updated, approvalRequest: approvalReq });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

module.exports = router;
