-- Phase 1: CGP ERP Foundation Schema (Additive Only)
-- Does NOT modify, drop, or rename any of the 13 existing CMS tables.

CREATE TABLE IF NOT EXISTS erp_schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Organization: Departments & Locations
CREATE TABLE IF NOT EXISTS erp_departments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  head_user_id BIGINT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_locations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  location_type TEXT NOT NULL DEFAULT 'field_site' CHECK (location_type IN ('hq','field_site','county','international')),
  county TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'Kenya',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Users, Staff Profiles & TOTP 2FA
CREATE TABLE IF NOT EXISTS erp_users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id BIGINT UNIQUE REFERENCES admins(id) ON DELETE SET NULL,
  staff_number TEXT UNIQUE,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  job_title TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  manager_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  location_id BIGINT REFERENCES erp_locations(id) ON DELETE SET NULL,
  staff_grade TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','deactivated')),
  access_expires_at TIMESTAMPTZ,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  require_2fa BOOLEAN NOT NULL DEFAULT FALSE,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,
  totp_pending_secret_enc TEXT,
  totp_verified_at TIMESTAMPTZ,
  token_version INTEGER NOT NULL DEFAULT 1,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_users_status ON erp_users(status);
CREATE INDEX IF NOT EXISTS idx_erp_users_department ON erp_users(department_id);
CREATE INDEX IF NOT EXISTS idx_erp_users_manager ON erp_users(manager_user_id);

CREATE TABLE IF NOT EXISTS erp_user_recovery_codes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_recovery_codes_user ON erp_user_recovery_codes(user_id);

-- Module Registry
CREATE TABLE IF NOT EXISTS erp_modules (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  module_group TEXT NOT NULL CHECK (module_group IN ('ERP','CMS','System')),
  icon TEXT NOT NULL DEFAULT 'grid',
  route_path TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  available_actions JSONB NOT NULL DEFAULT '["view"]'::jsonb,
  dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Role Templates & User Permissions
CREATE TABLE IF NOT EXISTS erp_role_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  require_2fa BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_role_template_permissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_template_id BIGINT NOT NULL REFERENCES erp_role_templates(id) ON DELETE CASCADE,
  module_code TEXT NOT NULL REFERENCES erp_modules(code) ON DELETE CASCADE,
  actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  record_scope TEXT NOT NULL DEFAULT 'own' CHECK (record_scope IN ('own','team','project','department','all')),
  UNIQUE (role_template_id, module_code)
);

CREATE TABLE IF NOT EXISTS erp_user_role_assignments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  role_template_id BIGINT NOT NULL REFERENCES erp_role_templates(id) ON DELETE CASCADE,
  assigned_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_user_roles_user ON erp_user_role_assignments(user_id);

CREATE TABLE IF NOT EXISTS erp_user_permissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  module_code TEXT NOT NULL REFERENCES erp_modules(code) ON DELETE CASCADE,
  actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  record_scope TEXT NOT NULL DEFAULT 'own' CHECK (record_scope IN ('own','team','project','department','all')),
  granted_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, module_code)
);
CREATE INDEX IF NOT EXISTS idx_erp_user_perms_user ON erp_user_permissions(user_id);

