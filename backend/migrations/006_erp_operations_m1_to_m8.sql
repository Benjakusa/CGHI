-- Migration 006: Operational ERP Modules M1–M8 (Grants/Projects/Budgets, Travel, BTOR,
-- Procurement, Suppliers, Invoices, Payments/Advances/Petty Cash, Bank & M-Pesa Reconciliation).

-- M1: Donors, Grants, Tranches, Projects, Activities, Budgets & Financial Postings
CREATE TABLE IF NOT EXISTS erp_donors (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  donor_type TEXT NOT NULL DEFAULT 'institutional',
  registration_details TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  default_currency TEXT NOT NULL DEFAULT 'USD' REFERENCES erp_currencies(code),
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_grants (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grant_code TEXT UNIQUE NOT NULL,
  donor_id BIGINT NOT NULL REFERENCES erp_donors(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  reference_number TEXT NOT NULL DEFAULT '',
  award_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (award_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' REFERENCES erp_currencies(code),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reporting_deadline DATE,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_manager_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  conditions TEXT NOT NULL DEFAULT '',
  reporting_requirements TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','under_review','active','suspended','completed','closed')),
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS erp_grant_tranches (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE CASCADE,
  tranche_number INTEGER NOT NULL,
  expected_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (expected_amount >= 0),
  expected_date DATE NOT NULL,
  actual_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (actual_amount >= 0),
  actual_receipt_date DATE,
  currency TEXT NOT NULL DEFAULT 'USD' REFERENCES erp_currencies(code),
  reference_number TEXT NOT NULL DEFAULT '',
  document_id BIGINT REFERENCES erp_documents(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected','partial','received','overdue')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (grant_id, tranche_number)
);

CREATE TABLE IF NOT EXISTS erp_projects (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_code TEXT UNIQUE NOT NULL,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_lead_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  location_id BIGINT REFERENCES erp_locations(id) ON DELETE SET NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  objectives TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','completed','closed')),
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS erp_project_activities (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
  activity_code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  responsible_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  start_date DATE,
  end_date DATE,
  allocated_budget NUMERIC(18,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','active','completed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, activity_code)
);

CREATE TABLE IF NOT EXISTS erp_budget_lines (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  budget_code TEXT NOT NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  financial_year_id BIGINT REFERENCES erp_financial_years(id) ON DELETE SET NULL,
  cost_category TEXT NOT NULL CHECK (cost_category IN ('personnel','travel','procurement','lab_field_supplies','consultants_services','partner_support','indirect_admin','other')),
  subcategory TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  approved_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  notes TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, budget_code)
);

CREATE TABLE IF NOT EXISTS erp_budget_revisions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  previous_amount NUMERIC(18,2) NOT NULL,
  proposed_amount NUMERIC(18,2) NOT NULL CHECK (proposed_amount >= 0),
  difference_amount NUMERIC(18,2) NOT NULL,
  reason TEXT NOT NULL,
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('draft','pending_approval','approved','rejected')),
  requested_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  approved_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Single source of truth financial postings ledger (prevents double counting across modules)
CREATE TABLE IF NOT EXISTS erp_financial_postings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_module TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id BIGINT NOT NULL,
  source_number TEXT NOT NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  activity_id BIGINT REFERENCES erp_project_activities(id) ON DELETE SET NULL,
  entry_kind TEXT NOT NULL CHECK (entry_kind IN ('commitment','commitment_release','actual')),
  amount NUMERIC(18,2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  posting_date DATE NOT NULL DEFAULT CURRENT_DATE,
  description TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_type, source_id, entry_kind)
);
CREATE INDEX IF NOT EXISTS idx_erp_postings_budget ON erp_financial_postings(budget_line_id, entry_kind);
CREATE INDEX IF NOT EXISTS idx_erp_postings_project ON erp_financial_postings(project_id, grant_id);

-- M2: Travel Requisitions
CREATE TABLE IF NOT EXISTS erp_travel_requisitions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tr_number TEXT UNIQUE NOT NULL,
  requester_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  traveler_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  traveler_type TEXT NOT NULL DEFAULT 'staff' CHECK (traveler_type IN ('staff','consultant','partner','other')),
  traveler_name TEXT NOT NULL DEFAULT '',
  additional_travelers JSONB NOT NULL DEFAULT '[]'::jsonb,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  activity_id BIGINT REFERENCES erp_project_activities(id) ON DELETE SET NULL,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL,
  trip_type TEXT NOT NULL DEFAULT 'field_supervision',
  destination TEXT NOT NULL,
  location_tier TEXT NOT NULL DEFAULT 'standard',
  departure_date DATE NOT NULL,
  return_date DATE NOT NULL,
  actual_departure DATE,
  actual_return DATE,
  justification TEXT NOT NULL DEFAULT '',
  itinerary JSONB NOT NULL DEFAULT '[]'::jsonb,
  accommodation_required BOOLEAN NOT NULL DEFAULT FALSE,
  accommodation_notes TEXT NOT NULL DEFAULT '',
  transport_mode TEXT NOT NULL DEFAULT 'public_transport',
  vehicle_notes TEXT NOT NULL DEFAULT '',
  estimated_expenses JSONB NOT NULL DEFAULT '[]'::jsonb,
  per_diem_calc JSONB NOT NULL DEFAULT '{}'::jsonb,
  estimated_total NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  advance_requested BOOLEAN NOT NULL DEFAULT FALSE,
  advance_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  advance_method TEXT NOT NULL DEFAULT 'mpesa',
  advance_destination TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','submitted','pending_approval','approved','advance_processing','advance_paid',
    'in_progress','awaiting_btor','btor_submitted','settled','closed','rejected','returned','cancelled'
  )),
  cancellation_reason TEXT NOT NULL DEFAULT '',
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (return_date >= departure_date)
);

