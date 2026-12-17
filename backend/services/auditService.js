const db = require('../db');
const { canonicalModuleRequest } = require('../middleware/erpAuth');

function sanitizeAuditPayload(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return value;
  const REDACT_KEYS = new Set([
    'password', 'password_hash', 'totp_secret', 'totp_secret_enc',
    'totp_pending_secret_enc', 'code_hash', 'token', 'secret',
  ]);
  const clone = Array.isArray(value) ? [] : {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACT_KEYS.has(k.toLowerCase())) {
      clone[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      clone[k] = sanitizeAuditPayload(v);
    } else {
      clone[k] = v;
    }
  }
  return clone;
}

async function logAudit(clientOrDb, entry) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const {
    actor = null,
    req = null,
    moduleCode,
    moduleSection = null,
    recordType,
    recordId = '',
    recordNumber = '',
    action,
    previousValues = null,
    newValues = null,
    reason = '',
    relatedApprovalId = null,
    requestId = '',
  } = entry;

  const actorUserId = actor?.id || req?.erpUser?.id || null;
  const actorEmail = actor?.email || req?.erpUser?.email || '';
  const actorName = actor?.full_name || actor?.name || req?.erpUser?.full_name || '';
  const ipAddress = req?.ip || req?.headers?.['x-forwarded-for'] || '';
  const userAgent = req && typeof req.get === 'function' ? (req.get('user-agent') || '').slice(0, 300) : '';
  const resolvedModule = canonicalModuleRequest(moduleCode);

  const res = await runner.query(
    `INSERT INTO erp_audit_logs
       (actor_user_id, actor_email, actor_name, ip_address, user_agent, module_code, module_section,
        record_type, record_id, record_number, action, previous_values, new_values,
        reason, related_approval_id, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING id, created_at`,
    [
      actorUserId,
      String(actorEmail),
      String(actorName),
      String(ipAddress).slice(0, 100),
      String(userAgent),
      String(resolvedModule.moduleCode),
      String(resolvedModule.section || moduleSection || ''),
      String(recordType),
      String(recordId ?? ''),
      String(recordNumber ?? ''),
      String(action),
      previousValues ? JSON.stringify(sanitizeAuditPayload(previousValues)) : null,
      newValues ? JSON.stringify(sanitizeAuditPayload(newValues)) : null,
      String(reason || ''),
      relatedApprovalId,
      String(requestId || ''),
    ],
  );
  return res.rows[0];
}

async function queryAuditLogs(filters = {}) {
  const clauses = [];
  const params = [];
  if (filters.moduleCode) {
    params.push(filters.moduleCode);
    clauses.push(`module_code = $${params.length}`);
  }
  if (filters.action) {
    params.push(filters.action);
    clauses.push(`action = $${params.length}`);
  }
  if (filters.recordType) {
    params.push(filters.recordType);
    clauses.push(`record_type = $${params.length}`);
  }
  if (filters.recordNumber) {
    params.push(`%${filters.recordNumber}%`);
    clauses.push(`(record_number ILIKE $${params.length} OR record_id ILIKE $${params.length})`);
  }
  if (filters.actorUserId) {
    params.push(Number(filters.actorUserId));
    clauses.push(`actor_user_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    clauses.push(`(actor_email ILIKE $${params.length} OR actor_name ILIKE $${params.length} OR record_type ILIKE $${params.length} OR record_number ILIKE $${params.length} OR reason ILIKE $${params.length})`);
  }
  if (filters.fromDate) {
    params.push(filters.fromDate);
    clauses.push(`created_at >= $${params.length}::timestamptz`);
  }
  if (filters.toDate) {
    params.push(filters.toDate);
    clauses.push(`created_at <= $${params.length}::timestamptz`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 100, 1), 500);
  const offset = Math.max(parseInt(filters.offset, 10) || 0, 0);

  const countRow = await db.get(`SELECT COUNT(*)::int AS total FROM erp_audit_logs ${where}`, params);
  params.push(limit, offset);
  const rows = await db.all(
    `SELECT * FROM erp_audit_logs ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { total: countRow.total, rows };
}

module.exports = { logAudit, queryAuditLogs, sanitizeAuditPayload };