-- Approval Engine
CREATE TABLE IF NOT EXISTS erp_approval_workflows (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  document_type TEXT NOT NULL,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_id BIGINT,
  min_amount NUMERIC(18,2),
  max_amount NUMERIC(18,2),
  currency TEXT NOT NULL DEFAULT 'KES',
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_approval_steps (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workflow_id BIGINT NOT NULL REFERENCES erp_approval_workflows(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  step_name TEXT NOT NULL,
  approver_type TEXT NOT NULL CHECK (approver_type IN ('reporting_manager','role_template','named_user','project_lead','department_head','finance')),
  approver_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  approver_role_code TEXT,
  min_amount NUMERIC(18,2),
  escalation_hours INTEGER NOT NULL DEFAULT 48,
  allow_delegation BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (workflow_id, step_order)
);

CREATE TABLE IF NOT EXISTS erp_approval_delegations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  delegator_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  delegate_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  document_type TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (delegator_user_id <> delegate_user_id)
);

CREATE TABLE IF NOT EXISTS erp_approval_requests (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_type TEXT NOT NULL,
  document_id BIGINT NOT NULL,
  document_number TEXT NOT NULL,
  module_code TEXT NOT NULL REFERENCES erp_modules(code),
  title TEXT NOT NULL,
  requester_user_id BIGINT NOT NULL REFERENCES erp_users(id),
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_id BIGINT,
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES',
  workflow_id BIGINT NOT NULL REFERENCES erp_approval_workflows(id),
  current_step_order INTEGER NOT NULL DEFAULT 1,
  current_approver_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','returned','cancelled')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  escalation_due_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_erp_approval_req_approver ON erp_approval_requests(current_approver_user_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_approval_req_doc ON erp_approval_requests(document_type, document_id);

CREATE TABLE IF NOT EXISTS erp_approval_actions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id BIGINT NOT NULL REFERENCES erp_approval_requests(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  actor_user_id BIGINT NOT NULL REFERENCES erp_users(id),
  delegated_from_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('submit','approve','reject','return','cancel','reassign','escalate')),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_approval_actions_req ON erp_approval_actions(request_id, created_at);

-- Immutable Audit Log
CREATE TABLE IF NOT EXISTS erp_audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  module_code TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL DEFAULT '',
  record_number TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  previous_values JSONB,
  new_values JSONB,
  reason TEXT NOT NULL DEFAULT '',
  related_approval_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_audit_created ON erp_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_audit_module ON erp_audit_logs(module_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_audit_actor ON erp_audit_logs(actor_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_erp_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'erp_audit_logs is immutable and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_erp_audit_immutable ON erp_audit_logs;
CREATE TRIGGER trg_erp_audit_immutable
  BEFORE UPDATE OR DELETE ON erp_audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_erp_audit_mutation();

-- Notifications & Email Outbox
CREATE TABLE IF NOT EXISTS erp_email_templates (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subject_template TEXT NOT NULL,
  body_html_template TEXT NOT NULL,
  body_text_template TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_notifications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  module_code TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT '',
  record_id TEXT NOT NULL DEFAULT '',
  action_url TEXT NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_notifications_user ON erp_notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS erp_email_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id BIGINT REFERENCES erp_notifications(id) ON DELETE SET NULL,
  template_code TEXT REFERENCES erp_email_templates(code) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  body_html TEXT NOT NULL,
  body_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  last_error TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_email_outbox_queue ON erp_email_outbox(status, next_retry_at);

-- Private Document Storage
CREATE TABLE IF NOT EXISTS erp_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_uuid TEXT UNIQUE NOT NULL,
  module_code TEXT NOT NULL REFERENCES erp_modules(code),
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'supporting_document',
  storage_driver TEXT NOT NULL CHECK (storage_driver IN ('local_private','r2_private')),
  storage_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  sha256_checksum TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  uploaded_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_documents_record ON erp_documents(module_code, record_type, record_id);

CREATE TABLE IF NOT EXISTS erp_document_versions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES erp_documents(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  storage_driver TEXT NOT NULL CHECK (storage_driver IN ('local_private','r2_private')),
  storage_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  sha256_checksum TEXT NOT NULL,
  uploaded_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  change_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, version_number)
);

-- Numbering, Settings & Kenya Financial Foundation
CREATE TABLE IF NOT EXISTS erp_number_sequences (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  series_code TEXT NOT NULL,
  prefix TEXT NOT NULL,
  fiscal_year_code TEXT NOT NULL,
  last_number BIGINT NOT NULL DEFAULT 0,
  padding INTEGER NOT NULL DEFAULT 4,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (series_code, fiscal_year_code)
);

CREATE TABLE IF NOT EXISTS erp_system_settings (
  setting_key TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  value_json JSONB NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_confirmed BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_financial_years (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  is_provisional BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date > start_date)
);

CREATE TABLE IF NOT EXISTS erp_currencies (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  decimal_places INTEGER NOT NULL DEFAULT 2,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS erp_exchange_rates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_currency TEXT NOT NULL REFERENCES erp_currencies(code),
  to_currency TEXT NOT NULL REFERENCES erp_currencies(code),
  rate NUMERIC(18,6) NOT NULL CHECK (rate > 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  source TEXT NOT NULL DEFAULT 'manual',
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_exchange_rates_pair ON erp_exchange_rates(from_currency, to_currency, effective_from DESC);

CREATE TABLE IF NOT EXISTS erp_tax_rates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tax_type TEXT NOT NULL CHECK (tax_type IN ('vat','wht','other')),
  rate_percent NUMERIC(7,4) NOT NULL CHECK (rate_percent >= 0 AND rate_percent <= 100),
  calculation_mode TEXT NOT NULL DEFAULT 'exclusive' CHECK (calculation_mode IN ('exclusive','inclusive')),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_rate_schedules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('per_diem','mileage','fuel')),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  staff_grade TEXT NOT NULL DEFAULT 'all',
  location_tier TEXT NOT NULL DEFAULT 'standard',
  rate_amount NUMERIC(14,2) NOT NULL CHECK (rate_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  unit TEXT NOT NULL CHECK (unit IN ('day','km','litre')),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency Keys for Network/Mobile Resilience
CREATE TABLE IF NOT EXISTS erp_idempotency_keys (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT REFERENCES erp_users(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, method, path, idempotency_key)
);
