# CGP ERP — Requirements Traceability Matrix

**Document:** `docs/erp/REQUIREMENTS-TRACEABILITY.md`
**Last Updated:** 17 December 2026 (End of Phase 1)

Status values: `Not Started` | `In Design` | `In Development` | `Implemented` | `Tested` | `Approved` | `Blocked`

| Req ID | Requirement Description | Responsible Module / Layer | Implementation Location | Related Tests | Status | Outstanding Issues / Notes |
|---|---|---|---|---|---|---|
| REQ-001 | Existing CGP public site & CMS functions remain operational | CMS / Core | `backend/routes/*.js`, `frontend/src/App.jsx` | `backend/tests/permissionMatrix.test.js` | Tested | — |
| REQ-002 | Centralized Module Registry (`ERP`, `CMS`, `System`) driving navigation, permissions & discovery | Module Registry | `backend/services/erpSeed.js`, `backend/routes/erp/modules.js`, `frontend/src/components/ErpLayout.jsx` | `backend/tests/permissionMatrix.test.js` | Tested | — |
| REQ-003 | CMS integrated as a module inside ERP (`/erp/cms/*`) with `/admin/*` compatibility redirects | CMS / Navigation | `frontend/src/App.jsx`, `frontend/src/pages/admin/Dashboard.jsx` | `verify_ui_screenshots.mjs` | Tested | — |
| REQ-004 | User Management, granular actions, record scopes, role templates & immediate revocation | `sys_users`, `sys_roles` | `backend/routes/erp/users.js`, `backend/middleware/erpAuth.js`, `frontend/src/pages/erp/SystemUsers.jsx`, `SystemRoles.jsx` | `backend/tests/phase1.test.js`, `permissionMatrix.test.js` | Tested | Policy requires >=2 active Super Admins; UI warns when only 1 exists |
| REQ-005 | TOTP 2FA (Google/Microsoft Authenticator QR, AES-256-GCM secret, recovery codes, mandatory for Super Admin) | Auth / Security | `backend/services/totpService.js`, `cryptoService.js`, `routes/erp/auth.js`, `frontend/src/pages/admin/Login.jsx`, `ErpTwoFactor.jsx` | `backend/tests/phase1.test.js`, `verify_ui_screenshots.mjs` | Tested | — |
| REQ-006 | Reusable Approval Engine with SoD & incomplete-rule blocking | `erp_approvals` | `backend/services/approvalEngine.js`, `routes/erp/approvals.js`, `frontend/src/pages/erp/ErpApprovals.jsx` | `backend/tests/phase1.test.js` | Tested | Monetary approval bands await CGP confirmation (`is_confirmed = false` blocks bypass) |
| REQ-007 | Immutable Audit Trail across ERP, CMS & System | `sys_audit` | `backend/services/auditService.js`, `routes/erp/audit.js`, `001_erp_foundation.sql` trigger, `SystemAudit.jsx` | `backend/tests/phase1.test.js` | Tested | — |
| REQ-008 | Notifications & Persistent Nodemailer SMTP Email Outbox | Notifications | `backend/services/notificationService.js`, `routes/erp/notifications.js`, `ErpNotifications.jsx` | `backend/tests/phase1.test.js` | Tested | SMTP env vars optional in local dev; outbox logs & retries cleanly |
| REQ-009 | Private Document Storage (`local_private` dev / `r2_private` prod), permission-gated downloads, versioning | `erp_documents` | `backend/services/storageAdapter.js`, `documentService.js`, `routes/erp/documents.js`, `ErpDocuments.jsx` | `backend/tests/phase1.test.js` | Tested | — |
| REQ-010 | Concurrency-safe Document Numbering & Kenya Financial Foundation (`KES`, configurable VAT/WHT, provisional July–June FY) | `sys_settings` | `backend/services/numberingService.js`, `settingsService.js`, `routes/erp/settings.js`, `SystemSettings.jsx` | `backend/tests/phase1.test.js` | Tested | FY & Kenya tax/approval thresholds marked provisional pending CGP confirmation |
| REQ-011 | M1: Grants, Projects & Budget Management | `M1` | — | — | Not Started | Scheduled for Phase 2 |
| REQ-012 | M2: Travel Requisitions & Management | `M2` | — | — | Not Started | Scheduled for Phase 3 |
| REQ-013 | M3: Back-to-Office Reports (BTOR) | `M3` | — | — | Not Started | Scheduled for Phase 4 |
| REQ-014 | M4: Procurement Management | `M4` | — | — | Not Started | Scheduled for Phase 5 |
| REQ-015 | M5: Supplier Management | `M5` | — | — | Not Started | Scheduled for Phase 6 |
| REQ-016 | M6: Invoice Management | `M6` | — | — | Not Started | Scheduled for Phase 7 |
| REQ-017 | M7: Payments, Advances & Petty Cash | `M7` | — | — | Not Started | Scheduled for Phase 8 |
| REQ-018 | M8: Bank & M-Pesa Reconciliation | `M8` | — | — | Not Started | Scheduled for Phase 9 |
| REQ-019 | M9: Reporting & Executive Dashboards | `M9` | — | — | Not Started | Scheduled for Phase 10 |
