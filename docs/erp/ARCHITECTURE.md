# CGP ERP — System & Integration Architecture

**Document:** `docs/erp/ARCHITECTURE.md`
**Branch:** `phase-1-foundation`
**Date:** 17 December 2026

---

## 1. Architectural Overview

The CGP Enterprise Resource Planning (ERP) platform extends the existing CGHPI React + Express + PostgreSQL codebase into a unified organizational management system. **CMS is a functional module (`Digital / CMS`) inside the ERP**—sharing authentication, RBAC, audit logging, notifications, and the `/erp/*` workspace shell—rather than a separate administration application.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          React 19 + Vite 8 SPA                          │
│  Public Website (/ , /about , /projects , /insights , /careers , ...)  │
│  Unified ERP Workspace (/erp/*)                                         │
│   ├── ERP Core: Workspace, Users/Roles, Approvals, Audit, Settings      │
│   ├── Operational Modules: M1..M11 (active per approved phase/access)   │
│   └── CMS Module (/erp/cms/*): 8 independently permissioned sections   │
│  Legacy Redirects (/admin/* -> /erp/cms/*, /admin/login -> /erp/login)  │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTPS + Bearer JWT (versioned)
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                     Express 4 REST API (Node.js)                        │
│  Public APIs (/api/heroes, /api/news, /api/jobs, /api/contact, ...)     │
│  Unified Auth + TOTP 2FA (/api/auth/login, /api/erp/auth/*)             │
│  ERP Foundation (/api/erp/*) & Permission-Guarded CMS (/api/*/admin)    │
│                                                                         │
│  Shared Services (backend/services/):                                   │
│   ├── Module Registry & Permission/Scope Engine                         │
│   ├── Reusable Approval Engine (thresholds, SoD, incomplete-rule block) │
│   ├── Immutable Audit Service (ERP + CMS + System events)               │
│   ├── Notification Service (In-app + Nodemailer SMTP + DB Email Outbox) │
│   ├── Private Document Service (StorageAdapter: Local FS / Private R2)  │
│   ├── Concurrency-Safe Numbering Service (fiscal-year sequences)        │
│   └── Kenya Financial & System Settings Service (KES, VAT/WHT, FY)      │
└──────────────┬───────────────────────────────────────┬──────────────────┘
               │                                       │
               ▼                                       ▼
