const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireModulePermission } = require('../../middleware/erpAuth');
const { calculateTaxAmount, setSetting } = require('../../services/settingsService');
const { logAudit } = require('../../services/auditService');

const router = express.Router();
router.use(requireErpAuth());

router.get('/', requireModulePermission('sys_settings', 'view'), async (req, res, next) => {
  try {
    const [settings, financialYears, currencies, exchangeRates, taxRates, rateSchedules, sequences, departments, locations] = await Promise.all([
      db.all('SELECT * FROM erp_system_settings ORDER BY category ASC, setting_key ASC'),
      db.all('SELECT id, code, name, to_char(start_date, \'YYYY-MM-DD\') AS start_date, to_char(end_date, \'YYYY-MM-DD\') AS end_date, is_active, is_closed, is_provisional, created_at, updated_at FROM erp_financial_years ORDER BY start_date DESC'),
      db.all('SELECT * FROM erp_currencies ORDER BY is_default DESC, code ASC'),
      db.all('SELECT * FROM erp_exchange_rates ORDER BY effective_from DESC, id DESC LIMIT 100'),
      db.all('SELECT * FROM erp_tax_rates ORDER BY tax_type ASC, code ASC'),
      db.all('SELECT * FROM erp_rate_schedules ORDER BY schedule_type ASC, code ASC'),
      db.all('SELECT * FROM erp_number_sequences ORDER BY series_code ASC, fiscal_year_code DESC'),
      db.all('SELECT * FROM erp_departments ORDER BY name ASC'),
      db.all('SELECT * FROM erp_locations ORDER BY name ASC'),
    ]);
    res.json({ settings, financialYears, currencies, exchangeRates, taxRates, rateSchedules, sequences, departments, locations });
  } catch (e) { next(e); }
});

