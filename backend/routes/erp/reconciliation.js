const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, hasPermission } = require('../../middleware/erpAuth');
const { nextDocumentNumber } = require('../../services/numberingService');
const { roundMoney } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('m8_bank_reconciliation', 'view'), async (_req, res, next) => {
  try {
    const [accounts, batches, lines, unmatchedPayments] = await Promise.all([
      db.all('SELECT * FROM erp_financial_accounts WHERE is_active = TRUE ORDER BY account_type, account_name'),
      db.all(
        `SELECT b.*, fa.account_name, fa.account_type, fa.currency,
                (SELECT COUNT(*)::int FROM erp_bank_statement_lines l WHERE l.batch_id = b.id) AS total_lines,
                (SELECT COUNT(*)::int FROM erp_bank_statement_lines l WHERE l.batch_id = b.id AND l.match_status IN ('auto_matched','manual_matched')) AS matched_lines,
                (SELECT COUNT(*)::int FROM erp_bank_statement_lines l WHERE l.batch_id = b.id AND l.match_status IN ('unmatched','exception')) AS unmatched_lines
         FROM erp_bank_statement_batches b
         JOIN erp_financial_accounts fa ON fa.id = b.financial_account_id
         ORDER BY b.created_at DESC`,
      ),
      db.all(
        `SELECT l.*, b.batch_number, fa.account_name, pay.pay_number, pay.payee_name
         FROM erp_bank_statement_lines l
         JOIN erp_bank_statement_batches b ON b.id = l.batch_id
         JOIN erp_financial_accounts fa ON fa.id = l.financial_account_id
         LEFT JOIN erp_payments pay ON pay.id = l.matched_payment_id
         ORDER BY l.txn_date DESC, l.id DESC LIMIT 250`,
      ),
      db.all(
        `SELECT id, pay_number, payee_name, amount, currency, external_reference, paid_at, financial_account_id, status
         FROM erp_payments
         WHERE status = 'paid'
         ORDER BY paid_at DESC LIMIT 100`,
      ),
    ]);

    const totalLines = lines.length;
    const unreconciled = lines.filter((l) => ['unmatched', 'exception'].includes(l.match_status));
    const reconciledPct = totalLines > 0 ? Math.round(((totalLines - unreconciled.length) / totalLines) * 1000) / 10 : 100;

    res.json({
      kpis: {
        unreconciledCount: unreconciled.length,
        unreconciledValue: unreconciled.reduce((s, l) => s + Number(l.debit || 0) + Number(l.credit || 0), 0),
        reconciledPercent: reconciledPct,
        lockedPeriods: batches.filter((b) => b.status === 'locked').length,
      },
      accounts,
      batches,
      lines,
      unmatchedPayments,
    });
  } catch (e) { next(e); }
});

