const express = require('express');
const multer = require('multer');
const db = require('../../db');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { idempotencyMiddleware } = require('../../middleware/idempotency');
const { storePrivateDocument, openDocumentStream } = require('../../services/documentService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
router.use(requireErpAuth(), idempotencyMiddleware());

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function requireConversationMember(conversationId, userId, client = null) {
  const query = client ? client.query.bind(client) : db.query;
  const result = await query(
    `SELECT c.id, c.name, c.created_by, m.member_role, m.last_read_at
     FROM erp_chat_conversations c
     JOIN erp_chat_members m ON m.conversation_id = c.id
     WHERE c.id = $1 AND m.user_id = $2`,
    [conversationId, userId],
  );
  if (!result.rows[0]) throw httpError(404, 'Chat not found.');
  return result.rows[0];
}

async function messageById(messageId) {
  return db.get(
    `SELECT m.id, m.conversation_id, m.sender_user_id, m.body, m.created_at,
            u.full_name AS sender_name,
            COALESCE(
              jsonb_agg(jsonb_build_object(
                'id', d.id, 'title', d.title, 'filename', d.original_filename,
                'mime_type', d.mime_type, 'file_size', d.file_size,
                'uploaded_by_name', du.full_name
              )) FILTER (WHERE d.id IS NOT NULL), '[]'::jsonb
            ) AS attachments
     FROM erp_chat_messages m
     JOIN erp_users u ON u.id = m.sender_user_id
     LEFT JOIN erp_chat_attachments a ON a.message_id = m.id
     LEFT JOIN erp_documents d ON d.id = a.document_id AND d.is_deleted = FALSE
     LEFT JOIN erp_users du ON du.id = d.uploaded_by
     WHERE m.id = $1
     GROUP BY m.id, u.full_name`,
    [messageId],
  );
}

router.get('/users', requireModulePermission('erp_notifications', 'view'), async (req, res, next) => {
  try {
    const users = await db.all(
      `SELECT u.id, u.full_name, u.email, d.name AS department_name
       FROM erp_users u
       LEFT JOIN erp_departments d ON d.id = u.department_id
       JOIN erp_user_permissions p ON p.user_id = u.id AND p.module_code = 'erp_notifications'
       JOIN erp_modules mod ON mod.code = p.module_code AND mod.is_active = TRUE
       WHERE u.status = 'active' AND u.id <> $1 AND p.actions @> '["view"]'::jsonb
       ORDER BY u.full_name`,
      [req.erpUser.id],
    );
    res.json(users);
  } catch (e) { next(e); }
});

router.get('/conversations', requireModulePermission('erp_notifications', 'view'), async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT c.id, c.name, c.created_by, c.created_at, c.updated_at,
              (SELECT COUNT(*)::int FROM erp_chat_members allm WHERE allm.conversation_id = c.id) AS member_count,
              COALESCE(unread.count, 0)::int AS unread_count,
              latest.body AS last_message,
              latest.sender_name AS last_sender_name,
              latest.created_at AS last_message_at
       FROM erp_chat_conversations c
       JOIN erp_chat_members mine ON mine.conversation_id = c.id AND mine.user_id = $1
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS count FROM erp_chat_messages m
         WHERE m.conversation_id = c.id AND m.sender_user_id <> $1 AND m.created_at > mine.last_read_at
       ) unread ON TRUE
       LEFT JOIN LATERAL (
         SELECT m.body, m.created_at, u.full_name AS sender_name
         FROM erp_chat_messages m JOIN erp_users u ON u.id = m.sender_user_id
         WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1
       ) latest ON TRUE
       ORDER BY COALESCE(latest.created_at, c.updated_at) DESC, c.id DESC`,
      [req.erpUser.id],
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/conversations', requireModulePermission('erp_notifications', 'edit'), async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const memberIds = [...new Set((Array.isArray(req.body?.member_ids) ? req.body.member_ids : [])
      .map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0 && id !== Number(req.erpUser.id)))];
    if (name.length < 1 || name.length > 120) return res.status(400).json({ error: 'Chat name must be between 1 and 120 characters.' });
    if (memberIds.length < 1 || memberIds.length > 100) return res.status(400).json({ error: 'Choose between 1 and 100 active team members.' });

    const result = await db.withTransaction(async (client) => {
      const eligible = (await client.query(
        `SELECT u.id FROM erp_users u
         JOIN erp_user_permissions p ON p.user_id = u.id AND p.module_code = 'erp_notifications'
         JOIN erp_modules mod ON mod.code = p.module_code AND mod.is_active = TRUE
         WHERE u.id = ANY($1::bigint[]) AND u.status = 'active' AND p.actions @> '["view"]'::jsonb`,
        [memberIds],
      )).rows;
      if (eligible.length !== memberIds.length) throw httpError(400, 'Every selected member must have active Notifications access.');

      const conversation = (await client.query(
        `INSERT INTO erp_chat_conversations (name, created_by) VALUES ($1,$2) RETURNING *`,
        [name, req.erpUser.id],
      )).rows[0];
      await client.query(
        `INSERT INTO erp_chat_members (conversation_id, user_id, member_role, added_by)
         VALUES ($1,$2,'admin',$2)`, [conversation.id, req.erpUser.id],
      );
      for (const memberId of memberIds) {
        await client.query(
          `INSERT INTO erp_chat_members (conversation_id, user_id, member_role, added_by)
           VALUES ($1,$2,'member',$3)`, [conversation.id, memberId, req.erpUser.id],
        );
      }
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'erp_notifications', recordType: 'erp_chat_conversation',
        recordId: String(conversation.id), action: 'create',
        newValues: { name, member_count: memberIds.length + 1 },
      });
      return conversation;
    });
    res.status(201).json(result);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.get('/conversations/:id/messages', requireModulePermission('erp_notifications', 'view'), async (req, res, next) => {
  try {
    const member = await requireConversationMember(req.params.id, req.erpUser.id);
    const rows = await db.all(
      `SELECT * FROM (
         SELECT m.id, m.conversation_id, m.sender_user_id, m.body, m.created_at,
                u.full_name AS sender_name,
                COALESCE(
                  jsonb_agg(jsonb_build_object(
                    'id', d.id, 'title', d.title, 'filename', d.original_filename,
                    'mime_type', d.mime_type, 'file_size', d.file_size,
                    'uploaded_by_name', du.full_name
                  )) FILTER (WHERE d.id IS NOT NULL), '[]'::jsonb
                ) AS attachments
         FROM erp_chat_messages m
         JOIN erp_users u ON u.id = m.sender_user_id
         LEFT JOIN erp_chat_attachments a ON a.message_id = m.id
         LEFT JOIN erp_documents d ON d.id = a.document_id AND d.is_deleted = FALSE
         LEFT JOIN erp_users du ON du.id = d.uploaded_by
         WHERE m.conversation_id = $1
         GROUP BY m.id, u.full_name
         ORDER BY m.id DESC LIMIT 150
       ) recent ORDER BY id ASC`,
      [member.id],
    );
    await db.run('UPDATE erp_chat_members SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2', [member.id, req.erpUser.id]);
    res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/conversations/:id/messages', requireModulePermission('erp_notifications', 'edit'), upload.single('file'), async (req, res, next) => {
  try {
    const body = String(req.body?.body || '').trim();
    if (body.length > 5000) return res.status(400).json({ error: 'Messages must be 5,000 characters or fewer.' });
    if (!body && !req.file) return res.status(400).json({ error: 'Write a message or attach a document.' });

    const messageId = await db.withTransaction(async (client) => {
      const member = await requireConversationMember(req.params.id, req.erpUser.id, client);
      let doc = null;
      if (req.file) {
        doc = await storePrivateDocument({
          file: req.file,
          moduleCode: 'erp_notifications',
          recordType: 'chat_attachment',
          recordId: member.id,
          title: req.file.originalname,
          category: 'chat_attachment',
          actor: req.erpUser,
          req,
          client,
        });
      }
      const message = (await client.query(
        `INSERT INTO erp_chat_messages (conversation_id, sender_user_id, body)
         VALUES ($1,$2,$3) RETURNING id`, [member.id, req.erpUser.id, body],
      )).rows[0];
      if (doc) {
        await client.query('INSERT INTO erp_chat_attachments (message_id, document_id) VALUES ($1,$2)', [message.id, doc.id]);
      }
      await client.query('UPDATE erp_chat_conversations SET updated_at = NOW() WHERE id = $1', [member.id]);
      await client.query('UPDATE erp_chat_members SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2', [member.id, req.erpUser.id]);
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'erp_notifications', recordType: 'erp_chat_message',
        recordId: String(message.id), action: 'send',
        newValues: { conversation_id: String(member.id), has_attachment: Boolean(doc) },
      });
      return message.id;
    });
    res.status(201).json(await messageById(messageId));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.get('/attachments/:documentId/download', requireModulePermission('erp_notifications', 'view'), async (req, res, next) => {
  try {
    const doc = await db.get(
      `SELECT d.* FROM erp_documents d
       JOIN erp_chat_attachments a ON a.document_id = d.id
       JOIN erp_chat_messages m ON m.id = a.message_id
       JOIN erp_chat_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $2
       WHERE d.id = $1 AND d.is_deleted = FALSE`,
      [req.params.documentId, req.erpUser.id],
    );
    if (!doc) return res.status(404).json({ error: 'Shared document not found.' });

    const stream = await openDocumentStream(doc);
    const safeName = String(doc.original_filename || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    await logAudit(db, {
      actor: req.erpUser, req, moduleCode: 'erp_notifications', recordType: 'erp_chat_attachment',
      recordId: String(doc.id), recordNumber: doc.document_uuid, action: 'download',
    });
    stream.on('error', () => { if (!res.headersSent) res.status(500).json({ error: 'Failed to read shared document.' }); else res.end(); });
    stream.pipe(res);
  } catch (e) { next(e); }
});

module.exports = router;