router.put('/key/:settingKey', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const { category = 'general', value_json, description = '', is_confirmed = true } = req.body || {};
    if (value_json === undefined) return res.status(400).json({ error: 'value_json is required.' });
    const prev = await db.get('SELECT * FROM erp_system_settings WHERE setting_key = $1', [req.params.settingKey]);
    const updated = await db.withTransaction(async (client) => {
      const row = await setSetting(req.params.settingKey, {
        category,
        valueJson: value_json,
        description,
        isConfirmed: is_confirmed,
        actor: req.erpUser,
        client,
      });
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_system_setting',
        recordId: req.params.settingKey, recordNumber: req.params.settingKey, action: 'update',
        previousValues: prev, newValues: row,
      });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/financial-years', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const { code, name, start_date, end_date, is_active = false, is_provisional = false } = req.body || {};
    if (!code || !name || !start_date || !end_date) {
      return res.status(400).json({ error: 'Code, name, start_date, and end_date are required.' });
    }
    const created = await db.withTransaction(async (client) => {
      if (is_active) await client.query('UPDATE erp_financial_years SET is_active = FALSE');
      const row = (await client.query(
        `INSERT INTO erp_financial_years (code, name, start_date, end_date, is_active, is_provisional)
         VALUES ($1,$2,$3::date,$4::date,$5,$6) RETURNING *`,
        [code, name, start_date, end_date, Boolean(is_active), Boolean(is_provisional)],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_financial_year',
        recordId: String(row.id), recordNumber: row.code, action: 'create', newValues: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

router.put('/financial-years/:id', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_financial_years WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Financial year not found.' });
    const { name, is_active, is_closed, is_provisional } = req.body || {};
    const updated = await db.withTransaction(async (client) => {
      if (is_active) await client.query('UPDATE erp_financial_years SET is_active = FALSE WHERE id <> $1', [existing.id]);
      const row = (await client.query(
        `UPDATE erp_financial_years
         SET name = COALESCE($1, name),
             is_active = COALESCE($2, is_active),
             is_closed = COALESCE($3, is_closed),
             is_provisional = COALESCE($4, is_provisional),
             updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [name ?? null, is_active ?? null, is_closed ?? null, is_provisional ?? null, existing.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_financial_year',
        recordId: String(existing.id), recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: row,
      });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/tax-rates', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.code || !b.name || !b.tax_type || b.rate_percent === undefined || !b.effective_from) {
      return res.status(400).json({ error: 'code, name, tax_type, rate_percent, and effective_from are required.' });
    }
    const created = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `INSERT INTO erp_tax_rates (code, name, tax_type, rate_percent, calculation_mode, effective_from, effective_to, is_active, is_confirmed, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11) RETURNING *`,
        [b.code, b.name, b.tax_type, b.rate_percent, b.calculation_mode || 'exclusive', b.effective_from, b.effective_to || null, b.is_active !== false, Boolean(b.is_confirmed), b.notes || '', req.erpUser.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_tax_rate',
        recordId: String(row.id), recordNumber: row.code, action: 'create', newValues: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

router.put('/tax-rates/:id', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const existing = await db.get('SELECT * FROM erp_tax_rates WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Tax rate not found.' });
    const b = req.body || {};
    const updated = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `UPDATE erp_tax_rates
         SET name = COALESCE($1, name),
             rate_percent = COALESCE($2, rate_percent),
             calculation_mode = COALESCE($3, calculation_mode),
             effective_from = COALESCE($4::date, effective_from),
             effective_to = $5,
             is_active = COALESCE($6, is_active),
             is_confirmed = COALESCE($7, is_confirmed),
             notes = COALESCE($8, notes),
             updated_at = NOW()
         WHERE id = $9 RETURNING *`,
        [b.name ?? null, b.rate_percent ?? null, b.calculation_mode ?? null, b.effective_from ?? null, b.effective_to !== undefined ? b.effective_to : existing.effective_to, b.is_active ?? null, b.is_confirmed ?? null, b.notes ?? null, existing.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_tax_rate',
        recordId: String(existing.id), recordNumber: existing.code, action: 'update',
        previousValues: existing, newValues: row,
      });
      return row;
    });
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/tax-rates/preview', requireModulePermission('sys_settings', 'view'), async (req, res) => {
  try {
    const { amount, taxCode, ratePercent, calculationMode } = req.body || {};
    let rate = ratePercent;
    let mode = calculationMode || 'exclusive';
    if (taxCode) {
      const tax = await db.get('SELECT * FROM erp_tax_rates WHERE code = $1', [taxCode]);
      if (!tax) return res.status(404).json({ error: 'Tax rate code not found.' });
      rate = tax.rate_percent;
      mode = calculationMode || tax.calculation_mode;
    }
    res.json(calculateTaxAmount({ amount, ratePercent: rate, calculationMode: mode }));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/exchange-rates', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const { from_currency, to_currency = 'KES', rate, effective_from, source = 'manual' } = req.body || {};
    if (!from_currency || !rate || !effective_from) {
      return res.status(400).json({ error: 'from_currency, rate, and effective_from are required.' });
    }
    const created = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `INSERT INTO erp_exchange_rates (from_currency, to_currency, rate, effective_from, source, created_by)
         VALUES ($1,$2,$3,$4::date,$5,$6) RETURNING *`,
        [from_currency, to_currency, rate, effective_from, source, req.erpUser.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_exchange_rate',
        recordId: String(row.id), recordNumber: `${from_currency}->${to_currency}`, action: 'create', newValues: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

router.post('/rate-schedules', requireModulePermission('sys_settings', 'edit'), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.schedule_type || !b.code || !b.name || b.rate_amount === undefined || !b.unit || !b.effective_from) {
      return res.status(400).json({ error: 'schedule_type, code, name, rate_amount, unit, and effective_from are required.' });
    }
    const created = await db.withTransaction(async (client) => {
      const row = (await client.query(
        `INSERT INTO erp_rate_schedules
           (schedule_type, code, name, staff_grade, location_tier, rate_amount, currency, unit, effective_from, is_confirmed, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,$11) RETURNING *`,
        [b.schedule_type, b.code, b.name, b.staff_grade || 'all', b.location_tier || 'standard', b.rate_amount, b.currency || 'KES', b.unit, b.effective_from, Boolean(b.is_confirmed), req.erpUser.id],
      )).rows[0];
      await logAudit(client, {
        actor: req.erpUser, req, moduleCode: 'sys_settings', recordType: 'erp_rate_schedule',
        recordId: String(row.id), recordNumber: row.code, action: 'create', newValues: row,
      });
      return row;
    });
    res.status(201).json(created);
  } catch (e) { next(e); }
});

module.exports = router;
