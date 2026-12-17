# CGP ERP — Data Integrity & Preservation Verification

**Document:** `docs/erp/DATA-INTEGRITY.md`
**Phase:** Phase 1 Foundation
**Branch:** `phase-1-foundation`

---

## 1. Non-Destructive Migration Baseline (`cghi_erp_dev` @ `127.0.0.1:5432`)

- **Pre-Phase 1 Backup:** `~/cghi-erp-backups/cghi_erp_dev_pre_phase1_20261217_101913.dump` (created outside repository before running `001_erp_foundation.sql`).
- **Remote Production Protection:** Zero remote credentials inspected; zero remote connections opened.

---

## 2. Existing Table Row Count & SHA-256 Checksum Comparison

| Existing Table | Pre-Migration Rows | Pre-Migration SHA-256 (16-char) | Post-Phase 1 Rows | Post-Phase 1 SHA-256 (16-char) | Status |
|---|---:|---|---:|---|---|
| `admins` | 1 | `4d4cf1f7dfc31e78` | 1 | `4d4cf1f7dfc31e78` | Unchanged |
| `heroes` | 5 | `3f63c5e92315155a` | 5 | `3f63c5e92315155a` | Unchanged |
| `news` | 13 | `305af0811458ab82` | 13 | `305af0811458ab82` | Unchanged |
| `partners` | 12 | `3079ce0d4196cf3f` | 12 | `3079ce0d4196cf3f` | Unchanged |
| `team_members` | 0 | `4f53cda18c2baa0c` | 0 | `4f53cda18c2baa0c` | Unchanged |
| `jobs` | 2 | `3721196d279e02c3` | 2 | `3721196d279e02c3` | Unchanged |
| `job_roles` | 0 | `4f53cda18c2baa0c` | 0 | `4f53cda18c2baa0c` | Unchanged |
| `resources` | 2 | `54874008fe12a351` | 2 | `54874008fe12a351` | Unchanged |
| `contact_messages` | 0 | `4f53cda18c2baa0c` | 0 | `4f53cda18c2baa0c` | Unchanged |
| `meta` | 6 | `4b4cec642567081d` | 6 | `4b4cec642567081d` | Unchanged |
| `article_blocks` | 13 | `f1fb218b1f3fb640` | 13 | `f1fb218b1f3fb640` | Unchanged |
| `news_comments` | 0 | `4f53cda18c2baa0c` | 0 | `4f53cda18c2baa0c` | Unchanged |
| `job_applications` | 0 | `4f53cda18c2baa0c` | 0 | `4f53cda18c2baa0c` | Unchanged |

---

## 3. Phase 1 Additive Seed Verification (`cghi_erp_dev`)

- `erp_modules`: 17 registered modules (`3` ERP, `9` CMS, `5` System)
- `erp_role_templates`: 12 configurable templates
- `erp_users`: 1 bridged legacy admin (`super_admin`, `require_2fa = true`)
- `erp_approval_workflows`: 5 provisional workflows (`is_confirmed = false`)
- `erp_tax_rates`: 3 configurable Kenya tax rules (`KE-VAT-STD`, `KE-VAT-ZERO`, `KE-WHT-CONSULT`)
- `erp_currencies`: 4 active currencies (`KES` default, `USD`, `EUR`, `GBP`)
- `erp_financial_years`: 1 provisional FY (`FY2026-27`, July 2026–June 2027, `is_provisional = true`)
