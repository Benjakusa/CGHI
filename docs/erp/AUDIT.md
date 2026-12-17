# CGP ERP — Phase 0: Existing Application Audit & Integration Architecture

**Document:** `docs/erp/AUDIT.md`
**Date:** 17 December 2026
**Repository Baseline:** `main` @ `4c2273316a094c7faa4d4891391cf4112a8576ef`
**Scope:** Read-only assessment of the existing CGHPI / CGHI codebase, database schema, authentication, administrative modules, design system, risks, and proposed ERP integration architecture.

> **Note on naming:** The repository and several internal identifiers retain the legacy `CGHI` name, while the institution's public identity is **CGHPI** (Center for Global Health & Pandemic Intelligence) in `frontend/src/config/site.js`. This audit uses **CGP** when referring to the ERP specification and **CGHPI/CGHI** when referring to existing code identifiers.

---

## 1. Executive Summary

The existing repository is a two-tier web platform consisting of:
- A **React 19 + Vite 8 SPA** (`frontend/`) serving the public institutional website (deployed statically on cPanel with Apache `.htaccess` and `puppeteer-core` crawler prerendering) and a **CMS Admin Dashboard** under `/admin/*` (also wrapped for Android via Capacitor 7).
- A **Node.js + Express 4 REST API** (`backend/`, deployed on Render) backed by **PostgreSQL (Neon)** via `pg` and **Cloudflare R2** object storage via `@aws-sdk/client-s3`.

The codebase was recently migrated (commits `a607a8c`–`4c22733`, Nov 2026) from SQLite + local disk uploads to Neon Postgres + Cloudflare R2, though `README.md`, `backend/.env.example`, and `docs/DEPLOYMENT.md` still reflect the older SQLite setup.

Currently, the application is strictly a **public website + single-role CMS**:
- There is **one flat `admins` table**, **no RBAC**, **no record-level scoping**, **no approval workflows**, **no audit trail**, **no email/notification service**, **no private document access control** (all R2 uploads return public URLs), and **no automated test suite**.
- The existing CMS capabilities are preserved as sections of one first-class CMS ERP module (Homepage Heroes, News & Insights, Partners, Careers / Jobs, Resources, Career, Job Adverts, Leadership and Team); section-level grants replace the earlier proposal to model each CMS screen as a separate module.
- The approved operational catalog contains 11 core ERP modules. Five additional modules remain registered as inactive extension points. Payroll was later authorized as an active finance module. The registry controls both navigation visibility and server-side authorization.

---

## 2. Technology Stack & Repository Inventory

### 2.1 Frontend (`frontend/`)

