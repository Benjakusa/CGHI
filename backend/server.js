const path = require('path');
require('./config/env');
// Prefer IPv4 so a host with no IPv6 route still connects (some dev networks
// resolve Neon to IPv6 first and time out).
require('node:dns').setDefaultResultOrder('ipv4first');
const express = require('express');
const archiver = require('archiver');
const cors = require('cors');
const multer = require('multer');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

if (!process.env.JWT_SECRET) {
  console.error('[CGHPI API] WARNING: JWT_SECRET is not set. Authenticated endpoints will refuse requests.');
}
if (!process.env.DATABASE_URL) {
  console.error('[CGHPI API] FATAL: DATABASE_URL is not set. Exiting.');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 4000;

/* ---------- R2 client ---------- */
const r2 = new S3Client({
  region: 'auto',
  endpoint: 'https://' + process.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});
async function putToR2(buffer, originalname, mimetype, prefix) {
  const ext = path.extname(originalname || '').toLowerCase() || '.bin';
  const key = `${prefix}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  await r2.send(new PutObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: mimetype || 'application/octet-stream',
  }));
  return `${process.env.R2_PUBLIC_BASE}/${key}`;
}
async function deleteFromR2(url) {
  if (!url || !process.env.R2_PUBLIC_BASE) return;
  const prefix = process.env.R2_PUBLIC_BASE.replace(/\/+$/, '') + '/';
  if (!url.startsWith(prefix)) return;
  const Key = url.slice(prefix.length);
  try {
    await r2.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key }));
  } catch (e) {
    console.error('[CGHPI API] R2 delete failed for', Key, '-', e.message);
  }
}

/* ---------- CORS ---------- */
const ALLOWED_ORIGINS = [
  'http://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost:3000', 'http://127.0.0.1:3000',
  'http://localhost:8080', 'http://127.0.0.1:8080',
  ...(process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
    : []),
];
const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    if (/^http:\/\/(\d{1,3}\.){3}\d{1,3}:(5173|3000|4179|8080)$/.test(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
};
app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

/* ---------- upload middleware ---------- */
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|webp|svg|pdf/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype) || file.mimetype === 'application/pdf';
    if (mimetype && extname) return cb(null, true);
    cb(new Error('Only images (jpg, png, gif, webp, svg) and PDFs are allowed'));
  },
});

const applicationsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|webp|pdf|doc|docx/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype) ||
      file.mimetype === 'application/msword' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.mimetype === 'application/pdf';
    if (mimetype && extname) return cb(null, true);
    cb(new Error('Only PDF, DOC, DOCX, and images are allowed'));
  },
});

const authMiddleware = require('./middleware/auth');
const { requireModulePermission, requireAnyModulePermission, requireCmsSectionPermission } = require('./middleware/erpAuth');
const { idempotencyMiddleware } = require('./middleware/idempotency');
const { logAudit } = require('./services/auditService');
const { runMigrations } = require('./services/migrationRunner');
const { seedErpFoundation } = require('./services/erpSeed');
const { startEmailOutboxWorker } = require('./services/notificationService');
const db = require('./db');

/* ---------- generic uploads ---------- */
const requireUploadSection = (action = 'create') => (req, res, next) => {
  const section = String(req.query.cms_section || req.body?.cms_section || '');
  return requireCmsSectionPermission(section, action)(req, res, next);
};

app.post('/api/upload', authMiddleware, imageUpload.single('image'), requireUploadSection('create'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const url = await putToR2(req.file.buffer, req.file.originalname, req.file.mimetype, 'uploads');
    await logAudit(db, { req, moduleCode: 'cms', moduleSection: req.query.cms_section || req.body.cms_section, recordType: 'public_upload', action: 'upload', newValues: { url, originalname: req.file.originalname } });
    res.json({ url });
  } catch (e) { next(e); }
});

app.post('/api/upload/file', authMiddleware, imageUpload.single('file'), requireUploadSection('create'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const url = await putToR2(req.file.buffer, req.file.originalname, req.file.mimetype, 'uploads');
    await logAudit(db, { req, moduleCode: 'cms', moduleSection: req.query.cms_section || req.body.cms_section, recordType: 'public_upload', action: 'upload', newValues: { url, originalname: req.file.originalname } });
    res.json({ url });
  } catch (e) { next(e); }
});

const cmsCareer = require('./routes/erp/cmsCareer');

/* ---------- routes ---------- */
app.use('/api/auth', require('./routes/auth'));
app.use('/api/heroes', require('./routes/heroes'));
app.use('/api/news', require('./routes/news'));
app.use('/api/partners', require('./routes/partners'));
app.use('/api/team', require('./routes/team'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/resources', require('./routes/resources'));
app.use('/api/receipts', require('./routes/receipts'));
app.use('/api/contact', require('./routes/contact'));
app.use('/api/cms', cmsCareer.publicRouter);

/* ---------- ERP foundation routes ---------- */
app.use('/api/erp/auth', require('./routes/erp/auth'));
app.use('/api/erp/dashboard', require('./routes/erp/dashboard'));
app.use('/api/erp/search', require('./routes/erp/search'));
app.use('/api/erp/reports', require('./routes/erp/reports'));
app.use('/api/erp/cms', idempotencyMiddleware(), cmsCareer.erpRouter);
app.use('/api/erp/grants', idempotencyMiddleware(), require('./routes/erp/grants'));
app.use('/api/erp/travel', idempotencyMiddleware(), require('./routes/erp/travel'));
app.use('/api/erp/procurement', idempotencyMiddleware(), require('./routes/erp/procurement'));
app.use('/api/erp/suppliers', idempotencyMiddleware(), require('./routes/erp/suppliers'));
app.use('/api/erp/invoices', idempotencyMiddleware(), require('./routes/erp/invoices'));
app.use('/api/erp/payments', idempotencyMiddleware(), require('./routes/erp/payments'));
app.use('/api/erp/payroll', idempotencyMiddleware(), require('./routes/erp/payroll'));
app.use('/api/erp/income-expenses', idempotencyMiddleware(), require('./routes/erp/incomeExpenses'));
app.use('/api/erp/reconciliation', idempotencyMiddleware(), require('./routes/erp/reconciliation'));
app.use('/api/erp', idempotencyMiddleware(), require('./routes/erp/modules'));
app.use('/api/erp', idempotencyMiddleware(), require('./routes/erp/users'));
app.use('/api/erp/approvals', idempotencyMiddleware(), require('./routes/erp/approvals'));
app.use('/api/erp/chat', idempotencyMiddleware(), require('./routes/erp/chat'));
app.use('/api/erp/documents', require('./routes/erp/documents'));
app.use('/api/erp/notifications', idempotencyMiddleware(), require('./routes/erp/notifications'));
app.use('/api/erp/audit', require('./routes/erp/audit'));
app.use('/api/erp/settings', idempotencyMiddleware(), require('./routes/erp/settings'));

/* ---------- admin dashboard stats ---------- */
app.get('/api/admin/stats', authMiddleware, requireModulePermission('cms_overview', 'view'), async (req, res, next) => {
  try {
    const stat = async (table) => {
      try {
        const t = await db.get(`SELECT COUNT(*)::int AS c FROM ${table}`);
        const p = await db.get(`SELECT COUNT(*)::int AS c FROM ${table} WHERE published=1`);
        return { total: t.c, published: p.c, unpublished: t.c - p.c };
      } catch { return { total: 0, published: 0, unpublished: 0 }; }
    };
    const teamRow = await db.get('SELECT COUNT(*)::int AS c FROM team_members');
    const appRow = await db.get('SELECT COUNT(*)::int AS c FROM job_applications');
    const careerMetaRaw = await db.getMeta('cms_career_page');
    let careerStatus = 'published';
    try { if (careerMetaRaw) careerStatus = JSON.parse(careerMetaRaw).status || 'published'; } catch {}
    res.json({
      heroes: await stat('heroes'),
      news: await stat('news'),
      partners: await stat('partners'),
      jobs: await stat('jobs'),
      resources: await stat('resources'),
      team: { total: teamRow?.c || 0, published: teamRow?.c || 0, unpublished: 0 },
      applications: { total: appRow?.c || 0, published: appRow?.c || 0, unpublished: 0 },
      career: { total: 1, published: careerStatus === 'published' ? 1 : 0, unpublished: careerStatus === 'draft' ? 1 : 0 },
    });
  } catch (e) { next(e); }
});

/* ---------- job applications ---------- */
app.post('/api/job-applications', applicationsUpload.fields([
  { name: 'coverLetter', maxCount: 1 },
  { name: 'cv', maxCount: 1 },
  { name: 'certificates', maxCount: 5 },
]), async (req, res, next) => {
  try {
    const { name, email, phone, jobTitle, jobId, roleId } = req.body;
    if (!name || !email || !phone || !jobTitle) {
      return res.status(400).json({ error: 'Name, email, phone, and job title are required.' });
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }

    const roleIdNum = Number(roleId);
    if (!Number.isInteger(roleIdNum) || roleIdNum <= 0) {
      return res.status(400).json({ error: 'Please select a role to apply for.' });
    }
    const jobIdNum = jobId ? Number(jobId) : null;
    if (!jobIdNum || !Number.isInteger(jobIdNum) || jobIdNum <= 0) {
      return res.status(400).json({ error: 'Missing advert id.' });
    }

    const role = await db.get(
      'SELECT id, title FROM job_roles WHERE id = $1 AND job_id = $2',
      [roleIdNum, jobIdNum],
    );
    if (!role) {
      return res.status(400).json({ error: 'That role does not belong to this advert.' });
    }

    let coverLetterUrl = null;
    let cvUrl = null;
    const certificateUrls = [];

    if (req.files) {
      if (req.files.coverLetter?.[0]) {
        const f = req.files.coverLetter[0];
        coverLetterUrl = await putToR2(f.buffer, f.originalname, f.mimetype, 'applications');
      }
      if (req.files.cv?.[0]) {
        const f = req.files.cv[0];
        cvUrl = await putToR2(f.buffer, f.originalname, f.mimetype, 'applications');
      }
      if (req.files.certificates?.length) {
        for (const f of req.files.certificates) {
          certificateUrls.push(await putToR2(f.buffer, f.originalname, f.mimetype, 'applications'));
        }
      }
    }

    const row = await db.get(
      `INSERT INTO job_applications (name, email, phone, job_title, job_id, role_id, role_title, cover_letter_url, cv_url, certificates_urls, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [name.trim(), email.trim().toLowerCase(), phone.trim(), jobTitle.trim(),
       jobIdNum, role.id, role.title,
       coverLetterUrl, cvUrl, JSON.stringify(certificateUrls), 'pending'],
    );

    res.json({
      id: row.id,
      message: 'Application submitted successfully',
      application: {
        id: row.id,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        jobTitle: jobTitle.trim(),
        roleId: role.id,
        roleTitle: role.title,
        coverLetterUrl, cvUrl,
        certificatesUrls: certificateUrls,
      },
    });
  } catch (e) { next(e); }
});

