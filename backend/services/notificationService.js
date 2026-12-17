const nodemailer = require('nodemailer');
const db = require('../db');

function renderTemplate(templateStr, vars = {}) {
  return String(templateStr || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

function createSmtpTransporter() {
  if (!process.env.SMTP_HOST) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const auth = process.env.SMTP_USER
    ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
    : undefined;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth,
  });
}

async function notifyUser(clientOrDb, {
  userId,
  eventType,
  moduleCode,
  title,
  message,
  recordType = '',
  recordId = '',
  actionUrl = '',
  sendEmail = false,
  templateCode = null,
  templateVars = {},
}) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const notifRes = await runner.query(
    `INSERT INTO erp_notifications
       (user_id, event_type, module_code, title, message, record_type, record_id, action_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [userId, eventType, moduleCode, title, message, recordType, String(recordId), actionUrl],
  );
  const notification = notifRes.rows[0];

  if (sendEmail) {
    const userRes = await runner.query('SELECT email, full_name FROM erp_users WHERE id = $1', [userId]);
    const user = userRes.rows[0];
    if (user && user.email) {
      let subject = title;
      let bodyText = message;
      let bodyHtml = `<p>${message}</p>`;
      if (templateCode) {
        const tplRes = await runner.query(
          'SELECT * FROM erp_email_templates WHERE code = $1 AND is_active = TRUE',
          [templateCode],
        );
        const tpl = tplRes.rows[0];
        if (tpl) {
          const mergedVars = { recipient_name: user.full_name, title, message, action_url: actionUrl, ...templateVars };
          subject = renderTemplate(tpl.subject_template, mergedVars);
          bodyHtml = renderTemplate(tpl.body_html_template, mergedVars);
          bodyText = renderTemplate(tpl.body_text_template, mergedVars);
        }
      }
      await runner.query(
        `INSERT INTO erp_email_outbox
           (notification_id, template_code, recipient_email, recipient_name, subject, body_html, body_text, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')`,
        [notification.id, templateCode, user.email, user.full_name || '', subject, bodyHtml, bodyText],
      );
    }
  }
  return notification;
}

async function enqueueEmail(clientOrDb, {
  notificationId = null,
  templateCode = null,
  recipientEmail,
  recipientName = '',
  subject,
  bodyHtml,
  bodyText,
}) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const res = await runner.query(
    `INSERT INTO erp_email_outbox
       (notification_id, template_code, recipient_email, recipient_name, subject, body_html, body_text, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
     RETURNING *`,
    [notificationId, templateCode, recipientEmail, recipientName, subject, bodyHtml, bodyText],
  );
  return res.rows[0];
}

async function processEmailOutboxBatch({ limit = 20, transporterOverride = null } = {}) {
  const transporter = transporterOverride || createSmtpTransporter();
  const from = process.env.SMTP_FROM || 'noreply@cghpi.org';

  const claimed = await db.withTransaction(async (client) => {
    const res = await client.query(
      `SELECT * FROM erp_email_outbox
       WHERE status IN ('pending', 'failed')
         AND next_retry_at <= NOW()
         AND attempts < max_attempts
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    if (!res.rows.length) return [];
    const ids = res.rows.map((r) => r.id);
    await client.query(
      `UPDATE erp_email_outbox
       SET status = 'processing', attempts = attempts + 1, updated_at = NOW()
       WHERE id = ANY($1::bigint[])`,
      [ids],
    );
    return res.rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
  });

  const results = [];
  for (const item of claimed) {
    if (!transporter) {
      await db.run(
        `UPDATE erp_email_outbox
         SET status = 'failed',
             last_error = 'SMTP_HOST not configured',
             next_retry_at = NOW() + INTERVAL '5 minutes',
             updated_at = NOW()
         WHERE id = $1`,
        [item.id],
      );
      results.push({ id: item.id, status: 'failed', reason: 'SMTP_HOST not configured' });
      continue;
    }

    try {
      const info = await transporter.sendMail({
        from,
        to: item.recipient_email,
        subject: item.subject,
        text: item.body_text,
        html: item.body_html,
      });
      await db.run(
        `UPDATE erp_email_outbox
         SET status = 'sent', sent_at = NOW(), provider_message_id = $1, last_error = '', updated_at = NOW()
         WHERE id = $2`,
        [info?.messageId || '', item.id],
      );
      results.push({ id: item.id, status: 'sent', messageId: info?.messageId || '' });
    } catch (err) {
      const isDead = item.attempts >= item.max_attempts;
      const delayMinutes = Math.min(60, 2 ** item.attempts);
      await db.run(
        `UPDATE erp_email_outbox
         SET status = $1,
             last_error = $2,
             next_retry_at = NOW() + ($3 || ' minutes')::interval,
             updated_at = NOW()
         WHERE id = $4`,
        [isDead ? 'dead' : 'failed', String(err.message || err).slice(0, 1000), String(delayMinutes), item.id],
      );
      results.push({ id: item.id, status: isDead ? 'dead' : 'failed', reason: err.message });
    }
  }
  return results;
}

let workerTimer = null;
function startEmailOutboxWorker(intervalMs = 30000) {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    processEmailOutboxBatch().catch((err) => {
      console.error('[erp-outbox] worker error:', err.message);
    });
  }, intervalMs);
  if (typeof workerTimer.unref === 'function') workerTimer.unref();
}

function stopEmailOutboxWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

module.exports = {
  renderTemplate,
  notifyUser,
  enqueueEmail,
  processEmailOutboxBatch,
  startEmailOutboxWorker,
  stopEmailOutboxWorker,
};
