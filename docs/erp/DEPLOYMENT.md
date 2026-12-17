# CGP ERP — Database, Backup, Migration & Deployment Guide

**Document:** `docs/erp/DEPLOYMENT.md`
**Phase:** Phase 1 Foundation

---

## 1. Local Development & Test Database Setup (PostgreSQL 14+ @ `127.0.0.1:5432`)

Never connect development or test scripts to the remote production database.

### Create Dedicated Databases
```bash
createdb -h 127.0.0.1 cghi_erp_dev
createdb -h 127.0.0.1 cghi_erp_test
```

### Local Backend Environment (`backend/.env.local`, gitignored)
```env
NODE_ENV=development
PORT=4000
DATABASE_URL=postgres://benjakusa@127.0.0.1:5432/cghi_erp_dev
DATABASE_SSL=false
JWT_SECRET=<64-char-hex-secret>
ERP_ENCRYPTION_KEY=<64-char-hex-key-for-aes-256-gcm>
FRONTEND_URL=http://localhost:5173
STORAGE_DRIVER=local_private
PRIVATE_STORAGE_DIR=./private_storage
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@cghpi.org
```

> `backend/db.js` and `backend/server.js` load `.env.local` if present (unless `DOTENV_CONFIG_PATH` is explicitly set, e.g., in automated tests) before falling back to `.env`, keeping production `.env` untouched.

---

## 2. Backup & Non-Destructive Migration Procedure

### Create Timestamped Local Backup (Outside Repository)
```bash
mkdir -p ~/cghi-erp-backups
pg_dump -h 127.0.0.1 -Fc cghi_erp_dev > ~/cghi-erp-backups/cghi_erp_dev_$(date +%Y%m%d_%H%M%S).dump
```

### Run Additive Migrations
```bash
cd backend
npm run migrate:up
```

### Rollback Phase 1 Migration (Drops only `erp_*` tables)
```bash
cd backend
npm run migrate:down:001
```

---

## 3. Private Document Storage Configuration

- **Development (`STORAGE_DRIVER=local_private`):** Files are stored under `backend/private_storage/` (gitignored). No static Express middleware serves this folder.
- **Production (`STORAGE_DRIVER=r2_private`):** Configure `R2_PRIVATE_BUCKET` (recommended separate private bucket with public access disabled) or `R2_PRIVATE_PREFIX=private-erp` with `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Downloads stream exclusively through `GET /api/erp/documents/:id/download` after server-side permission checks.

---

## 4. Email Outbox & SMTP Configuration

Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in environment variables. The background outbox worker polls `erp_email_outbox` automatically; failed deliveries retry with exponential backoff while in-app notifications (`erp_notifications`) continue working independently.

---

## 5. Production Deployment Gate

Do **not** deploy ERP changes to production without explicit authorization from CGP management, verified database backups, and completion of all phase sign-off gates.
