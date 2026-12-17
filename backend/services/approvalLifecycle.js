const db = require('../db');
const { processApprovalDecision } = require('./approvalEngine');
const { checkBudgetLine, postFinancialEntry } = require('./budgetEngine');
const { nextDocumentNumber } = require('./numberingService');
const { logAudit } = require('./auditService');

/**
 * Applies the downstream operational & financial effects of an approval decision
 * across M1–M7 documents inside a single database transaction.
 */
async function processDecisionWithLifecycle({ requestId, actor, decision, comment = '', req = null }) {
  const updatedApproval = await processApprovalDecision({ requestId, actor, decision, comment, req });
  const docType = updatedApproval.document_type;
  const docId = Number(updatedApproval.document_id);

  // Mid-workflow step approval keeps document pending until final status leaves 'pending'.
  if (updatedApproval.status === 'pending') {
    return updatedApproval;
  }

  await db.withTransaction(async (client) => {
    if (docType === 'payroll_run') {
      await client.query(`UPDATE erp_payroll_runs SET status=$1,approved_by=CASE WHEN $1='approved' THEN $2 ELSE approved_by END,updated_at=NOW() WHERE id=$3`, [updatedApproval.status === 'approved' ? 'approved' : updatedApproval.status, actor.id, docId]);
    }

    if (docType === 'income_entry') {
      await client.query(`UPDATE erp_income_entries SET status=$1,approved_by=CASE WHEN $1='received' THEN $2 ELSE approved_by END,updated_at=NOW() WHERE id=$3`, [updatedApproval.status === 'approved' ? 'received' : updatedApproval.status === 'returned' ? 'draft' : updatedApproval.status, actor.id, docId]);
    }

    if (docType === 'travel_requisition') {
      const tr = (await client.query('SELECT * FROM erp_travel_requisitions WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!tr) return;
      if (updatedApproval.status === 'approved') {
        const check = await checkBudgetLine(client, tr.budget_line_id, tr.estimated_total);
        if (check.blocked) {
          const err = new Error(`Approval blocked: insufficient budget remaining (${tr.currency} ${check.availableBudget}).`);
          err.status = 422;
          throw err;
        }
        const nextStatus = tr.advance_requested && Number(tr.advance_amount) > 0 ? 'advance_processing' : 'approved';
        await client.query('UPDATE erp_travel_requisitions SET status = $1, approved_at = NOW(), updated_at = NOW() WHERE id = $2', [nextStatus, tr.id]);
        await postFinancialEntry(client, {
          sourceModule: 'm2_travel_requisitions',
          sourceType: 'travel_requisition',
          sourceId: tr.id,
          sourceNumber: tr.tr_number,
          projectId: tr.project_id,
          grantId: tr.grant_id,
          budgetLineId: tr.budget_line_id,
          activityId: tr.activity_id,
          entryKind: 'commitment',
          amount: tr.estimated_total,
          currency: tr.currency,
          description: `Travel authorization commitment: ${tr.purpose}`,
          actorId: actor.id,
        });
        // Automatically queue travel advance payment request if advance requested
        if (tr.advance_requested && Number(tr.advance_amount) > 0) {
          const existingPay = (await client.query("SELECT id FROM erp_payments WHERE source_type = 'travel_advance' AND source_id = $1", [tr.id])).rows[0];
          if (!existingPay) {
            const payNum = await nextDocumentNumber('PAY', { client });
            const traveler = (await client.query('SELECT full_name FROM erp_users WHERE id = $1', [tr.traveler_user_id || tr.requester_user_id])).rows[0];
            const payRow = (await client.query(
              `INSERT INTO erp_payments
                 (pay_number, payment_type, payee_type, staff_user_id, payee_name, source_type, source_id, source_number,
                  travel_requisition_id, project_id, grant_id, budget_line_id, department_id, amount, currency,
                  payment_method, requester_user_id, justification, status)
               VALUES ($1,'travel_advance','staff',$2,$3,'travel_advance',$4,$5,$4,$6,$7,$8,$9,$10,$11,$12,$13,$14,'approved')
               RETURNING *`,
              [
                payNum, tr.traveler_user_id || tr.requester_user_id, traveler?.full_name || tr.traveler_name || 'Staff Traveler',
                tr.id, tr.tr_number, tr.project_id, tr.grant_id, tr.budget_line_id, tr.department_id,
                tr.advance_amount, tr.currency, ['bank_transfer', 'cheque', 'mpesa', 'petty_cash'].includes(tr.advance_method) ? tr.advance_method : 'mpesa',
                tr.requester_user_id, `Approved travel advance for ${tr.tr_number}: ${tr.purpose}`,
              ],
            )).rows[0];
            const advNum = await nextDocumentNumber('ADV', { client });
            await client.query(
              `INSERT INTO erp_staff_advances
                 (advance_number, staff_user_id, travel_requisition_id, payment_id, project_id, grant_id, budget_line_id,
                  purpose, original_amount, currency, expected_retirement_date, status)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date + INTERVAL '7 days','pending_payment')`,
              [advNum, tr.traveler_user_id || tr.requester_user_id, tr.id, payRow.id, tr.project_id, tr.grant_id, tr.budget_line_id, tr.purpose, tr.advance_amount, tr.currency, tr.return_date],
            );
          }
        }
      } else {
        await client.query('UPDATE erp_travel_requisitions SET status = $1, updated_at = NOW() WHERE id = $2', [updatedApproval.status, tr.id]);
      }
    }

    if (docType === 'btor') {
      const btor = (await client.query('SELECT * FROM erp_btor_reports WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!btor) return;
      if (updatedApproval.status === 'approved') {
        await client.query('UPDATE erp_btor_reports SET status = $1, settled_at = NOW(), updated_at = NOW() WHERE id = $2', ['settled', btor.id]);
        await client.query('UPDATE erp_travel_requisitions SET status = $1, updated_at = NOW() WHERE id = $2', ['settled', btor.travel_requisition_id]);
        // Release original travel commitment & post actual expenditure (prevents double counting)
        const trCommit = (await client.query(
          "SELECT amount FROM erp_financial_postings WHERE source_type = 'travel_requisition' AND source_id = $1 AND entry_kind = 'commitment'",
          [btor.travel_requisition_id],
        )).rows[0];
        if (trCommit) {
          await postFinancialEntry(client, {
            sourceModule: 'm3_btor',
            sourceType: 'travel_requisition',
            sourceId: btor.travel_requisition_id,
            sourceNumber: btor.btor_number,
            projectId: btor.project_id,
            grantId: btor.grant_id,
            budgetLineId: btor.budget_line_id,
            entryKind: 'commitment_release',
            amount: trCommit.amount,
            currency: btor.currency,
            description: `Released commitment upon BTOR approval (${btor.btor_number})`,
            actorId: actor.id,
          });
        }
        await postFinancialEntry(client, {
          sourceModule: 'm3_btor',
          sourceType: 'btor',
          sourceId: btor.id,
          sourceNumber: btor.btor_number,
          projectId: btor.project_id,
          grantId: btor.grant_id,
          budgetLineId: btor.budget_line_id,
          entryKind: 'actual',
          amount: btor.total_actual_expense,
          currency: btor.currency,
          description: `BTOR actual travel expenditure (${btor.btor_number})`,
          actorId: actor.id,
        });
        // Retire related advance in M7 ledger
        await client.query(
          `UPDATE erp_staff_advances
           SET btor_id = $1,
               amount_retired = LEAST(original_amount, $2),
               refund_due = GREATEST(0, original_amount - $2),
               reimbursement_due = GREATEST(0, $2 - original_amount),
               retired_at = NOW(),
               status = CASE WHEN original_amount - $2 > 0 THEN 'partially_retired' ELSE 'retired' END,
               updated_at = NOW()
           WHERE travel_requisition_id = $3`,
          [btor.id, btor.total_actual_expense, btor.travel_requisition_id],
        );
        // Generate staff reimbursement voucher if actual expenses exceeded advance paid
        if (btor.settlement_type === 'reimbursement_due' && Number(btor.settlement_amount) > 0) {
          const payNum = await nextDocumentNumber('PAY', { client });
          const traveler = (await client.query('SELECT full_name FROM erp_users WHERE id = $1', [btor.traveler_user_id])).rows[0];
          await client.query(
            `INSERT INTO erp_payments
               (pay_number, payment_type, payee_type, staff_user_id, payee_name, source_type, source_id, source_number,
                travel_requisition_id, project_id, grant_id, budget_line_id, department_id, amount, currency,
                payment_method, requester_user_id, justification, status)
             VALUES ($1,'staff_reimbursement','staff',$2,$3,'btor',$4,$5,$6,$7,$8,$9,$10,$11,$12,'mpesa',$2,$13,'approved')`,
            [
              payNum, btor.traveler_user_id, traveler?.full_name || 'Staff Traveler',
              btor.id, btor.btor_number, btor.travel_requisition_id, btor.project_id, btor.grant_id, btor.budget_line_id, btor.department_id,
              btor.settlement_amount, btor.currency, `BTOR reimbursement settlement (${btor.btor_number})`,
            ],
          );
        }
      } else {
        await client.query('UPDATE erp_btor_reports SET status = $1, updated_at = NOW() WHERE id = $2', [updatedApproval.status, btor.id]);
      }
    }

    if (docType === 'purchase_requisition') {
      const pr = (await client.query('SELECT * FROM erp_purchase_requisitions WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!pr) return;
      if (updatedApproval.status === 'approved') {
        const check = await checkBudgetLine(client, pr.budget_line_id, pr.total_amount);
        if (check.blocked) {
          const err = new Error(`Approval blocked: insufficient budget (${pr.currency} ${check.availableBudget} available).`);
          err.status = 422;
          throw err;
        }
        await client.query('UPDATE erp_purchase_requisitions SET status = $1, approved_at = NOW(), updated_at = NOW() WHERE id = $2', ['approved', pr.id]);
        await postFinancialEntry(client, {
          sourceModule: 'm4_procurement',
          sourceType: 'purchase_requisition',
          sourceId: pr.id,
          sourceNumber: pr.pr_number,
          projectId: pr.project_id,
          grantId: pr.grant_id,
          budgetLineId: pr.budget_line_id,
          activityId: pr.activity_id,
          entryKind: 'commitment',
          amount: pr.total_amount,
          currency: pr.currency,
          description: `Procurement commitment: ${pr.justification}`,
          actorId: actor.id,
        });
      } else {
        await client.query('UPDATE erp_purchase_requisitions SET status = $1, updated_at = NOW() WHERE id = $2', [updatedApproval.status, pr.id]);
      }
    }

    if (docType === 'invoice') {
      const inv = (await client.query('SELECT * FROM erp_invoices WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!inv) return;
      if (updatedApproval.status === 'approved') {
        await client.query('UPDATE erp_invoices SET status = $1, updated_at = NOW() WHERE id = $2', ['approved', inv.id]);
        // Release PO / PR commitment if linked and post actual payable obligation (no double counting)
        if (inv.po_id) {
          const po = (await client.query('SELECT pr_id, total_amount FROM erp_purchase_orders WHERE id = $1', [inv.po_id])).rows[0];
          if (po?.pr_id) {
            await postFinancialEntry(client, {
              sourceModule: 'm6_invoices',
              sourceType: 'purchase_requisition',
              sourceId: po.pr_id,
              sourceNumber: inv.inv_number,
              projectId: inv.project_id,
              grantId: inv.grant_id,
              budgetLineId: inv.budget_line_id,
              entryKind: 'commitment_release',
              amount: Math.min(Number(inv.gross_amount), Number(po.total_amount)),
              currency: inv.currency,
              description: `Commitment released upon invoice approval (${inv.inv_number})`,
              actorId: actor.id,
            });
          }
          await client.query("UPDATE erp_purchase_orders SET status = 'invoiced', updated_at = NOW() WHERE id = $1 AND status IN ('delivered','partially_delivered','issued')", [inv.po_id]);
        }
        await postFinancialEntry(client, {
          sourceModule: 'm6_invoices',
          sourceType: 'invoice',
          sourceId: inv.id,
          sourceNumber: inv.inv_number,
          projectId: inv.project_id,
          grantId: inv.grant_id,
          budgetLineId: inv.budget_line_id,
          entryKind: 'actual',
          amount: inv.gross_amount,
          currency: inv.currency,
          description: `Approved supplier invoice obligation (${inv.inv_number})`,
          actorId: actor.id,
        });
      } else {
        await client.query('UPDATE erp_invoices SET status = $1, updated_at = NOW() WHERE id = $2', [updatedApproval.status, inv.id]);
      }
    }

    if (docType === 'payment_request') {
      const pay = (await client.query('SELECT * FROM erp_payments WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!pay) return;
      await client.query(
        'UPDATE erp_payments SET status = $1, updated_at = NOW() WHERE id = $2',
        [updatedApproval.status === 'approved' ? 'approved' : updatedApproval.status, pay.id],
      );
    }

    if (docType === 'budget_revision') {
      const rev = (await client.query('SELECT * FROM erp_budget_revisions WHERE id = $1 FOR UPDATE', [docId])).rows[0];
      if (!rev) return;
      if (updatedApproval.status === 'approved') {
        await client.query("UPDATE erp_budget_revisions SET status = 'approved', approved_by = $1 WHERE id = $2", [actor.id, rev.id]);
        await client.query('UPDATE erp_budget_lines SET approved_amount = $1, updated_at = NOW() WHERE id = $2', [rev.proposed_amount, rev.budget_line_id]);
      } else {
        await client.query('UPDATE erp_budget_revisions SET status = $1 WHERE id = $2', [updatedApproval.status === 'rejected' ? 'rejected' : 'draft', rev.id]);
      }
    }

    await logAudit(client, {
      actor,
      req,
      moduleCode: updatedApproval.module_code,
      recordType: docType,
      recordId: String(docId),
      recordNumber: updatedApproval.document_number,
      action: `lifecycle_${updatedApproval.status}`,
      reason: comment || '',
      relatedApprovalId: updatedApproval.id,
    });
  });

  return updatedApproval;
}

module.exports = { processDecisionWithLifecycle };
