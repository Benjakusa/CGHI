const express = require('express');
const multer = require('multer');
const db = require('../../db');
const { requireErpAuth, requireModulePermission, isRecordWithinScope, hasPermission } = require('../../middleware/erpAuth');
const { storePrivateDocument, replaceDocumentVersion, openDocumentStream } = require('../../services/documentService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

async function canAccessDocument(req, doc, action = 'view') {
  const docPerm = req.permissions?.erp_documents;
  const modPerm = req.permissions?.[doc.module_code];
  const scope = (modPerm && Array.isArray(modPerm.actions) && modPerm.actions.includes(action))
    ? (modPerm.record_scope || 'own')
    : ((docPerm && Array.isArray(docPerm.actions) && docPerm.actions.includes(action)) ? (docPerm.record_scope || 'own') : null);
  if (!scope) return false;
  const recordTeamMemberIds = scope === 'team'
    ? (await db.all('SELECT id FROM erp_users WHERE manager_user_id = $1 AND status = \'active\'', [req.erpUser.id])).map((row) => Number(row.id))
    : [];
  return isRecordWithinScope({
    scope,
    user: req.erpUser,
    recordOwnerId: doc.uploaded_by,
    recordDepartmentId: doc.department_id,
    recordTeamMemberIds,
  });
}

router.get('/', requireModulePermission('erp_documents', 'view'), async (req, res, next) => {
  try {
    const scope = req.permissionScope;
    const clauses = ["d.is_deleted = FALSE", "NOT (d.module_code = 'erp_notifications' AND d.record_type = 'chat_attachment')"];
    const params = [];

    if (scope === 'own') {
      params.push(req.erpUser.id);
      clauses.push(`d.uploaded_by = $${params.length}`);
    } else if (scope === 'team') {
      params.push(req.erpUser.id);
      clauses.push(`(d.uploaded_by = $${params.length} OR d.uploaded_by IN (SELECT id FROM erp_users WHERE manager_user_id = $${params.length} AND status = 'active'))`);
    } else if (scope === 'project') {
      // Documents do not yet carry a project foreign key; fail closed until the owning module resolves project scope.
      clauses.push('FALSE');
    } else if (scope === 'department' && req.erpUser.department_id) {
      params.push(req.erpUser.department_id, req.erpUser.id);
      clauses.push(`(d.department_id = $${params.length - 1} OR d.uploaded_by = $${params.length})`);
    } else if (scope === 'department') {
      clauses.push('FALSE');
    }
    if (req.query.module_code) {
      params.push(req.query.module_code);
      clauses.push(`d.module_code = $${params.length}`);
    }
    if (req.query.record_type && req.query.record_id) {
      params.push(req.query.record_type, String(req.query.record_id));
      clauses.push(`d.record_type = $${params.length - 1} AND d.record_id = $${params.length}`);
    }

    const rows = await db.all(
      `SELECT d.id, d.document_uuid, d.module_code, d.record_type, d.record_id, d.title, d.category,
              d.storage_driver, d.original_filename, d.mime_type, d.file_size, d.sha256_checksum,
              d.current_version, d.uploaded_by, d.department_id, d.created_at, d.updated_at,
              u.full_name AS uploaded_by_name
       FROM erp_documents d
       LEFT JOIN erp_users u ON u.id = d.uploaded_by
       WHERE ${clauses.join(' AND ')}
       ORDER BY d.created_at DESC LIMIT 200`,
      params,
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    const moduleCode = String(req.body?.module_code || 'erp_documents');
    const recordType = String(req.body?.record_type || 'general');
    const recordId = String(req.body?.record_id || '0');
    const title = String(req.body?.title || '');
    const category = String(req.body?.category || 'supporting_document');

    const allowed = hasPermission(req.permissions, 'erp_documents', 'create') ||
      hasPermission(req.permissions, moduleCode, 'create') ||
      hasPermission(req.permissions, moduleCode, 'edit');
    if (!allowed) {
      return res.status(403).json({ error: 'Forbidden: missing document upload permission.' });
    }

    const doc = await storePrivateDocument({
      file: req.file,
      moduleCode,
      recordType,
      recordId,
      title,
      category,
      actor: req.erpUser,
      req,
    });
    const { storage_key, ...safeDoc } = doc;
    res.status(201).json(safeDoc);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/:id/versions', upload.single('file'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_documents WHERE id = $1 AND is_deleted = FALSE', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Document not found.' });
    if (!await canAccessDocument(req, existing, 'edit')) {
      return res.status(403).json({ error: 'Forbidden: cannot update this document.' });
    }
    const updated = await replaceDocumentVersion({
      documentId: existing.id,
      file: req.file,
      changeNote: req.body?.change_note || 'Updated version',
      actor: req.erpUser,
      req,
    });
    const { storage_key, ...safeDoc } = updated;
    res.json(safeDoc);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.get('/:id/versions', async (req, res, next) => {
  try {
    const doc = await db.get('SELECT * FROM erp_documents WHERE id = $1 AND is_deleted = FALSE', [req.params.id]);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!await canAccessDocument(req, doc, 'view')) {
      return res.status(403).json({ error: 'Forbidden: document is outside your scope.' });
    }
    const versions = await db.all(
      `SELECT v.id, v.version_number, v.original_filename, v.mime_type, v.file_size,
              v.sha256_checksum, v.change_note, v.created_at, u.full_name AS uploaded_by_name
       FROM erp_document_versions v
       LEFT JOIN erp_users u ON u.id = v.uploaded_by
       WHERE v.document_id = $1 ORDER BY v.version_number DESC`,
      [doc.id],
    );
    res.json(versions);
  } catch (e) { next(e); }
});

async function streamDocument(req, res, next, disposition) {
  try {
    const doc = await db.get('SELECT * FROM erp_documents WHERE id = $1 AND is_deleted = FALSE', [req.params.id]);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (!await canAccessDocument(req, doc, 'view')) {
      return res.status(403).json({ error: 'Forbidden: unauthorized document download.' });
    }

    const stream = await openDocumentStream(doc);
    const safeName = String(doc.original_filename || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');

    await logAudit(db, {
      actor: req.erpUser, req, moduleCode: doc.module_code, recordType: 'erp_document',
      recordId: String(doc.id), recordNumber: doc.document_uuid,
      action: disposition === 'inline' ? 'preview' : 'download',
    });

    stream.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to read document.' });
      else res.end();
    });
    stream.pipe(res);
  } catch (e) { next(e); }
}

router.get('/:id/download', (req, res, next) => streamDocument(req, res, next, 'attachment'));
router.get('/:id/preview', (req, res, next) => streamDocument(req, res, next, 'inline'));

module.exports = router;
