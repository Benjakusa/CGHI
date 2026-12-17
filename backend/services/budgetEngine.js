const db = require('../db');
const { roundMoney, getSetting } = require('./settingsService');

/**
 * Computes live budget position for a single budget line using authoritative ledger postings.
 * Available = Approved Budget + Approved Revisions - Actual Expenditure - Active Commitments
 * where Active Commitments = MAX(0, SUM(commitment) - SUM(commitment_release)).
 */
async function checkBudgetLine(clientOrDb, budgetLineId, requestedAmount = 0) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const line = (await runner.query(
    `SELECT bl.*, p.project_code, p.name AS project_name, p.status AS project_status,
            p.start_date AS project_start, p.end_date AS project_end,
            g.grant_code, g.title AS grant_title, g.status AS grant_status
     FROM erp_budget_lines bl
     JOIN erp_projects p ON p.id = bl.project_id
     JOIN erp_grants g ON g.id = bl.grant_id
     WHERE bl.id = $1`,
    [budgetLineId],
  )).rows[0];

  if (!line) {
    const err = new Error('Budget line not found.');
    err.status = 404;
    throw err;
  }

  const totalsRes = await runner.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE entry_kind = 'commitment'), 0)::numeric AS total_commitments,
       COALESCE(SUM(amount) FILTER (WHERE entry_kind = 'commitment_release'), 0)::numeric AS released_commitments,
       COALESCE(SUM(amount) FILTER (WHERE entry_kind = 'actual'), 0)::numeric AS actual_expenditure
     FROM erp_financial_postings
     WHERE budget_line_id = $1`,
    [budgetLineId],
  );
  const t = totalsRes.rows[0] || {};
  const approvedBudget = roundMoney(line.approved_amount || 0);
  const actualExpenditure = roundMoney(t.actual_expenditure || 0);
  const netCommitments = Math.max(0, roundMoney(Number(t.total_commitments || 0) - Number(t.released_commitments || 0)));
  const availableBudget = roundMoney(approvedBudget - actualExpenditure - netCommitments);
  const reqAmt = roundMoney(requestedAmount || 0);
  const remainingAfterRequest = roundMoney(availableBudget - reqAmt);
  const utilizationPercent = approvedBudget > 0
    ? roundMoney(((actualExpenditure + netCommitments + reqAmt) / approvedBudget) * 100)
    : (reqAmt > 0 ? 100 : 0);

  const policy = await getSetting('budget_policy', { warning_threshold_percent: 85, block_overrun: true });
  const warnPct = Number(policy?.warning_threshold_percent ?? 85);
  const blockOverrun = policy?.block_overrun !== false;

  const isExceeded = remainingAfterRequest < 0;
  const isWarning = !isExceeded && utilizationPercent >= warnPct;

  return {
    budgetLine: line,
    approvedBudget,
    actualExpenditure,
    activeCommitments: netCommitments,
    availableBudget,
    requestedAmount: reqAmt,
    remainingAfterRequest,
    utilizationPercent,
    status: isExceeded ? (blockOverrun ? 'blocked' : 'overrun_warning') : (isWarning ? 'warning' : 'ok'),
    blocked: Boolean(isExceeded && blockOverrun),
    warning: isWarning || (isExceeded && !blockOverrun),
  };
}

/**
 * Records a financial commitment, release, or actual posting idempotently (no double counting).
 */
async function postFinancialEntry(client, {
  sourceModule,
  sourceType,
  sourceId,
  sourceNumber,
  projectId,
  grantId,
  budgetLineId,
  activityId = null,
  entryKind,
  amount,
  currency = 'KES',
  description = '',
  actorId = null,
}) {
  const numericAmount = roundMoney(amount || 0);
  if (numericAmount <= 0) return null;
  const res = await client.query(
    `INSERT INTO erp_financial_postings
       (source_module, source_type, source_id, source_number, project_id, grant_id, budget_line_id, activity_id, entry_kind, amount, currency, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (source_type, source_id, entry_kind) DO NOTHING
     RETURNING *`,
    [sourceModule, sourceType, sourceId, sourceNumber, projectId, grantId, budgetLineId, activityId, entryKind, numericAmount, currency, description, actorId],
  );
  return res.rows[0] || null;
}

module.exports = {
  checkBudgetLine,
  postFinancialEntry,
};
