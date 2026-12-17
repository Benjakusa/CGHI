# CGP ERP — Logical & Physical Database Design (Phase 1 Foundation)

**Document:** `docs/erp/DATABASE-DESIGN.md`
**Database Engine:** PostgreSQL 14+ (Local Dev/Test @ `127.0.0.1:5432`, Neon Postgres in Production)

---

## 1. Preserved Existing Tables (Untouched)

All 13 existing tables remain unchanged in structure, columns, and data:
`admins`, `heroes`, `news`, `article_blocks`, `news_comments`, `partners`, `team_members`, `jobs`, `job_roles`, `job_applications`, `resources`, `contact_messages`, `meta`.

---

## 2. Phase 1 Additive Tables (`backend/migrations/001_erp_foundation.sql`)

### 2.1 Migration Tracking
- `erp_schema_migrations` (`version` PK, `name`, `checksum`, `applied_at`)

### 2.2 Organization Structure
- `erp_departments` (`id` PK, `code` UNIQUE, `name`, `description`, `head_user_id` nullable FK, `is_active`, `created_at`, `updated_at`)
- `erp_locations` (`id` PK, `code` UNIQUE, `name`, `location_type` [`hq`|`field_site`|`county`|`international`], `county`, `country`, `is_active`, `created_at`, `updated_at`)

### 2.3 Users, Roles, Permissions & 2FA
- `erp_users` (`id` PK, `admin_id` UNIQUE FK -> `admins(id)` ON DELETE SET NULL, `staff_number` UNIQUE, `email` UNIQUE, `password_hash`, `full_name`, `job_title`, `phone`, `department_id` FK -> `erp_departments(id)`, `manager_user_id` FK -> `erp_users(id)`, `location_id` FK -> `erp_locations(id)`, `staff_grade`, `status` [`invited`|`active`|`suspended`|`deactivated`], `access_expires_at`, `is_super_admin`, `require_2fa`, `totp_enabled`, `totp_secret_enc`, `totp_pending_secret_enc`, `totp_verified_at`, `token_version`, `failed_login_count`, `locked_until`, `last_login_at`, `created_by`, `created_at`, `updated_at`)
- `erp_user_recovery_codes` (`id` PK, `user_id` FK -> `erp_users(id)` ON DELETE CASCADE, `code_hash`, `used_at`, `created_at`)
- `erp_modules` (`code` PK, `name`, `description`, `module_group` [`ERP`|`CMS`|`System`], `icon`, `route_path`, `sort_order`, `is_active`, `available_actions` JSONB, `dependencies` JSONB, `created_at`, `updated_at`)
- `erp_role_templates` (`id` PK, `code` UNIQUE, `name`, `description`, `is_system`, `require_2fa`, `is_active`, `created_at`, `updated_at`)
- `erp_role_template_permissions` (`id` PK, `role_template_id` FK -> `erp_role_templates(id)` ON DELETE CASCADE, `module_code` FK -> `erp_modules(code)` ON DELETE CASCADE, `actions` JSONB, `record_scope` [`own`|`team`|`project`|`department`|`all`], UNIQUE(`role_template_id`, `module_code`))
- `erp_user_role_assignments` (`id` PK, `user_id` FK -> `erp_users(id)` ON DELETE CASCADE, `role_template_id` FK -> `erp_role_templates(id)` ON DELETE CASCADE, `assigned_by` FK -> `erp_users(id)`, `assigned_at`) — audit snapshot of templates applied; subsequent template edits do NOT mutate `erp_user_permissions`
- `erp_user_permissions` (`id` PK, `user_id` FK -> `erp_users(id)` ON DELETE CASCADE, `module_code` FK -> `erp_modules(code)` ON DELETE CASCADE, `actions` JSONB, `record_scope` [`own`|`team`|`project`|`department`|`all`], `granted_by` FK -> `erp_users(id)`, `updated_at`, UNIQUE(`user_id`, `module_code`))

