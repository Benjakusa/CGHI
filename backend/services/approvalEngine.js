const db = require('../db');
const { logAudit } = require('./auditService');
const { notifyUser } = require('./notificationService');

/**
 * Finds the best matching active workflow for a document context.
 * Incomplete or unconfirmed workflows block transaction submission.
 */
async function findMatchingWorkflow(clientOrDb, { documentType, departmentId = null, projectId = null, amount = 0, currency = 'KES' }) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const res = await runner.query(
    `SELECT * FROM erp_approval_workflows
     WHERE document_type = $1
       AND is_active = TRUE
       AND (department_id IS NULL OR department_id = $2)
       AND (project_id IS NULL OR project_id = $3)
       AND (currency = $4 OR currency = 'KES')
     ORDER BY
       is_confirmed DESC,
       (CASE WHEN project_id IS NOT NULL THEN 4 ELSE 0 END +
        CASE WHEN department_id IS NOT NULL THEN 2 ELSE 0 END +
        CASE WHEN min_amount IS NOT NULL OR max_amount IS NOT NULL THEN 1 ELSE 0 END) DESC,
       id DESC`,
    [documentType, departmentId, projectId, currency],
  );

  const numericAmt = Number(amount || 0);
  const matching = res.rows.filter((wf) => {
    if (wf.min_amount !== null && numericAmt < Number(wf.min_amount)) return false;
    if (wf.max_amount !== null && numericAmt > Number(wf.max_amount)) return false;
    return true;
  });
  return matching[0] || null;
}