router.post('/batches', requireModulePermission('m8_bank_reconciliation', 'create'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const rows = Array.isArray(b.lines) ? b.lines : [];
    if (!b.financial_account_id || !b.period_label || !b.statement_start_date || !b.statement_end_date || !rows.length) {
      return res.status(400).json({ error: 'Financial account, period, dates, and at least one statement line are required.' });
    }
    const account = await db.get('SELECT * FROM erp_financial_accounts WHERE id = $1', [b.financial_account_id]);
    if (!account) return res.status(404).json({ error: 'Financial account not found.' });

    const result = await db.withTransaction(async (client) => {
      const batchNum = await nextDocumentNumber('RECON', { client });
      const batch = (await client.query(
        `INSERT INTO erp_bank_statement_batches
           (batch_number, financial_account_id, period_label, statement_start_date, statement_end_date, opening_balance, closing_balance, status, imported_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'imported',$8) RETURNING *`,
        [batchNum, account.id, String(b.period_label).trim(), b.statement_start_date, b.statement_end_date, roundMoney(b.opening_balance || 0), roundMoney(b.closing_balance || 0), req.erpUser.id],
      )).rows[0];

      let autoMatched = 0;
      for (const line of rows) {
        const debit = roundMoney(line.debit || 0);
        const credit = roundMoney(line.credit || 0);
        const ref = String(line.reference || '').trim();
        let matchStatus = 'unmatched';
        let matchedPayId = null;
        let confidence = '';

        // Auto-match against paid payments on this account when exact reference & amount match
        if (debit > 0 && ref) {
          const candidates = (await client.query(
            `SELECT id FROM erp_payments
             WHERE status = 'paid'
               AND financial_account_id = $1
               AND LOWER(external_reference) = LOWER($2)
               AND ABS(amount - $3) <= 1`,
            [account.id, ref, debit],
          )).rows;
          if (candidates.length === 1) {
            matchStatus = 'auto_matched';
            matchedPayId = candidates[0].id;
            confidence = 'exact_ref_amount';
            autoMatched += 1;
            await client.query("UPDATE erp_payments SET status = 'reconciled', updated_at = NOW() WHERE id = $1", [matchedPayId]);
          }
        }

        await client.query(
          `INSERT INTO erp_bank_statement_lines
             (batch_id, financial_account_id, txn_date, value_date, description, reference, debit, credit, balance, currency, match_status, matched_payment_id, match_confidence, matched_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            batch.id, account.id, line.txn_date || b.statement_end_date, line.value_date || null,
            line.description || '', ref, debit, credit, line.balance ?? null,
            account.currency, matchStatus, matchedPayId, confidence, matchedPayId ? new Date() : null,
          ],
        );
      }

      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm8_bank_reconciliation', recordType: 'recon_batch', recordId: String(batch.id), recordNumber: batch.batch_number, action: 'statement_imported', newValues: { lines: rows.length, autoMatched } });
      return { batch, importedLines: rows.length, autoMatched };
    });

    res.status(201).json(result);
  } catch (e) { next(e); }
});

router.post('/lines/:lineId/match', requireModulePermission('m8_bank_reconciliation', 'edit'), async (req, res, next) => {
  try {
    const line = await db.get(
      `SELECT l.*, b.status AS batch_status FROM erp_bank_statement_lines l JOIN erp_bank_statement_batches b ON b.id = l.batch_id WHERE l.id = $1`,
      [req.params.lineId],
    );
    if (!line) return res.status(404).json({ error: 'Statement line not found.' });
    if (line.batch_status === 'locked') {
      return res.status(423).json({ error: 'Reconciliation period is locked and cannot be edited without formal reopening.' });
    }
    const { payment_id, mark_exception, notes = '' } = req.body || {};

    const updated = await db.withTransaction(async (client) => {
      if (mark_exception) {
        const r = (await client.query(
          "UPDATE erp_bank_statement_lines SET match_status = 'exception', match_notes = $1, matched_by = $2, matched_at = NOW() WHERE id = $3 RETURNING *",
          [String(notes || 'Flagged for investigation'), req.erpUser.id, line.id],
        )).rows[0];
        await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm8_bank_reconciliation', recordType: 'recon_line', recordId: String(line.id), action: 'flagged_exception', reason: notes });
        return r;
      }
      if (!payment_id) throw Object.assign(new Error('Select a payment or mark as exception.'), { status: 400 });
      const pay = (await client.query('SELECT * FROM erp_payments WHERE id = $1', [payment_id])).rows[0];
      if (!pay) throw Object.assign(new Error('Payment not found.'), { status: 404 });

      const r = (await client.query(
        "UPDATE erp_bank_statement_lines SET match_status = 'manual_matched', matched_payment_id = $1, match_confidence = 'manual', match_notes = $2, matched_by = $3, matched_at = NOW() WHERE id = $4 RETURNING *",
        [pay.id, notes || `Matched manually to ${pay.pay_number}`, req.erpUser.id, line.id],
      )).rows[0];
      await client.query("UPDATE erp_payments SET status = 'reconciled', updated_at = NOW() WHERE id = $1", [pay.id]);
      await logAudit(client, { actor: req.erpUser, req, moduleCode: 'm8_bank_reconciliation', recordType: 'recon_line', recordId: String(line.id), recordNumber: pay.pay_number, action: 'manual_matched', reason: notes });
      return r;
    });
    res.json(updated);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/batches/:id/close', requireModulePermission('m8_bank_reconciliation', 'view'), async (req, res, next) => {
  try {
    if (!hasPermission(req.permissions, 'm8_bank_reconciliation', 'approve')) {
      return res.status(403).json({ error: 'Finance Manager sign-off requires m8_bank_reconciliation approve permission.' });
    }
    const batch = await db.get('SELECT * FROM erp_bank_statement_batches WHERE id = $1', [req.params.id]);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });
    const unresolved = (await db.get(
      "SELECT COUNT(*)::int AS c FROM erp_bank_statement_lines WHERE batch_id = $1 AND match_status = 'unmatched'",
      [batch.id],
    ))?.c || 0;
    if (unresolved > 0) {
      return res.status(422).json({ error: `Cannot lock period with ${unresolved} unmatched statement line(s). Match or flag exceptions first.` });
    }
    const row = await db.get(
      "UPDATE erp_bank_statement_batches SET status = 'locked', signed_off_by = $1, signed_off_at = NOW(), locked_by = $1, locked_at = NOW() WHERE id = $2 RETURNING *",
      [req.erpUser.id, batch.id],
    );
    await logAudit(db, { actor: req.erpUser, req, moduleCode: 'm8_bank_reconciliation', recordType: 'recon_batch', recordId: String(batch.id), recordNumber: batch.batch_number, action: 'period_locked' });
    res.json(row);
  } catch (e) { next(e); }
});

module.exports = router;
