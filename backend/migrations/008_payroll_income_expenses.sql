-- Additive payroll and income/expense analysis foundation. No existing records are altered.
CREATE TABLE IF NOT EXISTS erp_payroll_profiles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES erp_users(id) ON DELETE RESTRICT,
  employment_type TEXT NOT NULL DEFAULT 'employee',
  basic_salary NUMERIC(18,2) NOT NULL CHECK (basic_salary >= 0),
  allowances JSONB NOT NULL DEFAULT '[]'::jsonb,
  voluntary_deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  bank_name TEXT NOT NULL DEFAULT '',
  bank_account_enc TEXT NOT NULL DEFAULT '',
  kra_pin_enc TEXT NOT NULL DEFAULT '',
  nssf_number_enc TEXT NOT NULL DEFAULT '',
  shif_number_enc TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_method IN ('bank_transfer','mpesa','cheque')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  updated_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_payroll_rate_rules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT NOT NULL,
  display_name TEXT NOT NULL,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('percentage','progressive_tax','flat_amount')),
  rules JSONB NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  source_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE (code, effective_from)
);

CREATE TABLE IF NOT EXISTS erp_payroll_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_number TEXT NOT NULL UNIQUE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','calculated','submitted','approved','paid','closed','rejected','returned')),
  total_gross NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_deductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_employer_cost NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_net NUMERIC(18,2) NOT NULL DEFAULT 0,
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  prepared_by BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  approved_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  paid_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_start, period_end)
);

CREATE TABLE IF NOT EXISTS erp_payroll_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES erp_payroll_runs(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  gross_pay NUMERIC(18,2) NOT NULL DEFAULT 0,
  deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_deductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  employer_contributions JSONB NOT NULL DEFAULT '[]'::jsonb,
  employer_cost NUMERIC(18,2) NOT NULL DEFAULT 0,
  net_pay NUMERIC(18,2) NOT NULL DEFAULT 0,
  adjustment_reason TEXT NOT NULL DEFAULT '',
  adjustments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (run_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_payroll_items_user ON erp_payroll_items(user_id, run_id);
ALTER TABLE erp_payroll_profiles ADD COLUMN IF NOT EXISTS voluntary_deductions JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE erp_payroll_items ADD COLUMN IF NOT EXISTS adjustments JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'erp_payments'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%payment_type%'
  LOOP
    EXECUTE format('ALTER TABLE erp_payments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE erp_payments ADD CONSTRAINT erp_payments_payment_type_check
  CHECK (payment_type IN ('supplier_payment','staff_reimbursement','travel_advance','per_diem','petty_cash_replenishment','partner_support','payroll_batch'));
ALTER TABLE erp_payroll_runs ADD COLUMN IF NOT EXISTS payment_id BIGINT REFERENCES erp_payments(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS erp_income_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  income_number TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  received_date DATE NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  converted_amount NUMERIC(18,2),
  exchange_rate NUMERIC(18,8),
  grant_id BIGINT REFERENCES erp_grants(id) ON DELETE SET NULL,
  project_id BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  reference TEXT NOT NULL DEFAULT '',
  attachment_document_id BIGINT REFERENCES erp_documents(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('draft','pending_approval','received','rejected')),
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  created_by BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  approved_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_income_date ON erp_income_entries(received_date, status);

INSERT INTO erp_payroll_rate_rules (code, display_name, rule_type, rules, effective_from, source_url, notes)
VALUES
 ('KE_PAYE','PAYE tax bands','progressive_tax',
  '{"bands":[{"up_to":24000,"rate":10},{"up_to":32333,"rate":25},{"up_to":500000,"rate":30},{"up_to":800000,"rate":32.5},{"up_to":null,"rate":35}],"monthly_relief":2400}',
  '2026-01-01','https://www.kra.go.ke/individual/filing-paying/types-of-taxes/individual-income-tax',
  'Provisional statutory seed. Finance must confirm rate bands, taxable benefits and relief before first live payroll.'),
 ('KE_NSSF_EMPLOYEE','NSSF employee contribution','percentage',
  '{"rate":6,"lower_earnings_limit":9000,"upper_earnings_limit":108000,"max_contribution":6480}',
  '2026-02-01','https://www.nssf.or.ke/',
  'Provisional Year 4 figures. Finance must confirm effective notice before first live payroll.'),
 ('KE_NSSF_EMPLOYER','NSSF employer contribution','percentage',
  '{"rate":6,"lower_earnings_limit":9000,"upper_earnings_limit":108000,"max_contribution":6480}',
  '2026-02-01','https://www.nssf.or.ke/',
  'Provisional Year 4 figures. Finance must confirm effective notice before first live payroll.'),
 ('KE_SHIF','SHIF contribution','percentage',
  '{"rate":2.75,"minimum":300}',
  '2024-10-01','https://new.kenyalaw.org/akn/ke/act/ln/2024/147/eng@2024-10-01',
  'Provisional. Confirm applicable base and current rules with SHA/Finance.'),
 ('KE_AHL_EMPLOYEE','Affordable Housing Levy employee','percentage',
  '{"rate":1.5}',
  '2024-03-19','https://new.kenyalaw.org/akn/ke/act/2024/2/eng@2024-03-19',
  'Provisional employee contribution; Finance must confirm current rules.'),
 ('KE_AHL_EMPLOYER','Affordable Housing Levy employer','percentage',
  '{"rate":1.5}',
  '2024-03-19','https://new.kenyalaw.org/akn/ke/act/2024/2/eng@2024-03-19',
  'Provisional employer contribution; Finance must confirm current rules.')
ON CONFLICT (code, effective_from) DO NOTHING;

INSERT INTO erp_approval_workflows (code, name, document_type, currency, is_confirmed, is_active)
VALUES ('WF-PAYROLL-DEFAULT','Payroll Approval (Pending Finance Configuration)','payroll_run','KES',FALSE,TRUE)
ON CONFLICT (code) DO NOTHING;

UPDATE erp_modules SET name='Payroll', route_path='/erp/payroll', module_group='ERP',
  navigation_group='FINANCIAL MANAGEMENT', sort_order=365, is_active=TRUE, updated_at=NOW()
WHERE code='future_payroll';

-- Remove only the legacy auto-grant that previously came from the Super Admin template.
-- Future explicit user grants remain durable because this runs once as a migration.
UPDATE erp_user_permissions SET actions='[]'::jsonb, updated_at=NOW()
WHERE module_code='future_payroll'
  AND user_id IN (SELECT id FROM erp_users WHERE is_super_admin=TRUE);