┌──────────────────────────────┐        ┌─────────────────────────────────┐
│ PostgreSQL (127.0.0.1:5432   │        │ Private Document Storage        │
│ local dev/test; Neon prod)   │        │ Dev: backend/private_storage/   │
│ - 13 existing CMS tables     │        │ Prod: Private Cloudflare R2     │
│ - Additive erp_* tables      │        │ Public CMS Media: R2 Public Base│
└──────────────────────────────┘        └─────────────────────────────────┘
```

---

## 2. Database Configuration & Non-Destructive Migration Strategy

- **Local Development & Testing:** Dedicated local PostgreSQL 14.20 instance at `127.0.0.1:5432` using `cghi_erp_dev` for development and `cghi_erp_test` for automated tests. Remote production credentials are never inspected or accessed.
- **Env Resolution:** `backend/db.js` loads `.env.local` (if present, gitignored) before `.env` and respects `DATABASE_SSL=false` (or automatic non-SSL for `127.0.0.1`/`localhost`) so local PostgreSQL works without disabling SSL verification in production.
- **Additive Migrations (`backend/migrations/`):**
  - Tracked in `erp_schema_migrations (version TEXT PRIMARY KEY, name TEXT, checksum TEXT, applied_at TIMESTAMPTZ)`.
  - Every migration has paired `up` and documented `down` (rollback) SQL scripts, runs inside a PostgreSQL transaction, and **never** drops, truncates, or renames any of the 13 existing tables or columns.
  - Row counts and checksums of existing tables are captured before and after migrations in `docs/erp/DATA-INTEGRITY.md`.

---

## 3. Private Document Storage Architecture

- **Storage Abstraction (`backend/services/storageAdapter.js`):**
  - `LocalPrivateStorageAdapter` (development/test): writes under `backend/private_storage/<prefix>/<uuid>.<ext>` outside web-accessible static directories.
  - `R2PrivateStorageAdapter` (production): writes to a private Cloudflare R2 bucket (`R2_PRIVATE_BUCKET` or non-public prefix in `R2_BUCKET` without public domain exposure).
  - Public CMS website media (hero banners, article photos, partner logos) continues using existing public R2 routes so the public website keeps functioning identically.
- **Access Control & Metadata (`erp_documents`, `erp_document_versions`):**
  - Every ERP upload validates MIME type, extension, and max file size (`settings` configurable, default 10 MB), computes SHA-256 checksum, and stores metadata + record linkage (`module_code`, `record_type`, `record_id`, `owner_user_id`, `visibility_scope`) in PostgreSQL.
  - **No public URLs:** All downloads and inline previews go through `GET /api/erp/documents/:id/download` (or `/preview`) after JWT verification, user status check, and module/record-scope authorization.

---

## 4. Email Outbox & Notification Architecture

- **In-App Notifications (`erp_notifications`):** Every business event (approval assigned, overdue, approved, rejected, returned, 2FA/security change, CMS enquiry/application alert) writes an in-app notification row synchronously inside or immediately alongside the triggering action. In-app notifications remain 100% functional regardless of SMTP availability.
- **Persistent Email Outbox (`erp_email_outbox`):**
  - Email-eligible notifications enqueue rows into `erp_email_outbox` with `template_code`, `recipient_email`, `subject`, `body_html`, `body_text`, `status` (`pending`, `processing`, `sent`, `failed`, `dead`), `attempts`, `max_attempts`, `next_retry_at`, `last_error`, and `provider_message_id`.
  - **Transport (`nodemailer`):** Configured solely via environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). When SMTP is unconfigured in dev/test, a pluggable transport mode records deterministic local delivery/simulation state without crashing requests.
  - **Asynchronous Worker:** Background interval processor (and on-demand trigger for tests/admin retry) claims pending rows with `FOR UPDATE SKIP LOCKED`, sends via Nodemailer, records delivery timestamps, and applies exponential backoff on failures.

---

## 5. Authentication & TOTP Two-Factor Authentication

- **Single Entrypoint:** `POST /api/auth/login` authenticates against `admins` (bridged 1:1 to `erp_users`) or `erp_users` directly.
- **Account Lifecycle & Immediate Revocation:**
  - `erp_users` tracks `status` (`active`, `suspended`, `deactivated`, `invited`), `access_expires_at`, `token_version`, `failed_login_count`, and `locked_until`.
  - `authMiddleware` / `requireErpAuth` validates the JWT signature, queries the user's current `status`, `access_expires_at`, and `token_version` (revoking tokens immediately on suspension, deactivation, password reset, or role revocation).
- **TOTP 2FA (RFC 6238):**
  - Compatible with Google Authenticator and Microsoft Authenticator (`otpauth://totp/CGP-ERP:<email>?secret=...&issuer=CGP%20ERP`, 30s period, 6 digits, SHA-1).
  - Setup flow generates base32 secret + QR code data URL (`qrcode`), verifies an initial 6-digit TOTP token, encrypts the secret using **AES-256-GCM** (`ERP_ENCRYPTION_KEY`), and issues 8 single-use bcrypt/SHA-256 hashed recovery codes.
  - **Enforcement:** Mandatory for `Super Administrator`; configurable per role template (`erp_role_templates.require_2fa`) and per user (`erp_users.require_2fa`). When 2FA is enabled/required, `POST /api/auth/login` issues a short-lived `2fa_pending` challenge token (`mfa_verified: false`) that can only access `/api/erp/auth/2fa/*` until verified (`POST /api/erp/auth/2fa/verify` or enrollment completion). Email OTP is **never** used as a primary second factor.

---

## 6. Central Module Registry, Navigation & Authorization

### 6.1 One Registry and Approved Module Catalog

`erp_modules` is the single catalog for module code, label, navigation group/order, route/API ownership, active state, and supported actions. The registry drives the module access editor, user navigation, route authorization, and permission-matrix tests. The sidebar groups registry entries into My Workspace, Digital & Content, Operations, Finance, Reporting, and Administration. CMS is one first-class ERP module; its sections are independently permissioned resources beneath CMS rather than separate top-level modules.

| Registry entry | Scope | Activation |
|---|---|---|
| `cms` — Website Content Management | Homepage Heroes; News & Insights; Partners; Careers / Jobs; Resources; Career; Job Adverts; Leadership and Team | Active module; section access assigned independently |
| `m1_grants_projects_budgets` | Grants, Projects and Budgets | Core approved scope |
| `m2_travel_requisitions` | Travel Requisitions | Core approved scope |
| `m3_btor` | Back-to-Office Reports (BTOR) | Core approved scope |
| `m4_procurement` | Procurement | Core approved scope |
| `m5_suppliers` | Suppliers | Core approved scope |
| `m6_invoices` | Invoices | Core approved scope |
| `m7_payments` | Payments | Core approved scope |
| `m8_bank_reconciliation` | Bank Reconciliation | Core approved scope |
| `m9_reports_dashboards` | Reports and Executive Dashboards | Core approved scope |
| `m10_audit_log` | Audit Log Viewer | Core approved scope; read-only business data access |
| `m11_system_settings` | System Settings | Core approved scope; restricted administration |
| `future_hr_management` | HR Management | Registered inactive extension point |
| `future_payroll` | Payroll | Subsequently authorized active Finance module; permission-controlled |
| `future_inventory_management` | Inventory Management | Registered inactive extension point |
| `future_asset_register` | Asset Register | Registered inactive extension point |
| `future_monitoring_evaluation` | Monitoring and Evaluation | Registered inactive extension point |
| `future_surveillance_operations_support` | Surveillance Operations Support | Registered inactive extension point; no patient or case data |