async function resolveStepApprover(client, step, { requesterUserId, departmentId = null, explicitApprovers = {} }) {
  let candidateUserId = null;

  if (step.approver_type === 'named_user') {
    candidateUserId = step.approver_user_id;
  } else if (step.approver_type === 'reporting_manager') {
    const reqUser = await client.query('SELECT manager_user_id FROM erp_users WHERE id = $1', [requesterUserId]);
    candidateUserId = reqUser.rows[0]?.manager_user_id || null;
  } else if (step.approver_type === 'department_head') {
    if (departmentId) {
      const dept = await client.query('SELECT head_user_id FROM erp_departments WHERE id = $1', [departmentId]);
      candidateUserId = dept.rows[0]?.head_user_id || null;
    }
  } else if (step.approver_type === 'project_lead') {
    candidateUserId = explicitApprovers.projectLeadUserId || step.approver_user_id || null;
  } else if (step.approver_type === 'role_template' || step.approver_type === 'finance') {
    const roleCode = step.approver_role_code || (step.approver_type === 'finance' ? 'finance_manager' : null);
    if (roleCode) {
      const roleUser = await client.query(
        `SELECT u.id FROM erp_users u
         JOIN erp_user_role_assignments ura ON ura.user_id = u.id
         JOIN erp_role_templates rt ON rt.id = ura.role_template_id
         WHERE rt.code = $1 AND u.status = 'active' AND u.id <> $2
         ORDER BY ura.assigned_at DESC, u.id ASC
         LIMIT 1`,
        [roleCode, requesterUserId],
      );
      candidateUserId = roleUser.rows[0]?.id || step.approver_user_id || null;
    }
  }

  if (!candidateUserId) return { approverUserId: null, delegatedFromUserId: null };

  if (step.allow_delegation) {
    const delRes = await client.query(
      `SELECT delegate_user_id FROM erp_approval_delegations
       WHERE delegator_user_id = $1
         AND is_active = TRUE
         AND starts_at <= NOW()
         AND ends_at >= NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [candidateUserId],
    );
    if (delRes.rows[0]?.delegate_user_id) {
      return {
        approverUserId: delRes.rows[0].delegate_user_id,
        delegatedFromUserId: candidateUserId,
      };
    }
  }

  return { approverUserId: candidateUserId, delegatedFromUserId: null };
}

function assertCanApproveRequest({ actor, request, step }) {
  if (Number(actor.id) === Number(request.requester_user_id)) {
    const err = new Error('Separation of duties violation: you cannot approve your own request.');
    err.status = 403;
    throw err;
  }
  // Section 4.2: Do not permit super administrators to approve business documents
  // without explicit workflow approver assignments.
  if (actor.is_super_admin) {
    const explicitlyAssigned =
      Number(request.current_approver_user_id) === Number(actor.id) &&
      (step?.approver_type === 'named_user' && Number(step.approver_user_id) === Number(actor.id));
    if (!explicitlyAssigned) {
      const err = new Error('Super administrators cannot approve business documents without an explicit named workflow assignment.');
      err.status = 403;
      throw err;
    }
  }
  if (Number(request.current_approver_user_id) !== Number(actor.id)) {
    const err = new Error('You are not the assigned approver for the current approval stage.');
    err.status = 403;
    throw err;
  }
}

async function submitForApproval({
  documentType,
  documentId,
  documentNumber,
  moduleCode,
  title,
  requester,
  departmentId = null,
  projectId = null,
  amount = 0,
  currency = 'KES',
  explicitApprovers = {},
  metadata = {},
  req = null,
}) {
  return db.withTransaction(async (client) => {
    const workflow = await findMatchingWorkflow(client, {
      documentType,
      departmentId: departmentId ?? requester.department_id ?? null,
      projectId,
      amount,
      currency,
    });

    if (!workflow) {
      const err = new Error(`Approval blocked: no active approval workflow is configured for ${documentType}.`);
      err.status = 422;
      throw err;
    }
    if (!workflow.is_confirmed) {
      const err = new Error(`Approval blocked: workflow "${workflow.name}" awaits confirmation of monetary thresholds and approvers by CGP management.`);
      err.status = 422;
      throw err;
    }

    const stepsRes = await client.query(
      'SELECT * FROM erp_approval_steps WHERE workflow_id = $1 ORDER BY step_order ASC',
      [workflow.id],
    );
    const steps = stepsRes.rows;
    if (!steps.length) {
      const err = new Error(`Approval blocked: workflow "${workflow.name}" has no approval steps configured.`);
      err.status = 422;
      throw err;
    }

    const firstStep = steps[0];
    const resolved = await resolveStepApprover(client, firstStep, {
      requesterUserId: requester.id,
      departmentId: departmentId ?? requester.department_id ?? null,
      explicitApprovers,
    });

    if (!resolved.approverUserId) {
      const err = new Error(`Approval blocked: could not resolve an approver for step "${firstStep.step_name}".`);
      err.status = 422;
      throw err;
    }
    if (Number(resolved.approverUserId) === Number(requester.id)) {
      const err = new Error('Separation of duties violation: first-stage approver cannot be the requester.');
      err.status = 403;
      throw err;
    }

    const escalationHours = Number(firstStep.escalation_hours || 48);
    const reqRes = await client.query(
      `INSERT INTO erp_approval_requests
         (document_type, document_id, document_number, module_code, title, requester_user_id,
          department_id, project_id, amount, currency, workflow_id, current_step_order,
          current_approver_user_id, status, escalation_due_at, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',
               NOW() + ($14 || ' hours')::interval, $15)
       RETURNING *`,
      [
        documentType,
        documentId,
        documentNumber,
        moduleCode,
        title,
        requester.id,
        departmentId ?? requester.department_id ?? null,
        projectId,
        amount,
        currency,
        workflow.id,
        firstStep.step_order,
        resolved.approverUserId,
        String(escalationHours),
        JSON.stringify({ ...metadata, explicitApprovers }),
      ],
    );
    const approvalReq = reqRes.rows[0];

    await client.query(
      `INSERT INTO erp_approval_actions (request_id, step_order, actor_user_id, delegated_from_user_id, action, comment)
       VALUES ($1,$2,$3,$4,'submit',$5)`,
      [approvalReq.id, firstStep.step_order, requester.id, resolved.delegatedFromUserId, 'Submitted for approval'],
    );

    await notifyUser(client, {
      userId: resolved.approverUserId,
      eventType: 'approval_assigned',
      moduleCode: 'erp_approvals',
      title: `Approval required: ${documentNumber}`,
      message: `${requester.full_name} submitted "${title}" (${currency} ${Number(amount).toLocaleString()}) for your approval.`,
      recordType: 'erp_approval_request',
      recordId: approvalReq.id,
      actionUrl: `/erp/approvals?request=${approvalReq.id}`,
      sendEmail: true,
      templateCode: 'approval_assigned',
      templateVars: {
        document_number: documentNumber,
        requester_name: requester.full_name,
        amount: `${currency} ${amount}`,
      },
    });

    await logAudit(client, {
      actor: requester,
      req,
      moduleCode,
      recordType: documentType,
      recordId: String(documentId),
      recordNumber: documentNumber,
      action: 'submit_approval',
      newValues: { approval_request_id: approvalReq.id, workflow_id: workflow.id, current_approver_user_id: resolved.approverUserId },
      relatedApprovalId: approvalReq.id,
    });

    return approvalReq;
  });
}

async function processApprovalDecision({ requestId, actor, decision, comment = '', req = null }) {
  if (!['approve', 'reject', 'return', 'cancel'].includes(decision)) {
    const err = new Error('Invalid approval decision');
    err.status = 400;
    throw err;
  }
  if ((decision === 'reject' || decision === 'return') && !String(comment || '').trim()) {
    const err = new Error(`A reason/comment is mandatory when ${decision === 'reject' ? 'rejecting' : 'returning'} a request.`);
    err.status = 400;
    throw err;
  }

  return db.withTransaction(async (client) => {
    const reqRes = await client.query('SELECT * FROM erp_approval_requests WHERE id = $1 FOR UPDATE', [requestId]);
    const approvalReq = reqRes.rows[0];
    if (!approvalReq) {
      const err = new Error('Approval request not found.');
      err.status = 404;
      throw err;
    }
    if (approvalReq.status !== 'pending') {
      const err = new Error(`Approval request is already ${approvalReq.status}.`);
      err.status = 409;
      throw err;
    }

    const stepsRes = await client.query(
      'SELECT * FROM erp_approval_steps WHERE workflow_id = $1 ORDER BY step_order ASC',
      [approvalReq.workflow_id],
    );
    const steps = stepsRes.rows;
    const currentStep = steps.find((s) => s.step_order === approvalReq.current_step_order);

    if (decision === 'cancel') {
      if (Number(actor.id) !== Number(approvalReq.requester_user_id) && !actor.is_super_admin) {
        const err = new Error('Only the requester or a super administrator may cancel a pending approval.');
        err.status = 403;
        throw err;
      }
      const updated = (await client.query(
        `UPDATE erp_approval_requests SET status = 'cancelled', current_approver_user_id = NULL, decided_at = NOW()
         WHERE id = $1 RETURNING *`,
        [approvalReq.id],
      )).rows[0];
      await client.query(
        `INSERT INTO erp_approval_actions (request_id, step_order, actor_user_id, action, comment)
         VALUES ($1,$2,$3,'cancel',$4)`,
        [approvalReq.id, approvalReq.current_step_order, actor.id, comment || 'Cancelled'],
      );
      await logAudit(client, {
        actor, req, moduleCode: approvalReq.module_code, recordType: approvalReq.document_type,
        recordId: String(approvalReq.document_id), recordNumber: approvalReq.document_number,
        action: 'approval_cancelled', reason: comment, relatedApprovalId: approvalReq.id,
      });
      return updated;
    }

    assertCanApproveRequest({ actor, request: approvalReq, step: currentStep });

    if (decision === 'reject' || decision === 'return') {
      const nextStatus = decision === 'reject' ? 'rejected' : 'returned';
      const updated = (await client.query(
        `UPDATE erp_approval_requests SET status = $1, current_approver_user_id = NULL, decided_at = NOW()
         WHERE id = $2 RETURNING *`,
        [nextStatus, approvalReq.id],
      )).rows[0];
      await client.query(
        `INSERT INTO erp_approval_actions (request_id, step_order, actor_user_id, action, comment)
         VALUES ($1,$2,$3,$4,$5)`,
        [approvalReq.id, approvalReq.current_step_order, actor.id, decision, comment.trim()],
      );
      await notifyUser(client, {
        userId: approvalReq.requester_user_id,
        eventType: decision === 'reject' ? 'approval_rejected' : 'approval_returned',
        moduleCode: 'erp_approvals',
        title: `${approvalReq.document_number} ${nextStatus}`,
        message: `${actor.full_name} marked "${approvalReq.title}" as ${nextStatus}: ${comment.trim()}`,
        recordType: 'erp_approval_request',
        recordId: approvalReq.id,
        actionUrl: `/erp/approvals?request=${approvalReq.id}`,
        sendEmail: true,
        templateCode: decision === 'reject' ? 'approval_rejected' : 'approval_returned',
        templateVars: { document_number: approvalReq.document_number, reason: comment.trim() },
      });
      await logAudit(client, {
        actor, req, moduleCode: approvalReq.module_code, recordType: approvalReq.document_type,
        recordId: String(approvalReq.document_id), recordNumber: approvalReq.document_number,
        action: `approval_${nextStatus}`, reason: comment.trim(), relatedApprovalId: approvalReq.id,
      });
      return updated;
    }

    // decision === 'approve'
    await client.query(
      `INSERT INTO erp_approval_actions (request_id, step_order, actor_user_id, action, comment)
       VALUES ($1,$2,$3,'approve',$4)`,
      [approvalReq.id, approvalReq.current_step_order, actor.id, comment || 'Approved'],
    );

    const nextStep = steps.find((s) => s.step_order > approvalReq.current_step_order);
    if (!nextStep) {
      const updated = (await client.query(
        `UPDATE erp_approval_requests SET status = 'approved', current_approver_user_id = NULL, decided_at = NOW()
         WHERE id = $1 RETURNING *`,
        [approvalReq.id],
      )).rows[0];
      await notifyUser(client, {
        userId: approvalReq.requester_user_id,
        eventType: 'approval_approved',
        moduleCode: 'erp_approvals',
        title: `${approvalReq.document_number} approved`,
        message: `Your request "${approvalReq.title}" has been fully approved.`,
        recordType: 'erp_approval_request',
        recordId: approvalReq.id,
        actionUrl: `/erp/approvals?request=${approvalReq.id}`,
        sendEmail: true,
        templateCode: 'approval_approved',
        templateVars: { document_number: approvalReq.document_number },
      });
      await logAudit(client, {
        actor, req, moduleCode: approvalReq.module_code, recordType: approvalReq.document_type,
        recordId: String(approvalReq.document_id), recordNumber: approvalReq.document_number,
        action: 'approval_approved', reason: comment, relatedApprovalId: approvalReq.id,
      });
      return updated;
    }

    const resolvedNext = await resolveStepApprover(client, nextStep, {
      requesterUserId: approvalReq.requester_user_id,
      departmentId: approvalReq.department_id,
      explicitApprovers: approvalReq.metadata?.explicitApprovers || {},
    });
    if (!resolvedNext.approverUserId) {
      const err = new Error(`Approval blocked: cannot resolve next approver for step "${nextStep.step_name}".`);
      err.status = 422;
      throw err;
    }

    const escalationHours = Number(nextStep.escalation_hours || 48);
    const updated = (await client.query(
      `UPDATE erp_approval_requests
       SET current_step_order = $1,
           current_approver_user_id = $2,
           escalation_due_at = NOW() + ($3 || ' hours')::interval
       WHERE id = $4 RETURNING *`,
      [nextStep.step_order, resolvedNext.approverUserId, String(escalationHours), approvalReq.id],
    )).rows[0];

    await notifyUser(client, {
      userId: resolvedNext.approverUserId,
      eventType: 'approval_assigned',
      moduleCode: 'erp_approvals',
      title: `Approval required: ${approvalReq.document_number}`,
      message: `"${approvalReq.title}" moved to stage "${nextStep.step_name}" for your approval.`,
      recordType: 'erp_approval_request',
      recordId: approvalReq.id,
      actionUrl: `/erp/approvals?request=${approvalReq.id}`,
      sendEmail: true,
      templateCode: 'approval_assigned',
      templateVars: { document_number: approvalReq.document_number },
    });
    await logAudit(client, {
      actor, req, moduleCode: approvalReq.module_code, recordType: approvalReq.document_type,
      recordId: String(approvalReq.document_id), recordNumber: approvalReq.document_number,
      action: 'approval_step_approved', reason: comment, relatedApprovalId: approvalReq.id,
    });
    return updated;
  });
}

module.exports = {
  findMatchingWorkflow,
  resolveStepApprover,
  submitForApproval,
  processApprovalDecision,
};
