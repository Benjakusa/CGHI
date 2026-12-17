# CGP ERP — Permissions, Role Templates & Separation of Duties

**Document:** `docs/erp/PERMISSIONS.md`
**Phase:** Phase 1 Foundation

---

## 1. Access Control Principles

1. **Deny by default:** Every API endpoint under `/api/erp/*` and every CMS management endpoint (`/api/*/admin*`, `/api/job-applications*`, `/api/contact*`, `/api/upload*`, `/api/admin/stats`) requires an authenticated, active, non-expired `erp_users` session plus explicit module permission.
2. **Server-side enforcement on every request:** UI navigation hides unauthorized modules, and every Express route re-validates module code, action, and record scope on the server.
3. **Immediate revocation:** Suspending/deactivating a user, expiring temporary access, or incrementing `token_version` invalidates active JWTs on the very next request.
4. **Template copy semantics:** Applying a role template copies its module permissions into `erp_user_permissions`. Editing a role template afterward does **not** silently alter existing users' granted permissions.
5. **Minimum two Super Administrators:** The system prevents suspending, deactivating, or stripping Super Administrator rights if fewer than 2 active Super Administrators would remain (once ≥2 exist; initial boot seeds 1 legacy admin and prompts/allows creating the second immediately, blocking removal below 2).
6. **Approval authority separation:** Module `view`/`edit` permissions never imply `approve` authority. Super Administrators **cannot** approve business documents unless explicitly assigned as workflow approvers.

---

## 2. Granular Actions & Record Scopes

- **Actions:** `view`, `create`, `edit`, `submit`, `approve`, `reject`, `cancel`, `export`, `administer`
- **Record Scopes (ordered lowest to highest):** `own` < `team` < `project` < `department` < `all`

---

## 3. Registered Modules (`erp_modules`)

### CMS Group (Integrated Inside ERP at `/erp/cms/*`)
- `cms_overview` — CMS Content Overview (`/erp/cms`)
- `cms_heroes` — Homepage Heroes (`/erp/cms/heroes`)
- `cms_news` — News & Insights (`/erp/cms/news`)
- `cms_partners` — Partners Directory (`/erp/cms/partners`)
- `cms_team` — Leadership & Team (`/erp/cms/team`)
- `cms_careers` — Career Adverts (`/erp/cms/careers`)
- `cms_resources` — Resource Library (`/erp/cms/resources`)
- `cms_job_applications` — Job Applications (`/erp/cms/job-applications`)
- `cms_enquiries` — Partner Enquiries (`/erp/cms/enquiries`)

### ERP Group (`/erp/*`)
- `erp_workspace` — Personal ERP Workspace (`/erp`)
- `erp_approvals` — Approvals Queue (`/erp/approvals`)
- `erp_documents` — Private Document Vault (shared service)
- *(Phases 2–10 will activate `erp_grants`, `erp_travel`, `erp_btor`, `erp_procurement`, `erp_suppliers`, `erp_invoices`, `erp_payments`, `erp_reconciliation`, `erp_reports`)*

### System Group (`/erp/system/*`)
- `sys_users` — User Management (`/erp/system/users`)
- `sys_roles` — Role Templates (`/erp/system/roles`)
- `sys_modules` — Module Registry (`/erp/system/modules`)
- `sys_audit` — Audit Log Viewer (`/erp/system/audit`)
- `sys_settings` — System & Financial Settings (`/erp/system/settings`)

---

## 4. Configurable Role Templates

| Template Code | Name | Default 2FA | Summary of Seeded Scope |
|---|---|---|---|
| `super_admin` | Super Administrator | **Mandatory** | Full `sys_*` & `erp_modules` access + `cms_*` management; **no implicit business-document approval authority** |
| `cms_editor` | CMS Content Manager | Optional (configurable) | Full `cms_*` modules only; **zero** access to ERP financial/operational or `sys_*` modules |
| `executive` | Executive | Recommended | Org-wide `view`/`export` across ERP + `erp_approvals` |
| `finance_manager` | Finance Manager | Recommended | Department/Org finance, approvals, settings review |
| `finance_officer` | Finance Officer | Optional | Finance operational actions (`view`, `create`, `edit`, `submit`, `export`) |
| `project_manager` | Project Manager | Optional | Project-scoped ERP operations & approvals |
| `project_officer` | Project Officer | Optional | Team/Project-scoped creation & submission |
| `procurement_manager` | Procurement Manager | Optional | Procurement oversight & sourcing approvals |
| `procurement_officer` | Procurement Officer | Optional | Procurement execution (`create`, `edit`, `submit`) |
| `department_manager` | Department Manager | Optional | Department-scoped oversight & manager approvals |
| `staff_member` | Staff Member | Optional | `own`-scoped workspace, travel, BTOR, requisitions |
| `auditor` | Auditor | Recommended | Read-only (`view`, `export`) org-wide + `sys_audit`; zero write/approve/settings permissions |

---

## 5. Separation of Duties (SoD) Rules Enforced in Code

1. **No Self-Approval:** `actor_user_id === request.requester_user_id` is always rejected (`403 Forbidden`).
2. **Incomplete Workflow Guard:** If an approval workflow for the document type/department/project/amount is missing or `is_confirmed = false`, submission/approval is blocked (`422 Unprocessable Entity`).
3. **Super Admin Approval Block:** Users with `is_super_admin = true` cannot approve business documents unless explicitly configured as the named/role approver in the active workflow step.
4. **Future Phase Hooks (M4–M7):** Payment requester != approver != payer; supplier bank editor != bank change approver != payment releaser.
