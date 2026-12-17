# Phase 1: ERP Foundation — Test Documentation

**Document:** `docs/erp/tests/phase-1-foundation.md`
**Branch:** `phase-1-foundation`
**Test Database:** `cghi_erp_test` (`127.0.0.1:5432`)

---

## 1. Automated Test Suites

Run command:
```bash
cd backend && npm test
```

### Suite 1: `backend/tests/phase1.test.js`
1. **Unit — Configurable Kenya Tax Calculation:** Verifies `calculateTaxAmount()` for both `exclusive` and `inclusive` modes without hard-coded rates.
2. **Unit — TOTP RFC-6238 Generation & Verification:** Verifies 6-digit codes, time-step matching, and rejection of invalid codes.
3. **Unit — Concurrency-Safe Document Numbering:** Fires 10 parallel `nextDocumentNumber('TR')` calls and asserts 10 unique sequential `TR-FY2026-27-NNNN` numbers.
4. **Auth & Mandatory 2FA Enforcement:** Verifies Super Admin receives `requires2fa: true, enrollmentRequired: true`, pending token is blocked (`403 MFA_ENROLLMENT_REQUIRED`) from `/api/erp/bootstrap`, and full access unlocks after QR setup verification.
5. **Module-Registry Separation & Immediate Revocation:** Creates a `CMS Content Manager` (`cms_editor`), confirms access to `/api/heroes/admin` (`200`) and denial (`403`) on `/api/erp/users`, `/api/erp/audit`, `/api/erp/settings`, `/api/erp/approvals/queue`; suspends the user and verifies immediate `403` revocation; edits the role template and verifies existing user permissions remain isolated.
6. **Approval Engine & Separation of Duties:** Verifies unconfirmed provisional workflows block submission (`422`), self-approval is rejected (`403`), unassigned Super Admin approval is rejected (`403`), rejection without reason is rejected (`400`), and assigned manager approval succeeds.
7. **Private Document Storage & Access Control:** Uploads a PDF to `local_private` storage, verifies `storage_key` is hidden, verifies unauthenticated download returns `401`, and verifies authorized download streams the exact PDF bytes.
8. **Notifications & Email Outbox:** Creates an in-app notification + queued email, confirms failure logging when `SMTP_HOST` is unset while in-app notification persists, and verifies `sent` status with a mock Nodemailer transporter.
9. **Immutable Audit Trail:** Verifies PostgreSQL trigger blocks `UPDATE`/`DELETE` on `erp_audit_logs` and API `DELETE /api/erp/audit/:id` returns `405`.

### Suite 2: `backend/tests/permissionMatrix.test.js`
- Iterates through all 17 registered modules in `MODULES` (`erp_workspace`, `erp_approvals`, `erp_documents`, 9 `cms_*` modules, 5 `sys_*` modules).
- Confirms every module endpoint returns `401` unauthenticated, `200` only for authorized modules (`erp_workspace`, `erp_documents` for `staff_member`), and `403` for all unauthorized modules.
- Confirms expired `access_expires_at` returns `403 ACCESS_EXPIRED` immediately.

---

## 2. Frontend Build, Lint & Icon Verification

```bash
cd frontend
npm run lint
npm run check:icons
npx vite build
```
