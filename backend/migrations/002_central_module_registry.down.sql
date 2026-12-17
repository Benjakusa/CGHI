-- Re-enable retained legacy aliases and disable newly introduced module records.
-- Permission rows and CMS section mappings are preserved to avoid losing access data.
UPDATE erp_modules SET is_active=TRUE,updated_at=NOW()
WHERE code IN ('cms_overview','cms_heroes','cms_news','cms_partners','cms_team','cms_careers','cms_resources','cms_job_applications','cms_enquiries','sys_audit','sys_settings');

UPDATE erp_modules SET is_active=FALSE,updated_at=NOW()
WHERE code IN ('cms','m1_grants_projects_budgets','m2_travel_requisitions','m3_btor','m4_procurement','m5_suppliers','m6_invoices','m7_payments','m8_bank_reconciliation','m9_reports_dashboards','m10_audit_log','m11_system_settings','erp_notifications','future_hr_management','future_payroll','future_inventory_management','future_asset_register','future_monitoring_evaluation','future_surveillance_operations_support');

-- The added columns are intentionally retained. Dropping them would destroy section grants.