Shared navigation destinations such as My Workspace, My Tasks, My Approvals and Notifications are foundation services and do not grant access to any business module. User Management, Module & Permissions Management, Authentication & Security, Approval Engine, Notifications, Document Management, Audit Service, Numbering Service, and Rates & Configuration Service are shared platform services. Administrative destinations are permission-gated through their owning system module.

### 6.2 Permission Model and Enforcement

- Each user receives direct or role-template-derived grants by module and, for CMS, by section. Supported actions are `view`, `create`, `edit`, `submit`, `approve`, `reject`, `cancel`, `export`, and `administer`; grants may be further restricted by record scope (`own`, `team`, `project`, `department`, or `all`).
- The sidebar and every navigation surface are generated from active registry entries for which the current user has an effective `view` grant. A CMS grant does not reveal a section unless the user can view that section. Inactive future entries are never shown in ordinary navigation.
- The same authorization policy is enforced server-side on every page/data loader, API endpoint, download, and state-changing action. Route handlers declare module, optional section, action, and record-scope checks. Denied requests return an authorization error; hiding a link is never treated as access control.
- Effective grants are revalidated against current user/access data on each request (or by an equivalently immediate invalidation mechanism). Revocation therefore applies to existing sessions without waiting for JWT expiry. Direct URL and API access receive the same checks as navigation.
- Module access and workflow approval authority are separate. `approve` permission alone does not make a user an assigned approver; approval requires a matching active approval-engine assignment and its amount/scope rules. Super Administrators manage users and grants but have no implicit transaction approval authority.
- The Audit Log Viewer is restricted to authorized Auditors and Super Administrators. System Settings and module administration are restricted to explicitly granted administrators. TOTP authenticator-app 2FA is supported and mandatory for Super Administrators.
- Public website APIs remain public where intended. Any administrative API or action, including uploads and private document downloads, requires authentication plus its owning module/section action and record-scope checks.

### 6.3 Workspace Routes and CMS Section Mapping

- `/erp/login` — staff sign-in and TOTP challenge/enrollment.
- `/erp` — personal workspace; it may show personal tasks/notifications but only links to modules the user can view.
- `/erp/cms` — CMS landing page. CMS sections use routes for heroes, news, partners, careers/jobs, resources, career content, job adverts, and leadership/team, each checked against its own section grant.
- `/erp/approvals`, `/erp/notifications`, `/erp/security/2fa` — shared services, each protected by its own service permission.
- `/erp/system/users`, `/erp/system/modules`, `/erp/system/audit`, `/erp/system/settings` — administration routes protected by the corresponding system-module grant.
- `/erp/<module>` — core module routes; every route and action checks the module registry grant and applicable record scope.
- Existing `/admin/*` URLs may be retained as redirects for compatibility, but redirects do not bypass the same ERP authorization checks.

The CMS section mapping is content-oriented and must not duplicate vacancy records: Careers / Jobs and Career contain page/recruitment guidance content, while Job Adverts owns individual vacancy records. The public site can render these shared records in relevant sections.

### 6.4 Authorization Audit and Tests

Every mutation and access-management change emits an audit event identifying actor, module/section, action, record, and outcome. Permission tests cover allowed and denied navigation, direct URLs, APIs, actions, scopes, inactive modules, immediate revocation, and separation of approval authority. Each module implementation adds its own validation, status transitions, notifications, audit events, reports/exports as applicable, and automated/manual test coverage.

### 6.5 Registry Migration and Delivery State

Migration `002_central_module_registry.sql` adds registry section and navigation metadata, per-user and per-role CMS section grants, and the audit `module_section` field. It copies existing `cms_*` grants into the canonical CMS entry before deactivating the old registry rows; the old codes remain as compatibility aliases for existing route guards. Existing `sys_audit` and `sys_settings` grants are migrated to M10 and M11. The five remaining future modules are seeded inactive and cannot receive user grants until activated by an authorized registry administrator.

