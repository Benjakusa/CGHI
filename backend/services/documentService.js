const path = require('node:path');
const crypto = require('node:crypto');
const db = require('../db');
const { getPrivateStorageAdapter, generatePrivateStorageKey } = require('./storageAdapter');
const { logAudit } = require('./auditService');

const DEFAULT_ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.csv', '.xlsx', '.docx', '.doc', '.txt']);
const DEFAULT_ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/csv',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
]);

async function getDocumentPolicy() {
  const row = await db.get("SELECT value_json FROM erp_system_settings WHERE setting_key = 'document_policy'");
  const cfg = row?.value_json || {};
  return {
    maxFileSizeBytes: Number(cfg.max_file_size_mb || 10) * 1024 * 1024,
    allowedExtensions: Array.isArray(cfg.allowed_extensions) ? new Set(cfg.allowed_extensions) : DEFAULT_ALLOWED_EXTS,
  };
}

function validateUploadFile(file, policy) {
  if (!file || !file.buffer) return 'No file uploaded.';
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!policy.allowedExtensions.has(ext)) {
    return `Unsupported file extension "${ext}".`;
  }
  if (file.mimetype && !DEFAULT_ALLOWED_MIMES.has(file.mimetype)) {
    return `Unsupported MIME type "${file.mimetype}".`;
  }
  if (file.size > policy.maxFileSizeBytes) {
    return `File exceeds maximum allowed size (${Math.round(policy.maxFileSizeBytes / (1024 * 1024))} MB).`;
  }
  return null;
}

async function storePrivateDocument({
  file,
  moduleCode,
  recordType,
  recordId,
  title = '',
  category = 'supporting_document',
  actor,
  req = null,
  client: transactionClient = null,
}) {
  const policy = await getDocumentPolicy();
  const validationError = validateUploadFile(file, policy);
  if (validationError) {
    const err = new Error(validationError);
    err.status = 400;
    throw err;
  }

  const adapter = getPrivateStorageAdapter();
  const key = generatePrivateStorageKey(moduleCode, file.originalname);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const stored = await adapter.putObject({
    key,
    buffer: file.buffer,
    mimetype: file.mimetype || 'application/octet-stream',
  });

  const docUuid = crypto.randomUUID();
  const persist = async (client) => {
    const docRes = await client.query(
      `INSERT INTO erp_documents
         (document_uuid, module_code, record_type, record_id, title, category, storage_driver,
          storage_key, original_filename, mime_type, file_size, sha256_checksum, current_version,
          uploaded_by, department_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,$13,$14)
       RETURNING *`,
      [
        docUuid,
        moduleCode,
        recordType,
        String(recordId),
        title || file.originalname,
        category,
        stored.driver,
        stored.key,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.size,
        checksum,
        actor?.id || null,
        actor?.department_id || null,
      ],
    );
    const doc = docRes.rows[0];
    await client.query(
      `INSERT INTO erp_document_versions
         (document_id, version_number, storage_driver, storage_key, original_filename,
          mime_type, file_size, sha256_checksum, uploaded_by, change_note)
       VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,'Initial upload')`,
      [
        doc.id,
        stored.driver,
        stored.key,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.size,
        checksum,
        actor?.id || null,
      ],
    );
    await logAudit(client, {
      actor,
      req,
      moduleCode,
      recordType: 'erp_document',
      recordId: String(doc.id),
      recordNumber: doc.document_uuid,
      action: 'upload',
      newValues: {
        original_filename: doc.original_filename,
        mime_type: doc.mime_type,
        file_size: doc.file_size,
        record_type: recordType,
        record_id: String(recordId),
      },
    });
    return doc;
  };
  return transactionClient ? persist(transactionClient) : db.withTransaction(persist);
}

async function replaceDocumentVersion({ documentId, file, changeNote = 'Updated version', actor, req = null }) {
  const existing = await db.get('SELECT * FROM erp_documents WHERE id = $1 AND is_deleted = FALSE', [documentId]);
  if (!existing) {
    const err = new Error('Document not found.');
    err.status = 404;
    throw err;
  }
  const policy = await getDocumentPolicy();
  const validationError = validateUploadFile(file, policy);
  if (validationError) {
    const err = new Error(validationError);
    err.status = 400;
    throw err;
  }

  const adapter = getPrivateStorageAdapter();
  const key = generatePrivateStorageKey(existing.module_code, file.originalname);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const stored = await adapter.putObject({
    key,
    buffer: file.buffer,
    mimetype: file.mimetype || 'application/octet-stream',
  });

  return db.withTransaction(async (client) => {
    const nextVersion = existing.current_version + 1;
    await client.query(
      `INSERT INTO erp_document_versions
         (document_id, version_number, storage_driver, storage_key, original_filename,
          mime_type, file_size, sha256_checksum, uploaded_by, change_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        existing.id,
        nextVersion,
        stored.driver,
        stored.key,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.size,
        checksum,
        actor?.id || null,
        changeNote,
      ],
    );
    const updatedRes = await client.query(
      `UPDATE erp_documents
       SET storage_driver=$1, storage_key=$2, original_filename=$3, mime_type=$4,
           file_size=$5, sha256_checksum=$6, current_version=$7, updated_at=NOW()
       WHERE id=$8 RETURNING *`,
      [
        stored.driver,
        stored.key,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        file.size,
        checksum,
        nextVersion,
        existing.id,
      ],
    );
    await logAudit(client, {
      actor,
      req,
      moduleCode: existing.module_code,
      recordType: 'erp_document',
      recordId: String(existing.id),
      recordNumber: existing.document_uuid,
      action: 'new_version',
      previousValues: { version: existing.current_version, original_filename: existing.original_filename },
      newValues: { version: nextVersion, original_filename: file.originalname, change_note: changeNote },
    });
    return updatedRes.rows[0];
  });
}

async function openDocumentStream(doc) {
  const adapter = getPrivateStorageAdapter(doc.storage_driver);
  return adapter.getObjectStream({ key: doc.storage_key });
}

module.exports = {
  storePrivateDocument,
  replaceDocumentVersion,
  openDocumentStream,
  getDocumentPolicy,
};