### 2.4 Reusable Approval Engine
- `erp_approval_workflows` (`id` PK, `code` UNIQUE, `name`, `document_type`, `department_id` nullable FK, `project_id` nullable BIGINT, `min_amount` NUMERIC(18,2), `max_amount` NUMERIC(18,2), `currency` DEFAULT `'KES'`, `is_confirmed` BOOLEAN DEFAULT FALSE, `is_active` BOOLEAN DEFAULT TRUE, `created_by`, `created_at`, `updated_at`)
- `erp_approval_steps` (`id` PK, `workflow_id` FK -> `erp_approval_workflows(id)` ON DELETE CASCADE, `step_order` INT, `step_name`, `approver_type` [`reporting_manager`|`role_template`|`named_user`|`project_lead`|`department_head`|`finance`], `approver_user_id` nullable FK -> `erp_users(id)`, `approver_role_code` nullable TEXT, `min_amount` NUMERIC(18,2), `escalation_hours` INT DEFAULT 48, `allow_delegation` BOOLEAN DEFAULT TRUE, UNIQUE(`workflow_id`, `step_order`))
- `erp_approval_delegations` (`id` PK, `delegator_user_id` FK -> `erp_users(id)`, `delegate_user_id` FK -> `erp_users(id)`, `document_type` nullable TEXT, `starts_at`, `ends_at`, `reason`, `is_active`, `created_at`)
- `erp_approval_requests` (`id` PK, `document_type`, `document_id` BIGINT, `document_number`, `module_code`, `title`, `requester_user_id` FK -> `erp_users(id)`, `department_id` nullable FK, `project_id` nullable BIGINT, `amount` NUMERIC(18,2) DEFAULT 0, `currency` DEFAULT `'KES'`, `workflow_id` FK -> `erp_approval_workflows(id)`, `current_step_order` INT, `current_approver_user_id` nullable FK -> `erp_users(id)`, `status` [`pending`|`approved`|`rejected`|`returned`|`cancelled`], `submitted_at`, `decided_at`, `escalation_due_at`, `metadata` JSONB)
- `erp_approval_actions` (`id` PK, `request_id` FK -> `erp_approval_requests(id)` ON DELETE CASCADE, `step_order`, `actor_user_id` FK -> `erp_users(id)`, `delegated_from_user_id` nullable FK -> `erp_users(id)`, `action` [`submit`|`approve`|`reject`|`return`|`cancel`|`reassign`|`escalate`], `comment`, `created_at`)

### 2.5 Audit Log (Append-Only)
- `erp_audit_logs` (`id` PK, `actor_user_id` nullable FK -> `erp_users(id)`, `actor_email`, `actor_name`, `ip_address`, `user_agent`, `module_code`, `record_type`, `record_id`, `record_number`, `action`, `previous_values` JSONB, `new_values` JSONB, `reason`, `related_approval_id` nullable BIGINT, `request_id` TEXT, `created_at` TIMESTAMPTZ DEFAULT NOW())
- Database trigger prevents `UPDATE` or `DELETE` on `erp_audit_logs` at the PostgreSQL layer.

### 2.6 Notifications & Email Outbox
- `erp_email_templates` (`code` PK, `name`, `subject_template`, `body_html_template`, `body_text_template`, `is_active`, `updated_by`, `updated_at`)
- `erp_notifications` (`id` PK, `user_id` FK -> `erp_users(id)` ON DELETE CASCADE, `event_type`, `module_code`, `title`, `message`, `record_type`, `record_id`, `action_url`, `is_read` BOOLEAN DEFAULT FALSE, `read_at`, `created_at`)
- `erp_email_outbox` (`id` PK, `notification_id` nullable FK -> `erp_notifications(id)` ON DELETE SET NULL, `template_code` nullable FK, `recipient_email`, `recipient_name`, `subject`, `body_html`, `body_text`, `status` [`pending`|`processing`|`sent`|`failed`|`dead`], `attempts` INT DEFAULT 0, `max_attempts` INT DEFAULT 5, `next_retry_at`, `sent_at`, `last_error`, `provider_message_id`, `created_at`, `updated_at`)