The central registry and permission-driven CMS shell are implemented before operational module delivery. M1–M11 are registered as approved scope, but their end-to-end business screens, APIs, models, and workflows are delivered in the roadmap phases below; registered core routes without a delivered module currently show a staged-module page.

---

## 7. Kenya-Specific Financial & Approval Baseline

- **Currencies:** `KES` default; `USD`, `EUR`, `GBP` active in `erp_currencies` and configurable `erp_exchange_rates` with effective dates.
- **Taxes (`erp_tax_rates`):** Configurable `VAT` and `WHT` tax categories with `rate_percent`, `calculation_mode` (`inclusive` / `exclusive`), `effective_from`, `effective_to`, and `is_active`. No tax rates are hard-coded in application logic.
- **Financial Year (`erp_financial_years`):** Configurable financial years with a provisional `FY 2026/2027 (1 Jul 2026 – 30 Jun 2027)` marked `is_provisional = true` until confirmed by CGP management.
- **Approval Engine (`erp_approval_workflows`, `erp_approval_steps`, `erp_approval_requests`, `erp_approval_actions`):**
  - Supports matching by `document_type`, `department_id`, `project_id`, and monetary `min_amount` / `max_amount` (`KES` normalized or currency-specific).
  - **Incomplete Rule Guard:** Monetary approval thresholds for operational modules are **not invented**; workflows without confirmed thresholds/approvers remain in `pending_confirmation` status, and the engine **strictly blocks** transactions from submitting or bypassing approvals whenever required approval rules are incomplete or missing.
  - **Separation of Duties:** Enforces requester != approver, creator != payer, and prevents Super Administrators from approving business documents unless explicitly assigned as workflow approvers.

---

## 8. Core Module Delivery Scope and Future Extension Points

The approved implementation scope consists of the 11 core modules catalogued in Section 6.1, plus CMS as an integrated module and the shared foundation services. Each core module requires its own dashboard/navigation entry, screens and forms, data models and additive migrations, APIs/services, validation and business rules, applicable status transitions and approval workflows, notifications, audit events, reports/exports where applicable, tests, and module-level permission configuration.

The future modules HR Management, Inventory Management, Asset Register, Monitoring and Evaluation, and Surveillance Operations Support remain inactive and are not built until separately authorized. Payroll was subsequently authorized as an active finance module. CGP ERP remains an organizational operations system: it must not add patient/case-data management, product sales, or unrelated commercial ERP functionality. Existing functionality and data are preserved; schema changes are additive and non-destructive.

## 9. Authorized Payroll and Income & Expenses Additions

The approved finance additions use `future_payroll` for Payroll and `m12_income_expenses` for Income & Expenses. Their sidebar links are in Financial Management after Payments and before Bank Reconciliation. Both are filtered through the central active registry and the user's `view` grant, and their APIs recheck module action and scope on every request.

Payroll data lives in `erp_payroll_profiles`, `erp_payroll_rate_rules`, `erp_payroll_runs`, and `erp_payroll_items`. Profile bank and statutory identifiers are encrypted with the existing ERP encryption service. Run status is Draft → Calculated → Submitted → Approved → Paid → Closed, with workflow-driven Returned/Rejected states. The approval engine enforces an assigned approver, requester/approver separation, and the existing explicit-assignment rule for Super Administrators. A payroll run creates a payment batch only after approval and a separate payment action; payslip access is limited to the user's own record for own-scope staff grants.

Kenya PAYE, NSSF, SHIF, and Affordable Housing Levy rules are effective-dated database configuration, seeded as provisional with official source URLs and `is_confirmed = false`. Payroll calculation is blocked until Finance confirms every active rule for the pay period. Approval workflow thresholds and named/role approvers also require Finance configuration; the seeded workflow stays unconfirmed and does not permit a live run to bypass setup.

`m12_income_expenses` provides a cash-basis view. Received grant tranches and approved received entries count as income. Paid payments, petty cash expenses, and payroll net payments count as cash expenses. Approved unpaid payment requests, uncovered approved invoice balances, and approved payroll are shown separately as commitments. Backend queries enforce project/department/own scope before aggregation. Amounts convert to KES only when an effective-dated exchange-rate record exists; unconverted source-currency rows are retained and excluded from KES totals.

The 008 migration adds the finance tables and the `payroll_batch` payment-type value. It does not migrate live data, seed demo business transactions, or mutate existing accounting rows. Payroll project/budget allocations, recovery of existing staff advances/imprests, statutory remittance execution, attachments on manual income, and full reports with source-level drilldown remain planned follow-up work. Six-viewport browser coverage and real-role end-to-end runs are pending.