| Area | Current Implementation | Source Evidence |
|---|---|---|
| Framework & Runtime | React `^19.2.8`, React DOM `^19.2.8` | `frontend/package.json` |
| Routing | `react-router-dom` `^7.16.0` (`BrowserRouter`, lazy-loaded route chunks) | `frontend/src/App.jsx` |
| Build Tool | Vite `^8.2.2`, `@vitejs/plugin-react` `^6.1.0` | `frontend/package.json`, `vite.config.js` |
| Mobile Packaging | Capacitor `^7.4.4` (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`), `appId: "com.cghi.app"` | `frontend/capacitor.config.json` |
| Linting | `oxlint` `^1.79.0` (`react/rules-of-hooks: error`, `react/only-export-components: warn`) | `frontend/.oxlintrc.json` |
| Crawler SEO / Prerender | `puppeteer-core` `^25.16.0` driving system Chrome + `scripts/generate-sitemap.mjs` | `frontend/scripts/prerender-crawlers.mjs` |
| Packaging / Hosting | `scripts/package-cpanel.mjs` -> `cghpi.org-site.zip` with `public/.htaccess` for cPanel Apache | `docs/DEPLOYMENT.md` |
| Data Fetching | Direct `fetch()` calls + lightweight in-memory GET cache (`useApi.js` with 60s TTL + `primeApi`) | `frontend/src/hooks/useApi.js` |

### 2.2 Backend (`backend/`)

| Area | Current Implementation | Source Evidence |
|---|---|---|
| Runtime | Node.js (`engines: >=20 <23`, `.nvmrc: 22`; local environment `v24.22.1`), CommonJS | `backend/package.json`, `.nvmrc` |
| Web Framework | Express `^4.21.2` | `backend/server.js` |
| Database Driver | `pg` `^8.23.1` (`Pool`, max 10 connections, raw parameterized SQL `$1..$n`) | `backend/db.js` |
| Legacy DB Driver | `better-sqlite3` `^11.10.0` (still in `package.json`; used by local `data/cghi.db` snapshot) | `backend/package.json`, `migrate-to-neon.js` |
| Auth & Crypto | `jsonwebtoken` `^9.0.2` (HS256, 8h expiry), `bcryptjs` `^2.4.3`, Node `node:crypto` | `backend/routes/auth.js`, `middleware/auth.js` |
| File Uploads & Object Storage | `multer` `^1.4.5-lts.1` (`memoryStorage`) + `@aws-sdk/client-s3` `^3.1164.0` targeting Cloudflare R2 | `backend/server.js`, `routes/news.js` |
| PDF & Archive Generation | `pdfkit` `^0.20.2` (application receipts), `archiver` `^7.0.1` (bulk ZIP downloads) | `backend/routes/receipts.js`, `server.js` |
| CORS & Security | `cors` `^2.8.5` (explicit allowlist + LAN IP regex on `:5173/:3000/:4179/:8080`), in-memory IP rate limiters in `contact.js` and `news.js` | `backend/server.js`, `routes/contact.js`, `routes/news.js` |
| Email Infrastructure | **None** — no SMTP, Nodemailer, or transactional email provider installed | `backend/package.json` |
| Testing Framework | **None** — only ad-hoc Node smoke scripts (`test-b3.js`, `test-e2e.js`, `test-login.js`, `test-news.js`, `test-public.js`) | `backend/` |
| Hosting | Render (`backend/.render.yaml`, `node_version=22`) + Neon Postgres + Cloudflare R2 | `backend/.render.yaml`, `docs/DEPLOYMENT.md` |

---

## 3. Existing Database Schema & Table Inventory

### 3.1 Database Access Layer (`backend/db.js`)

- There is **no ORM** and **no versioned migration runner**.
- `backend/db.js` exports `{ pool, query, all, get, run, getMeta, setMeta, slugify, initDb }`.
- On server boot, `initDb()` runs `createSchema()` (`CREATE TABLE IF NOT EXISTS ...`) followed by idempotent `ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...` statements.
- `server.js` sets `require('node:dns').setDefaultResultOrder('ipv4first')` for Neon dev network compatibility.

### 3.2 Complete Inventory of Existing PostgreSQL Tables (Defined in `backend/db.js`)

| # | Table Name | Key Columns & Types | Relationships / Constraints | Purpose |
|---|---|---|---|---|
| 1 | `admins` | `id` (BIGINT PK), `email` (TEXT UNIQUE), `password_hash`, `name`, `created_at` | Standalone; no FKs | Admin authentication accounts |
| 2 | `heroes` | `id` (PK), `title`, `topic`, `description`, `btn1_text/link`, `btn2_text/link`, `image_url`, `sort_order`, `published` (SMALLINT), `created_at`, `updated_at` | Standalone | Homepage hero carousel slides |
| 3 | `news` | `id` (PK), `title`, `category`, `excerpt`, `content`, `image_url`, `author`, `published_at`, `published`, `type` (`'news'`/`'research'`), `slug`, `cover_image`, `cover_caption`, `created_at`, `updated_at` | Unique partial index `idx_news_slug` on `(slug)` | News and research insight articles |
| 4 | `article_blocks` | `id` (PK), `article_id` (BIGINT FK), `position`, `block_type` (`'text'`\|`'image'`), `text`, `image_url`, `caption`, `alt_text` | `article_id -> news(id) ON DELETE CASCADE`; index `(article_id, position)` | Structured body blocks for `news` |
| 5 | `news_comments` | `id` (PK), `article_id` (BIGINT FK), `name`, `comment`, `created_at` | `article_id -> news(id) ON DELETE CASCADE`; index `(article_id, created_at, id)` | Public comments on articles |
| 6 | `partners` | `id` (PK), `name`, `logo_url`, `website`, `sort_order`, `published`, `created_at`, `updated_at` | Standalone | Public partner showcase |
| 7 | `team_members` | `id` (PK), `name`, `role`, `biography`, `image_url`, `email`, `phone`, `social_links` (JSON text), `published`, `sort_order`, `created_at`, `updated_at` | Standalone | Public leadership/team profiles |
| 8 | `jobs` | `id` (PK), `title`, `department`, `location`, `employment_type`, `description`, `qualifications`, `preferred_experience`, `apply_email`, `apply_subject`, `closing_date`, `document_url`, `instructions`, `published`, `created_at`, `updated_at` | Standalone | Career adverts (single- or multi-role) |
| 9 | `job_roles` | `id` (PK), `job_id` (BIGINT FK), `title`, `location`, `description`, `qualifications` (JSON text), `preferred_experience` (JSON text), `sort_order`, `created_at`, `updated_at` | `job_id -> jobs(id) ON DELETE CASCADE`; index `(job_id, sort_order)` | Individual roles under a `jobs` advert |
| 10 | `job_applications` | `id` (PK), `job_id` (BIGINT FK), `role_id` (BIGINT FK), `job_title`, `role_title`, `name`, `email`, `phone`, `cover_letter`, `cover_letter_url`, `cv_url`, `certificates_urls` (JSON text), `status`, `created_at` | `job_id -> jobs(id) ON DELETE SET NULL`; `role_id -> job_roles(id) ON DELETE SET NULL` | Submitted candidate job applications |
| 11 | `resources` | `id` (PK), `title`, `description`, `document_url`, `date`, `published`, `created_at`, `updated_at` | Standalone | Public downloadable documents/resources |
| 12 | `contact_messages` | `id` (PK), `name`, `email`, `phone`, `organisation`, `topic`, `subject`, `message`, `consent`, `status`, `notes`, `ip_hash`, `user_agent`, `created_at`, `updated_at` | Indexes on `(created_at DESC)` and `(status, created_at DESC)` | Contact/partner enquiry submissions |
| 13 | `meta` | `key` (TEXT PK), `value` (TEXT) | Standalone | Key-value metadata store |

### 3.3 Observed Row Counts (Local SQLite Snapshot vs. Remote Postgres)

In compliance with **Section 10 (Data Protection rules 3–5)**, this audit **did not** inspect `backend/.env` or connect to the remote Neon production database. Instead, read-only inspection was performed on the local SQLite database snapshot (`backend/data/cghi.db`) preserved in the repository prior to the Neon migration:

| Table | `backend/data/cghi.db` Row Count | Notes |
|---|---:|---|
| `admins` | 1 | Seeded admin record |
| `article_blocks` | 13 | Structured blocks for articles |
| `contact_messages` | 0 | Enquiry inbox |
| `heroes` | 5 | Homepage hero slides |
| `job_applications` | 0 | Candidate submissions |
| `job_roles` | *(not in SQLite snapshot)* | Added in Postgres `initDb()` (`4e31e69`) |
| `jobs` | 2 | Career adverts |
| `meta` | 6 | Key-value entries |
| `news` | 13 | Published/draft news & research items |
| `news_comments` | 0 | Article comments |
| `partners` | 12 | Partner entries |
| `resources` | 2 | Resource documents |
| `team_members` | 0 | Leadership profiles |

**Pre-Phase 1 requirement:** A dedicated local PostgreSQL database (local Postgres 5432 is already listening on `127.0.0.1:5432`) must be initialized for ERP development/testing, backed up, and recorded in `docs/erp/DATA-INTEGRITY.md` before any schema additions run.

---

## 4. Authentication, Authorization & Existing Administrative Functions

### 4.1 Authentication Flow

- **Login endpoint:** `POST /api/auth/login` (`backend/routes/auth.js`) verifies `email` + `password` against `admins.password_hash` via `bcrypt.compareSync`, then signs a JWT `{ id, email, name }` with `process.env.JWT_SECRET` and `expiresIn: '8h'`.
- **Middleware:** `backend/middleware/auth.js` checks `Authorization: Bearer <token>`, verifies JWT signature/expiry, attaches `req.admin = decoded`, and calls `next()`.
- **Frontend state:** `frontend/src/context/AuthContext.jsx` persists `cghi_token` and `cghi_admin` in `localStorage`. `ProtectedRoute.jsx` only checks `Boolean(admin)` in state/localStorage and does not validate token expiry client-side on boot.
- **Permission model:** **Binary only.** Any valid JWT from `admins` has unrestricted access to every `/api/*/admin` endpoint, `/api/upload*`, `/api/job-applications*`, `/api/contact*`, and `/api/admin/stats`. There are no user roles, granular module actions, record scopes, account statuses (`suspended`, `deactivated`, `expiry`), or 2FA.

### 4.2 Existing Administrative Pages & API Endpoints

All 9 admin pages share `DashboardLayout` (`frontend/src/pages/admin/Dashboard.jsx`) and wrap content inside the public `Navbar` + `Footer`:

| Route | Component | Backend API Endpoints | Current Capabilities |
|---|---|---|---|
| `/admin/login` | `Login.jsx` | `POST /api/auth/login` | Email/password sign-in |
| `/admin` | `Dashboard.jsx` | `GET /api/admin/stats` | Total/published/draft counts for 5 entities |
| `/admin/heroes` | `Heroes.jsx` | `GET/POST/PUT/PATCH/DELETE /api/heroes/admin*`, `POST /api/upload` | CRUD + publish toggle + image upload |
| `/admin/news` | `NewsAdmin.jsx` | `GET/POST/PUT/PATCH/DELETE /api/news/admin*`, `POST /api/news/admin/upload` | Block-based article editor + multi-image upload |
| `/admin/partners` | `PartnersAdmin.jsx` | `GET/POST/PUT/PATCH/DELETE /api/partners/admin*`, `POST /api/upload` | Partner logo/link CRUD + publish toggle |
| `/admin/team` | `TeamAdmin.jsx` | `GET/POST/PUT/DELETE /api/team/admin*`, `POST /api/upload` | Leadership profile CRUD |
| `/admin/careers` | `CareersAdmin.jsx` | `GET/POST/PUT/PATCH/DELETE /api/jobs/admin*`, `POST /api/upload/file` | Single/multi-role job adverts + PDF attachment |
| `/admin/resources` | `ResourcesAdmin.jsx` | `GET/POST/PUT/PATCH/DELETE /api/resources/admin*`, `POST /api/upload/file` | Resource library CRUD + PDF upload |
| `/admin/job-applications` | `JobApplications.jsx` | `GET /api/job-applications`, `GET /api/job-applications/download`, `DELETE /api/job-applications/:id` | Role filter, PDF preview, bulk ZIP download, delete |
| `/admin/enquiries` | `ContactAdmin.jsx` | `GET /api/contact`, `GET /api/contact/stats`, `PUT/DELETE /api/contact/:id` | Status triage (`new`, `in_progress`, `closed`, `spam`) & notes |

Public unauthenticated routes (`GET /api/heroes`, `/api/news*`, `/api/partners`, `/api/team`, `/api/jobs*`, `/api/resources`, `POST /api/news/slug/:slug/comments`, `POST /api/job-applications`, `POST /api/receipts/generate`, `POST /api/contact`) must remain untouched and operational.

---

## 5. Design System, Layout & Reusable UI Patterns

### 5.1 Tokens & Accessibility (`frontend/src/styles/site.css` & `style.css`)

- **Palette:**
  - `--brand: #0175a2` (primary interactive fill & link color; **5.2:1** contrast against `#ffffff`, WCAG AA compliant)
  - `--sky: #01abed` (decorative accent, borders, and highlights on dark surfaces; not used for text on white)
  - `--ink: #000000`, `--ink-muted: rgba(0, 0, 0, 0.6)`, `--surface: rgba(0, 0, 0, 0.04)` / `#ffffff`, `--border: rgba(0, 0, 0, 0.12)`
- **Typography:** Self-hosted `Inter` (`--sans`), `Poppins`, and `IBM Plex Mono` (`--mono`); fixed `rem` type scale (`--fs-h1: 1.75rem` down to `--fs-caption: 0.75rem`).
- **Icons (Critical Build Constraint):** `frontend/src/icons.css` uses a **97-glyph pyftsubset** of Bootstrap Icons v1.11.3 (`public/fonts/bootstrap-icons-subset.woff2`, 8.7 KB). `npm run build` runs `scripts/check-icons.mjs`, which **fails the build** if any `bi-*` class in `src/` is missing from `icons.css`. New ERP icons must either reuse those 97 glyphs, re-subset the font, or use a clean inline SVG icon component (recommended for ERP module/workflow icons so builds never break on missing font glyphs).
- **Reusable Components:** `Skeleton`, `SkeletonCard`, `AsyncSection`, `EmptyState`, `SmartImage`, `SmartLink`, `ProtectedRoute`, `Seo`, `Layout`, `Navbar`, `Footer`.
- **Admin Layout (`DashboardLayout`):** 260px collapsible left sidebar + `1200px` max-width main container, mobile slide-over drawer below `768px`, and inline `<style>` tags in `Dashboard.jsx`.

---

## 6. Identified Risks, Bugs & Architectural Gaps

1. **Public-Only File Storage (`putToR2`):** Both `server.js` and `routes/news.js` upload directly to R2 and return public `R2_PUBLIC_BASE/...` URLs. Storing ERP documents (travel receipts, supplier compliance docs, invoices, payment vouchers, bank statements) publicly violates **Section 4.6**. ERP documents must use a private R2 prefix/bucket or local private storage served exclusively through authenticated, permission-checked download endpoints (or short-lived presigned URLs).
2. **Existing 401 Bug in Admin Pages:** `frontend/src/pages/admin/Dashboard.jsx` (line 410) and `Heroes.jsx` (line 24) reference `setAdmin(null)` and `setError(...)` inside `.then()` 401 handlers without declaring those state setters/context destructuring, throwing a `ReferenceError` when a JWT expires.
3. **Stateless JWT Without Immediate Revocation:** `middleware/auth.js` trusts any valid JWT for 8 hours without querying the database. To satisfy **Section 4.2** ("Revoke access immediately", suspended/deactivated users, temporary access expiry, password reset invalidation), auth middleware must verify the user record (`status`, `token_version`, `access_expires_at`) on each request (or via a short-TTL cache invalidated on user mutation).
4. **No Email / Notification Transport:** There is no email library or SMTP configuration in `backend/`. Implementing Section 4.5 requires adding an email transport abstraction (e.g., `nodemailer` with SMTP env config + graceful DB queue/outbox fallback when SMTP is unconfigured in local dev).
5. **No Transaction / Concurrency / Idempotency Infrastructure:** `jobs.js` and `news.js` manually manage `pool.connect()` + `BEGIN/COMMIT/ROLLBACK`. ERP financial posting, budget checks, and document numbering (`TR-YYYY-NNNN`, `PR-YYYY-NNNN`, `PO-YYYY-NNNN`, `INV-YYYY-NNNN`, `PAY-YYYY-NNNN`) require a standardized `withTransaction(fn)` helper, `SELECT ... FOR UPDATE` row locks, and `Idempotency-Key` support.
6. **Security Hardening Gaps:** No rate limiting on `/api/auth/login`, no HTTP security headers (`helmet`), and `db.js` configures `ssl: { rejectUnauthorized: false }` unconditionally (which breaks plain local non-SSL Postgres unless `DATABASE_SSL=false` or auto-detected for `localhost`).
7. **Stale Docs & Env Examples:** `README.md`, `backend/.env.example`, and `docs/DEPLOYMENT.md` still document SQLite (`DB_PATH`) instead of `DATABASE_URL` and `R2_*`.
8. **No Automated Test Suite:** Neither `backend/` nor `frontend/` has unit/integration/E2E test tooling (`vitest`/`node:test`/`supertest`/Playwright).
9. **Duplicated Backend Utilities:** `r2` client and `putToR2()` are duplicated between `backend/server.js` and `backend/routes/news.js`, and `slugify()` is duplicated between `db.js` and `routes/news.js`.

---

## 7. Proposed ERP Integration Architecture

### 7.1 Design Principles & Non-Destructive Preservation

1. **Dedicated Local PostgreSQL & Additive-Only Migrations:** Development and testing run against dedicated local PostgreSQL databases on `127.0.0.1:5432` (`cghi_erp_dev` and `cghi_erp_test`) without touching any remote application database. All 13 existing tables remain untouched in structure and data. New ERP tables use explicit domain naming (e.g., `erp_modules`, `erp_users`, `erp_roles`, `erp_approvals`, `erp_donors`, `erp_grants`, `erp_projects`, `erp_travel_requisitions`, `erp_btors`, `erp_purchase_requisitions`, `erp_suppliers`, `erp_invoices`, `erp_payments`, `erp_bank_accounts`, `erp_audit_logs`, etc.).
2. **Unified User & Auth Bridge (No Competing Auth System):**
   - Keep `POST /api/auth/login` and `admins` intact as the single authentication entrypoint so existing CMS credentials continue working immediately.
   - Add `erp_users` (linked `admin_id BIGINT UNIQUE REFERENCES admins(id)` + staff profile, department, manager, location, grade, status, access expiry, `token_version`, and encrypted TOTP 2FA secret + hashed recovery codes) so existing `admins` rows map automatically to `Super Administrator` accounts on first migration.
   - Enforce TOTP 2FA (Google Authenticator / Microsoft Authenticator) mandatorily for `Super Administrator` accounts and configurably per role template; never use email OTP as primary second factor.
   - Enforce `requireModulePermission(moduleCode, action, scopeResolver)` across **both** ERP modules and CMS endpoints, with CMS section keys as subresources under the single `cms` module grant.
3. **CMS Integrated as an ERP Module (No Separate CMS Admin Workspace):**
   - CMS is **not** a separate application or standalone `/admin/*` administration system. It is registered in `erp_modules` (group `CMS / Digital`) and lives inside the unified ERP workspace at `/erp/cms/*` (`/erp/cms`, `/erp/cms/heroes`, `/erp/cms/news`, `/erp/cms/partners`, `/erp/cms/team`, `/erp/cms/careers`, `/erp/cms/resources`, `/erp/cms/job-applications`, `/erp/cms/enquiries`).
   - Legacy `/admin/*` routes are preserved only via controlled backward-compatible redirects (`/admin/login` -> `/erp/login`, `/admin` -> `/erp/cms`, `/admin/:subpath` -> `/erp/cms/:subpath`) so existing bookmarks continue working without maintaining a second administration shell.
   - CMS section permissions are strictly separated from ERP operational/financial module permissions while managed through the same central user, role-template, audit-trail, and notification infrastructure.
4. **Unified ERP Workspace Shell:**
   - Replace the CMS-only `DashboardLayout` with a restrained, **Microsoft Fluent-inspired enterprise workspace** (`/erp/*`) built directly on CGHPI's WCAG AA tokens (`--brand: #0175a2`, `--ink`, `--surface`, `--border`, `Inter` + `IBM Plex Mono`), featuring:
     - **Left Navigation Rail:** Grouped into `ERP`, `CMS` (Digital), and `System`, filtered strictly by the authenticated user's granted module permissions.
     - **Top Bar:** Page title, breadcrumbs, global search (`Ctrl+K`), notification bell with unread count, user profile/role/2FA indicator, and sign-out.
     - **Mobile & Field Resilience:** Responsive drawer, card-stacked mobile tables, camera capture (`accept="image/*" capture="environment"`), IndexedDB/localStorage autosaved form drafts with dirty-state warnings, and client-generated `Idempotency-Key` headers for duplicate-submit protection on weak connectivity.
5. **Shared Backend Service Layer (`backend/services/`):**
   - `dbTransaction.js` (`withTransaction` + `FOR UPDATE` helpers + additive migration runner `backend/migrations/`).
   - `moduleRegistry.js` (registry metadata + permission/scope evaluation).
   - `approvalEngine.js` (configurable workflows, value bands, document type, department, project, sequential/conditional steps, delegation, escalation, mandatory rejection/return reasons, strict Separation of Duties checks, and hard block when approval rules are incomplete).
   - `auditService.js` (append-only `erp_audit_logs` inside the same DB transaction where appropriate; immutable via API; tracks CMS, ERP, and System changes).
   - `notificationService.js` (in-app notifications + Nodemailer SMTP transport backed by persistent `erp_email_outbox` with async retries, delivery tracking, and error logging).
   - `documentService.js` (`StorageAdapter` with private local filesystem in dev and private Cloudflare R2 in prod; auth + permission checks on every download; never public URLs; MIME & size validation, previews, and versioning).
   - `numberingService.js` (atomic per-series, per-fiscal-year `SELECT ... FOR UPDATE` sequence generator; never reuses cancelled numbers).
   - `settingsService.js` (`KES` default currency + `USD`/`EUR`/`GBP`, configurable VAT/WHT tax rules with inclusive/exclusive support and effective dates, provisional `July–June` FY configurable pending CGP confirmation, per diem/mileage/fuel, procurement bands, BTOR deadlines, and snapshot retention on approved records).
   - `budgetService.js` & `financialSubledger.js` (single source of truth for `Approved + Revisions - Actuals - Active Commitments`, preventing double counting across PR -> PO -> GRN -> Invoice -> Payment and Travel -> Advance -> BTOR -> Settlement).
6. **Logical Data Model Boundaries & Clinical Data Prohibition:**
   - No table or field across any module stores patient names, patient IDs, clinical symptoms, diagnostic results, or epidemiological case records. Operational location/activity references remain strictly administrative/programmatic.
   - Financial tracking implements an **operational financial subledger** (budget commitments, expense recognition, accounts payable, advances ledger, petty cash, cash payments, bank reconciliation) rather than claiming statutory general-ledger accounting unless explicitly requested.

### 7.2 Approved Module Registry and Authorization Contract

The central `erp_modules` registry is the source of truth for module identity, navigation grouping/order, activation, owned routes/APIs, and available actions. Navigation, page routing, API authorization, module access administration, and permission tests all consume this catalog; they must not maintain independent module lists.

**CMS is one integrated ERP module** with eight independently permissioned sections: Homepage Heroes, News & Insights, Partners, Careers / Jobs, Resources, Career, Job Adverts, and Leadership and Team. Career page/recruitment guidance and Careers / Jobs content must not duplicate individual vacancy records owned by Job Adverts. Existing public website content and APIs remain functional.

The 11 core modules are:

1. Grants, Projects and Budgets.
2. Travel Requisitions.
3. Back-to-Office Reports (BTOR).
4. Procurement.
5. Suppliers.
6. Invoices.
7. Payments.
8. Bank Reconciliation.
9. Reports and Executive Dashboards.
10. Audit Log Viewer.
11. System Settings.

HR Management, Inventory Management, Asset Register, Monitoring and Evaluation, and Surveillance Operations Support are registry entries marked inactive. Payroll was authorized separately after this baseline and is now an active, permission-controlled finance module.

For all modules, action grants include `view`, `create`, `edit`, `submit`, `approve`, `reject`, `cancel`, `export`, and `administer`, with record scopes `own`, `team`, `project`, `department`, and `all`. A user sees an active module or CMS section only with effective `view` permission. All direct page/URL requests, APIs, file access, and mutations repeat server-side checks for module, section, action, and record scope. Access changes take effect immediately for already-authenticated sessions. Inactive modules never appear in ordinary navigation.

Module permissions do not confer approval authority. The approval engine separately assigns approvers and enforces workflow, amount, scope, and separation-of-duties rules; Super Administrators must receive explicit assignments before approving financial transactions. TOTP authenticator applications are supported and required for Super Administrators.

The shared foundation comprises User Management; Module and Permissions Management; Authentication and Security; Approval Engine; Notifications; Document Management; Audit Service; Numbering Service; and Rates and Configuration Service. Each delivered module has its own screens/forms, additive data migrations, API/services, validation/business rules, applicable workflow and status transitions, notifications, audit events, applicable reports/exports, tests, and module permission configuration. No patient or case-data management, product sales, or unrelated commercial ERP functionality is in scope.

This catalog supersedes the earlier draft's separate `cms_*` top-level module entries and M1–M9-only placeholder wording. CMS sections are authorization subresources under `cms`; M1–M11 are the complete core module set.

## 10. Authorized Finance Additions (2026-12)

The later Payroll and Income & Expenses brief authorizes `future_payroll` as an active registered module at `/erp/payroll` and adds `m12_income_expenses` at `/erp/income-expenses`. Both appear in Financial Management only for users with active `view` permission. Payroll totals and actions are separately permissioned; Super Administrators are not automatically granted Payroll view or approval, and the seeded Super Administrator grant for Income & Expenses is view/export/administer without financial approval.

Migration `008_payroll_income_expenses.sql` is additive. It introduces payroll profiles, effective-dated statutory rules, monthly runs/items, and an income register, and permits `payroll_batch` in the existing payment type constraint. Bank/KRA/NSSF/SHIF identifiers are encrypted at rest; the API masks them and removes ciphertext from responses. Payroll uses the existing approval engine and rejects self-approval. Effective statutory rules and new Finance approval workflows remain unconfirmed until CGP Finance configures them.

Income & Expenses uses received grant tranches and approved received register entries for income, and paid payment/petty-cash/payroll records for cash expenses. Approved unpaid payments, unpaid invoice balances, and approved payroll are committed separately. KES conversion uses effective-dated exchange rates; rows without a recorded rate remain visible in source currency and are excluded from KES totals. Project and department scopes are applied in backend queries before totals and exports.

Code-level calculation and reconciliation tests cover payroll math and Income & Expenses totals. Real-account end-to-end workflow tests and browser checks across all listed viewport sizes remain pending; the configured integration test helper resets its test database, so it was not run during this implementation.

---

## 8. Phased Implementation Roadmap

Following **Section 11**, implementation will proceed sequentially with a mandatory review gate at the end of every phase:

| Phase | Scope | Branch Convention |
|---|---|---|
| **Phase 0** | Existing application audit & proposed architecture *(this document)* | `main` (read-only audit) |
| **Phase 1** | ERP Foundation: migration runner, `erp_users`/RBAC/scope, module registry, approval engine, audit log, notifications, private document service, numbering service, rates/settings, unified Fluent-inspired shell, Super Admin screens, automated permission & foundation tests | `phase-1-foundation` |
| **Phase 2** | **M1** Grants, Projects, Activities, Donors, Budgets, Revisions & Budget Checking Engine | `phase-2-m1-grants-budgets` |
| **Phase 3** | **M2** Travel Requisitions, Per Diem Engine, Itinerary, Vehicle/Accommodation, Advance Requests | `phase-3-m2-travel` |
| **Phase 4** | **M3** Back-to-Office Reports (BTOR), Actual Itinerary/Expenses, Advance Settlement, Compliance Controls | `phase-4-m3-btor` |
| **Phase 5** | **M4** Procurement (PR, Value-Band Sourcing, Quotations, Evaluation Committee, PO, Amendments, GRN/Service Completion, Emergency Route) | `phase-5-m4-procurement` |
| **Phase 6** | **M5** Supplier Management (Onboarding, Compliance Docs & Expiry Alerts, Dual-Control Banking, Performance, Contracts) | `phase-6-m5-suppliers` |
| **Phase 7** | **M6** Invoice Management (Capture, Duplicate Detection, 3-Way Matching, Configurable Tax, Accounts Payable & Ageing) | `phase-7-m6-invoices` |
| **Phase 8** | **M7** Payments, Staff Advances Ledger, Reimbursements, Petty Cash, Payment Vouchers & Remittance Advice | `phase-8-m7-payments` |
| **Phase 9** | **M8** Bank & M-Pesa Reconciliation (Account Register, CSV Import, Auto/Manual Matching, Sign-Off & Period Lock) | `phase-9-m8-reconciliation` |
| **Phase 10** | **M9** Reporting & Role-Based Executive Dashboards (Personal, Executive, Finance, PM, Procurement, Staff, Auditor + PDF/Excel/CSV exports) | `phase-10-m9-reporting` |
| **Phase 11** | **M10** Read-Only Audit Log Viewer & Controlled Audit Exports | `phase-11-m10-audit` |
| **Phase 12** | **M11** Centralized System Settings & Configuration UI | `phase-12-m11-settings` |
| **Phase 13** | Full System Integration QA (6 E2E Journeys, 10k-row performance, WCAG AA, mobile/low-connectivity, final docs) | `phase-13-integration-qa` |

---

## 9. Confirmed Architecture Decisions & Remaining CGP Policy Confirmations

Sections 1–6 of the confirmed architecture specification resolve the technical decisions for Phase 1:

- **Database:** Dedicated local PostgreSQL (`127.0.0.1:5432`) with separate dev (`cghi_erp_dev`) and test (`cghi_erp_test`) databases; existing database preserved untouched; additive migrations only.
- **Document Storage:** Private local filesystem (`backend/private_storage/`) in development and private Cloudflare R2 in production via a storage abstraction, with authenticated + permission-checked downloads and zero public URLs.
- **Email & Notifications:** Nodemailer with configurable SMTP env vars + persistent PostgreSQL `erp_email_outbox` (async retries, delivery tracking, error logging); in-app notifications work independently if email delivery fails.
- **2FA:** TOTP authenticator app enrollment (Google/Microsoft Authenticator, QR code, AES-256-GCM encrypted secret, hashed recovery codes); mandatory for Super Administrators and configurable per role; no email OTP as primary second factor.
- **ERP & CMS Unification:** CMS operates as a module inside the ERP under `/erp/cms/*` with centralized permissions, audit trail, and notifications; legacy `/admin/*` URLs redirect cleanly for backward compatibility rather than maintaining a separate `/admin` workspace.
- **Kenya-Specific Financial Configuration:** `KES` default currency (`USD`, `EUR`, `GBP` supported); configurable VAT/WHT tax categories, inclusive/exclusive math, and effective dates; provisional `July–June` financial year configurable; transactions blocked from bypassing approvals when rules are incomplete.

### Outstanding Financial & Organizational Confirmations Needed from CGP Management (Prior to Phase 2+)

1. **Financial Year Confirmation:** Confirm whether CGP operates on a **July–June** financial year (provisional configurable default) or **January–December** / donor-aligned calendar.
2. **Monetary Approval Thresholds & Bands:** Confirm exact KES/USD approval tiers by document type (Travel Requisition, Purchase Requisition, Purchase Order, Invoice, Payment Voucher), department, and project. *(Until configured and confirmed, incomplete approval rules block transaction submission/approval.)*
3. **Kenya Tax Defaults:** Confirm standard VAT rate (e.g., 16%), applicable Withholding Tax (WHT) categories/rates (consultancy, professional services, suppliers), and exempt/zero-rated rules for donor-funded procurements.
4. **Per Diem, Mileage & BTOR Deadlines:** Confirm staff grade tiers, Nairobi vs. field/international per diem rates, mileage/fuel reimbursement rates, and working-day BTOR submission deadlines.
5. **Organizational Chart:** Confirm initial Departments, Operational Locations, and designated Super Administrator accounts (at least two required by Section 4.2).