### 2.7 Private Document Management
- `erp_documents` (`id` PK, `document_uuid` UUID UNIQUE, `module_code`, `record_type`, `record_id` TEXT, `title`, `category`, `storage_driver` [`local_private`|`r2_private`], `storage_key`, `original_filename`, `mime_type`, `file_size` BIGINT, `sha256_checksum`, `current_version` INT DEFAULT 1, `uploaded_by` FK -> `erp_users(id)`, `department_id` nullable FK, `is_deleted` BOOLEAN DEFAULT FALSE, `created_at`, `updated_at`)
- `erp_document_versions` (`id` PK, `document_id` FK -> `erp_documents(id)` ON DELETE CASCADE, `version_number` INT, `storage_driver`, `storage_key`, `original_filename`, `mime_type`, `file_size` BIGINT, `sha256_checksum`, `uploaded_by` FK -> `erp_users(id)`, `change_note`, `created_at`, UNIQUE(`document_id`, `version_number`))

### 2.8 Numbering, Settings & Kenya Financial Foundations
- `erp_number_sequences` (`id` PK, `series_code`, `prefix`, `fiscal_year_code`, `last_number` BIGINT DEFAULT 0, `padding` INT DEFAULT 4, `updated_at`, UNIQUE(`series_code`, `fiscal_year_code`))
- `erp_system_settings` (`setting_key` PK, `category`, `value_json` JSONB, `description`, `is_confirmed` BOOLEAN DEFAULT TRUE, `updated_by` nullable FK -> `erp_users(id)`, `updated_at`)
- `erp_financial_years` (`id` PK, `code` UNIQUE, `name`, `start_date` DATE, `end_date` DATE, `is_active` BOOLEAN, `is_closed` BOOLEAN DEFAULT FALSE, `is_provisional` BOOLEAN DEFAULT TRUE, `created_at`, `updated_at`)
- `erp_currencies` (`code` PK, `name`, `symbol`, `decimal_places` INT DEFAULT 2, `is_default` BOOLEAN DEFAULT FALSE, `is_active` BOOLEAN DEFAULT TRUE)
- `erp_exchange_rates` (`id` PK, `from_currency` FK -> `erp_currencies(code)`, `to_currency` FK -> `erp_currencies(code)`, `rate` NUMERIC(18,6), `effective_from` DATE, `effective_to` nullable DATE, `source`, `created_by`, `created_at`)
- `erp_tax_rates` (`id` PK, `code` UNIQUE, `name`, `tax_type` [`vat`|`wht`|`other`], `rate_percent` NUMERIC(7,4), `calculation_mode` [`exclusive`|`inclusive`], `effective_from` DATE, `effective_to` nullable DATE, `is_active` BOOLEAN DEFAULT TRUE, `is_confirmed` BOOLEAN DEFAULT FALSE, `notes`, `created_by`, `created_at`, `updated_at`)
- `erp_rate_schedules` (`id` PK, `schedule_type` [`per_diem`|`mileage`|`fuel`], `code`, `name`, `staff_grade` nullable TEXT, `location_tier` nullable TEXT, `rate_amount` NUMERIC(14,2), `currency` DEFAULT `'KES'`, `unit` [`day`|`km`|`litre`], `effective_from` DATE, `effective_to` nullable DATE, `is_active` BOOLEAN DEFAULT TRUE, `is_confirmed` BOOLEAN DEFAULT FALSE, `created_by`, `created_at`)

---

## 3. Rollback Strategy

A paired rollback script `backend/migrations/001_erp_foundation.down.sql` drops only the newly added `erp_*` tables in reverse foreign-key order without touching any of the 13 pre-existing CMS tables.