app.get('/api/job-applications', authMiddleware, requireAnyModulePermission([['cms_job_applications', 'view'], ['cms_enquiries', 'view']]), async (req, res, next) => {
  try {
    const applications = await db.all('SELECT * FROM job_applications ORDER BY created_at DESC');
    const result = applications.map((a) => ({
      ...a,
      certificates_urls: typeof a.certificates_urls === 'string' ? (JSON.parse(a.certificates_urls) || []) : (a.certificates_urls || []),
    }));
    res.json(result);
  } catch (e) { next(e); }
});

/**
 * Bulk download applications as a zip.
 * Query: type=cv|cover_letter|all (default cv), role=<optional role_title filter>
 * Files are stored as {Role}/{Applicant}-{Type}.{ext} so the archive is grouped by role.
 */
app.get('/api/job-applications/download', authMiddleware, requireAnyModulePermission([['cms_job_applications', 'export'], ['cms_enquiries', 'export']]), async (req, res, next) => {
  try {
    const type = String(req.query.type || 'cv');
    const role = req.query.role && req.query.role !== 'all' ? String(req.query.role) : null;
    const ids = req.query.ids
      ? String(req.query.ids).split(',').map((v) => Number(v)).filter((n) => Number.isFinite(n))
      : null;

    let rows;
    if (ids && ids.length > 0) {
      rows = await db.all(
        `SELECT * FROM job_applications WHERE id = ANY($1::bigint[]) ORDER BY role_title, name`,
        [ids]
      );
    } else if (role) {
      rows = await db.all(
        'SELECT * FROM job_applications WHERE role_title = $1 ORDER BY role_title, name',
        [role]
      );
    } else {
      rows = await db.all('SELECT * FROM job_applications ORDER BY role_title, name');
    }

    const pickUrls = (app) => {
      if (type === 'cover_letter') return app.cover_letter_url ? [{ url: app.cover_letter_url, label: 'Cover-Letter' }] : [];
      if (type === 'all') {
        const out = [];
        if (app.cover_letter_url) out.push({ url: app.cover_letter_url, label: 'Cover-Letter' });
        if (app.cv_url) out.push({ url: app.cv_url, label: 'CV' });
        return out;
      }
      return app.cv_url ? [{ url: app.cv_url, label: 'CV' }] : [];
    };

    const prefix = (process.env.R2_PUBLIC_BASE || '').replace(/\/+$/, '') + '/';
    const safe = (v) => String(v || 'unknown').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '');

    const archive = archiver('zip', { zlib: { level: 6 } });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="applications-${type}-${Date.now()}.zip"`);
    archive.on('error', (err) => next(err));
    archive.pipe(res);

    let added = 0;
    for (const app of rows) {
      for (const file of pickUrls(app)) {
        if (!file.url.startsWith(prefix)) continue;
        const key = file.url.slice(prefix.length);
        try {
          const object = await r2.send(new GetObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
          const chunks = [];
          for await (const chunk of object.Body) chunks.push(chunk);
          const buffer = Buffer.concat(chunks);
          const ext = key.slice(key.lastIndexOf('.'));
          const folder = safe(app.role_title || app.job_title || 'General');
          const filename = `${safe(app.name)}-${file.label}${ext}`;
          archive.append(buffer, { name: `${folder}/${filename}` });
          added += 1;
        } catch (e) {
          console.error('[CGHPI API] zip fetch failed for', key, '-', e.message);
        }
      }
    }

    if (added === 0) {
      archive.abort();
      if (!res.headersSent) res.status(404).json({ error: 'No matching files to download.' });
      return;
    }

    await archive.finalize();
  } catch (e) {
    next(e);
  }
});

app.delete('/api/job-applications/:id', authMiddleware, requireAnyModulePermission([['cms_job_applications', 'cancel'], ['cms_enquiries', 'cancel']]), async (req, res, next) => {
  try {
    const application = await db.get('SELECT * FROM job_applications WHERE id=$1', [req.params.id]);
    if (!application) return res.status(404).json({ error: 'Application not found.' });

    await deleteFromR2(application.cover_letter_url);
    await deleteFromR2(application.cv_url);
    const certs = typeof application.certificates_urls === 'string'
      ? (JSON.parse(application.certificates_urls) || [])
      : (application.certificates_urls || []);
    for (const url of certs) await deleteFromR2(url);

    const r = await db.run('DELETE FROM job_applications WHERE id=$1', [req.params.id]);
    if (r.changes === 0) return res.status(404).json({ error: 'Application not found.' });
    await logAudit(db, { req, moduleCode: 'cms_job_applications', recordType: 'job_application', recordId: String(req.params.id), action: 'delete', previousValues: { name: application.name, email: application.email, role_title: application.role_title } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- error handler ---------- */
app.use((err, req, res, next) => {
  console.error('[CGHPI API] Error:', err.message);
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File too large. Maximum 5MB (10MB for applications).' });
    return res.status(400).json({ error: err.message });
  }
  if (err && /Only images|Only PDF/.test(err.message)) {
    return res.status(400).json({ error: err.message });
  }
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

async function bootDatabase() {
  await db.initDb();
  const applied = await runMigrations();
  if (applied.length) {
    console.log('[CGHPI API] Applied migrations:', applied.join(', '));
  }
  await seedErpFoundation();
}

async function startServer() {
  try {
    await bootDatabase();
    console.log('[CGHPI API] Database schema, migrations, and ERP foundation verified.');
  } catch (e) {
    console.error('[CGHPI API] FATAL: could not initialize database:', e.message);
    process.exit(1);
  }
  startEmailOutboxWorker();
  return app.listen(PORT, () => {
    console.log(`[CGHPI API] Running on http://localhost:${PORT}`);
    console.log(`[CGHPI API] Storage driver: ${process.env.STORAGE_DRIVER || 'local_private'} | R2 bucket: ${process.env.R2_BUCKET || '(unset)'}`);
    console.log(`[CGHPI API] CORS allowed origins: ${ALLOWED_ORIGINS.join(', ')} + LAN IPs on :5173/:3000/:8080`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { app, bootDatabase, startServer };