-- M3: Back-to-Office Reports (BTOR)
CREATE TABLE IF NOT EXISTS erp_btor_reports (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  btor_number TEXT UNIQUE NOT NULL,
  travel_requisition_id BIGINT UNIQUE NOT NULL REFERENCES erp_travel_requisitions(id) ON DELETE CASCADE,
  traveler_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  actual_departure DATE,
  actual_return DATE,
  actual_itinerary JSONB NOT NULL DEFAULT '[]'::jsonb,
  deviation_notes TEXT NOT NULL DEFAULT '',
  objectives_met TEXT NOT NULL DEFAULT '',
  activities_undertaken TEXT NOT NULL DEFAULT '',
  sites_visited TEXT NOT NULL DEFAULT '',
  people_met TEXT NOT NULL DEFAULT '',
  findings TEXT NOT NULL DEFAULT '',
  challenges TEXT NOT NULL DEFAULT '',
  decisions_made TEXT NOT NULL DEFAULT '',
  recommendations TEXT NOT NULL DEFAULT '',
  lessons_learned TEXT NOT NULL DEFAULT '',
  actual_expenses JSONB NOT NULL DEFAULT '[]'::jsonb,
  recalculated_per_diem NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_actual_expense NUMERIC(18,2) NOT NULL DEFAULT 0,
  advance_paid NUMERIC(18,2) NOT NULL DEFAULT 0,
  settlement_type TEXT NOT NULL DEFAULT 'none' CHECK (settlement_type IN ('none','balanced','refund_due','reimbursement_due')),
  settlement_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','submitted','supervisor_review','finance_review','approved','settlement_processing','settled','returned','rejected'
  )),
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_btor_action_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  btor_id BIGINT NOT NULL REFERENCES erp_btor_reports(id) ON DELETE CASCADE,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  owner_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  due_date DATE,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','completed','overdue')),
  completion_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- M5: Suppliers, Documents, Bank Controls, Performance & Contracts
CREATE TABLE IF NOT EXISTS erp_suppliers (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_code TEXT UNIQUE NOT NULL,
  legal_name TEXT NOT NULL,
  trading_name TEXT NOT NULL DEFAULT '',
  registration_number TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'goods_services',
  physical_address TEXT NOT NULL DEFAULT '',
  postal_address TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  tax_pin TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_branch TEXT NOT NULL DEFAULT '',
  bank_account_holder TEXT NOT NULL DEFAULT '',
  bank_account_number TEXT NOT NULL DEFAULT '',
  payment_preference TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_preference IN ('bank_transfer','cheque','mpesa')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','verification','pending_approval','approved','preferred','suspended','blacklisted','inactive')),
  created_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  approved_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_supplier_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  document_number TEXT NOT NULL DEFAULT '',
  issue_date DATE,
  expiry_date DATE,
  document_id BIGINT REFERENCES erp_documents(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_supplier_bank_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE CASCADE,
  previous_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_bank_name TEXT NOT NULL,
  new_bank_branch TEXT NOT NULL DEFAULT '',
  new_account_holder TEXT NOT NULL,
  new_account_number TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected')),
  submitted_by BIGINT NOT NULL REFERENCES erp_users(id),
  reviewed_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_supplier_evaluations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE CASCADE,
  po_id BIGINT,
  quality_score INTEGER NOT NULL CHECK (quality_score BETWEEN 1 AND 5),
  delivery_score INTEGER NOT NULL CHECK (delivery_score BETWEEN 1 AND 5),
  quantity_score INTEGER NOT NULL CHECK (quantity_score BETWEEN 1 AND 5),
  compliance_score INTEGER NOT NULL CHECK (compliance_score BETWEEN 1 AND 5),
  communication_score INTEGER NOT NULL CHECK (communication_score BETWEEN 1 AND 5),
  notes TEXT NOT NULL DEFAULT '',
  evaluated_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_supplier_contracts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE CASCADE,
  contract_number TEXT UNIQUE NOT NULL,
  contract_type TEXT NOT NULL DEFAULT 'framework',
  contract_value NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  renewal_conditions TEXT NOT NULL DEFAULT '',
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','expired','terminated')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- M4: Procurement (Requisitions, Quotations, Evaluations, Purchase Orders, GRNs)
CREATE TABLE IF NOT EXISTS erp_purchase_requisitions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pr_number TEXT UNIQUE NOT NULL,
  requester_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  activity_id BIGINT REFERENCES erp_project_activities(id) ON DELETE SET NULL,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  category TEXT NOT NULL DEFAULT 'goods',
  procurement_method TEXT NOT NULL DEFAULT 'direct_purchase' CHECK (procurement_method IN ('direct_purchase','three_quotations','formal_tender','emergency')),
  is_emergency BOOLEAN NOT NULL DEFAULT FALSE,
  emergency_justification TEXT NOT NULL DEFAULT '',
  post_review_notes TEXT NOT NULL DEFAULT '',
  required_date DATE,
  delivery_location TEXT NOT NULL DEFAULT '',
  justification TEXT NOT NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','pending_approval','approved','sourcing','evaluated','po_issued',
    'partially_delivered','delivered','invoiced','paid','closed','rejected','returned','cancelled'
  )),
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_quotations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pr_id BIGINT NOT NULL REFERENCES erp_purchase_requisitions(id) ON DELETE CASCADE,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE RESTRICT,
  reference_number TEXT NOT NULL DEFAULT '',
  total_quoted NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (total_quoted >= 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  delivery_days INTEGER NOT NULL DEFAULT 14,
  warranty_notes TEXT NOT NULL DEFAULT '',
  payment_terms TEXT NOT NULL DEFAULT 'Net 30',
  technical_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  financial_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  committee_notes TEXT NOT NULL DEFAULT '',
  conflict_declared BOOLEAN NOT NULL DEFAULT FALSE,
  is_selected BOOLEAN NOT NULL DEFAULT FALSE,
  selection_justification TEXT NOT NULL DEFAULT '',
  recorded_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_purchase_orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  po_number TEXT UNIQUE NOT NULL,
  pr_id BIGINT NOT NULL REFERENCES erp_purchase_requisitions(id) ON DELETE RESTRICT,
  quotation_id BIGINT REFERENCES erp_quotations(id) ON DELETE SET NULL,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE RESTRICT,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  delivery_location TEXT NOT NULL DEFAULT '',
  delivery_deadline DATE,
  payment_terms TEXT NOT NULL DEFAULT 'Net 30',
  amendment_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','partially_delivered','delivered','invoiced','paid','closed','cancelled')),
  issued_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_grns (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grn_number TEXT UNIQUE NOT NULL,
  po_id BIGINT NOT NULL REFERENCES erp_purchase_orders(id) ON DELETE RESTRICT,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE RESTRICT,
  receipt_type TEXT NOT NULL DEFAULT 'goods' CHECK (receipt_type IN ('goods','service')),
  received_date DATE NOT NULL DEFAULT CURRENT_DATE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  condition_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','partial','rejected')),
  rejection_reason TEXT NOT NULL DEFAULT '',
  received_by BIGINT NOT NULL REFERENCES erp_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- M6: Supplier Invoices & Three-Way Matching
CREATE TABLE IF NOT EXISTS erp_invoices (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inv_number TEXT UNIQUE NOT NULL,
  supplier_invoice_number TEXT NOT NULL,
  supplier_id BIGINT NOT NULL REFERENCES erp_suppliers(id) ON DELETE RESTRICT,
  po_id BIGINT REFERENCES erp_purchase_orders(id) ON DELETE SET NULL,
  grn_id BIGINT REFERENCES erp_grns(id) ON DELETE SET NULL,
  project_id BIGINT NOT NULL REFERENCES erp_projects(id) ON DELETE RESTRICT,
  grant_id BIGINT NOT NULL REFERENCES erp_grants(id) ON DELETE RESTRICT,
  budget_line_id BIGINT NOT NULL REFERENCES erp_budget_lines(id) ON DELETE RESTRICT,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  description TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  vat_rate_code TEXT NOT NULL DEFAULT '',
  vat_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  wht_rate_code TEXT NOT NULL DEFAULT '',
  wht_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  gross_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  net_payable NUMERIC(18,2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(18,2) NOT NULL DEFAULT 0,
  three_way_match_status TEXT NOT NULL DEFAULT 'pending' CHECK (three_way_match_status IN ('pending','matched','variance_exception','non_po_justified')),
  match_notes TEXT NOT NULL DEFAULT '',
  non_po_justification TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'captured' CHECK (status IN (
    'captured','matching','matched','exception','pending_approval','approved','scheduled','partially_paid','paid','rejected','returned','cancelled'
  )),
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  created_by BIGINT NOT NULL REFERENCES erp_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (supplier_id, supplier_invoice_number)
);

-- M7 & M8: Financial Accounts, Payments, Staff Advances, Petty Cash & Reconciliation
CREATE TABLE IF NOT EXISTS erp_financial_accounts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_code TEXT UNIQUE NOT NULL,
  account_name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('bank','mpesa','petty_cash')),
  provider_name TEXT NOT NULL DEFAULT '',
  account_reference TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  custodian_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  opening_balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  current_balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pay_number TEXT UNIQUE NOT NULL,
  payment_type TEXT NOT NULL CHECK (payment_type IN ('supplier_payment','staff_reimbursement','travel_advance','per_diem','petty_cash_replenishment','partner_support')),
  payee_type TEXT NOT NULL CHECK (payee_type IN ('supplier','staff','partner')),
  supplier_id BIGINT REFERENCES erp_suppliers(id) ON DELETE SET NULL,
  staff_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  payee_name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT '',
  source_id BIGINT,
  source_number TEXT NOT NULL DEFAULT '',
  invoice_id BIGINT REFERENCES erp_invoices(id) ON DELETE SET NULL,
  travel_requisition_id BIGINT REFERENCES erp_travel_requisitions(id) ON DELETE SET NULL,
  project_id BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
  grant_id BIGINT REFERENCES erp_grants(id) ON DELETE SET NULL,
  budget_line_id BIGINT REFERENCES erp_budget_lines(id) ON DELETE SET NULL,
  department_id BIGINT REFERENCES erp_departments(id) ON DELETE SET NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('bank_transfer','cheque','mpesa','petty_cash')),
  financial_account_id BIGINT REFERENCES erp_financial_accounts(id) ON DELETE SET NULL,
  external_reference TEXT NOT NULL DEFAULT '',
  requested_date DATE NOT NULL DEFAULT CURRENT_DATE,
  paid_at TIMESTAMPTZ,
  paid_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  requester_user_id BIGINT NOT NULL REFERENCES erp_users(id),
  justification TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','scheduled','processing','paid','failed','reconciled','rejected','cancelled')),
  failure_reason TEXT NOT NULL DEFAULT '',
  approval_request_id BIGINT REFERENCES erp_approval_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_staff_advances (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  advance_number TEXT UNIQUE NOT NULL,
  staff_user_id BIGINT NOT NULL REFERENCES erp_users(id) ON DELETE RESTRICT,
  travel_requisition_id BIGINT REFERENCES erp_travel_requisitions(id) ON DELETE SET NULL,
  payment_id BIGINT REFERENCES erp_payments(id) ON DELETE SET NULL,
  btor_id BIGINT REFERENCES erp_btor_reports(id) ON DELETE SET NULL,
  project_id BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
  grant_id BIGINT REFERENCES erp_grants(id) ON DELETE SET NULL,
  budget_line_id BIGINT REFERENCES erp_budget_lines(id) ON DELETE SET NULL,
  purpose TEXT NOT NULL,
  original_amount NUMERIC(18,2) NOT NULL CHECK (original_amount >= 0),
  amount_retired NUMERIC(18,2) NOT NULL DEFAULT 0,
  refund_due NUMERIC(18,2) NOT NULL DEFAULT 0,
  reimbursement_due NUMERIC(18,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  issued_date DATE,
  expected_retirement_date DATE,
  retired_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment','outstanding','partially_retired','retired','recovered')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_petty_cash_txns (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  financial_account_id BIGINT NOT NULL REFERENCES erp_financial_accounts(id) ON DELETE RESTRICT,
  custodian_user_id BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('opening','expense','replenishment','adjustment')),
  description TEXT NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  receipt_ref TEXT NOT NULL DEFAULT '',
  project_id BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
  txn_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by BIGINT NOT NULL REFERENCES erp_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_bank_statement_batches (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_number TEXT UNIQUE NOT NULL,
  financial_account_id BIGINT NOT NULL REFERENCES erp_financial_accounts(id) ON DELETE RESTRICT,
  period_label TEXT NOT NULL,
  statement_start_date DATE NOT NULL,
  statement_end_date DATE NOT NULL,
  opening_balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  closing_balance NUMERIC(18,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'imported' CHECK (status IN ('imported','in_review','signed_off','locked')),
  imported_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  signed_off_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  signed_off_at TIMESTAMPTZ,
  locked_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  locked_at TIMESTAMPTZ,
  reopen_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_bank_statement_lines (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id BIGINT NOT NULL REFERENCES erp_bank_statement_batches(id) ON DELETE CASCADE,
  financial_account_id BIGINT NOT NULL REFERENCES erp_financial_accounts(id) ON DELETE RESTRICT,
  txn_date DATE NOT NULL,
  value_date DATE,
  description TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  debit NUMERIC(18,2) NOT NULL DEFAULT 0,
  credit NUMERIC(18,2) NOT NULL DEFAULT 0,
  balance NUMERIC(18,2),
  currency TEXT NOT NULL DEFAULT 'KES' REFERENCES erp_currencies(code),
  match_status TEXT NOT NULL DEFAULT 'unmatched' CHECK (match_status IN ('unmatched','auto_matched','manual_matched','exception')),
  matched_payment_id BIGINT REFERENCES erp_payments(id) ON DELETE SET NULL,
  match_confidence TEXT NOT NULL DEFAULT '',
  match_notes TEXT NOT NULL DEFAULT '',
  matched_by BIGINT REFERENCES erp_users(id) ON DELETE SET NULL,
  matched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure core currencies exist before seeding default financial accounts (needed on fresh DB migrations prior to erpSeed)
INSERT INTO erp_currencies (code, name, symbol, decimal_places, is_default, is_active)
VALUES
  ('KES', 'Kenyan Shilling', 'KES', 2, TRUE, TRUE),
  ('USD', 'US Dollar', '$', 2, FALSE, TRUE),
  ('EUR', 'Euro', '€', 2, FALSE, TRUE),
  ('GBP', 'British Pound', '£', 2, FALSE, TRUE)
ON CONFLICT (code) DO NOTHING;

-- Seed baseline default Kenya financial accounts & procurement value bands if missing
INSERT INTO erp_financial_accounts (account_code, account_name, account_type, provider_name, account_reference, currency, current_balance)
VALUES
  ('KCB-OPS-KES', 'KCB Operations Account (KES)', 'bank', 'Kenya Commercial Bank', 'KCB-11029384-KE', 'KES', 0),
  ('MPESA-TILL-KES', 'M-Pesa Paybill / Disbursement (KES)', 'mpesa', 'Safaricom M-Pesa', 'MPESA-CGP-001', 'KES', 0),
  ('PC-NBO-HQ', 'Nairobi HQ Petty Cash Box (KES)', 'petty_cash', 'Nairobi HQ Imprest', 'PC-NBO-001', 'KES', 0)
ON CONFLICT (account_code) DO NOTHING;

INSERT INTO erp_system_settings (setting_key, category, value_json, description, is_confirmed)
VALUES
  ('procurement_value_bands', 'procurement', '{"direct_purchase_max":50000,"three_quotations_max":500000,"currency":"KES"}'::jsonb, 'Sourcing method thresholds in KES', TRUE),
  ('budget_policy', 'financial', '{"warning_threshold_percent":85,"block_overrun":true}'::jsonb, 'Budget utilization warning and overrun block policy', TRUE),
  ('btor_deadline_days', 'travel', '{"working_days":7}'::jsonb, 'Working days after travel return to submit BTOR', TRUE)
ON CONFLICT (setting_key) DO NOTHING;
