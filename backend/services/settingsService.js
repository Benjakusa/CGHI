const db = require('../db');

function roundMoney(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

/**
 * Pure tax calculator driven by configured tax rule records (no hard-coded rates).
 */
function calculateTaxAmount({ amount, ratePercent, calculationMode = 'exclusive', decimals = 2 }) {
  const baseInput = Number(amount);
  const rate = Number(ratePercent);
  if (!Number.isFinite(baseInput) || baseInput < 0) {
    throw new Error('Amount must be a non-negative number');
  }
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error('Tax rate percent must be between 0 and 100');
  }
  if (calculationMode === 'inclusive') {
    const netAmount = roundMoney(baseInput / (1 + rate / 100), decimals);
    const taxAmount = roundMoney(baseInput - netAmount, decimals);
    return { netAmount, taxAmount, grossAmount: roundMoney(baseInput, decimals), ratePercent: rate, calculationMode };
  }
  const taxAmount = roundMoney(baseInput * (rate / 100), decimals);
  const grossAmount = roundMoney(baseInput + taxAmount, decimals);
  return { netAmount: roundMoney(baseInput, decimals), taxAmount, grossAmount, ratePercent: rate, calculationMode };
}

async function getActiveTaxByCode(code, asOfDate = null) {
  const dateStr = asOfDate || new Date().toISOString().slice(0, 10);
  return db.get(
    `SELECT * FROM erp_tax_rates
     WHERE code = $1
       AND is_active = TRUE
       AND effective_from <= $2::date
       AND (effective_to IS NULL OR effective_to >= $2::date)`,
    [code, dateStr],
  );
}

async function getSetting(key, defaultValue = null) {
  const row = await db.get('SELECT * FROM erp_system_settings WHERE setting_key = $1', [key]);
  return row ? row.value_json : defaultValue;
}

async function setSetting(key, { category, valueJson, description = '', isConfirmed = true, actor = null, client = null }) {
  const runner = client && typeof client.query === 'function' ? client : db;
  const res = await runner.query(
    `INSERT INTO erp_system_settings (setting_key, category, value_json, description, is_confirmed, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NOW())
     ON CONFLICT (setting_key) DO UPDATE SET
       category = EXCLUDED.category,
       value_json = EXCLUDED.value_json,
       description = CASE WHEN EXCLUDED.description = '' THEN erp_system_settings.description ELSE EXCLUDED.description END,
       is_confirmed = EXCLUDED.is_confirmed,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING *`,
    [key, category, JSON.stringify(valueJson), description, Boolean(isConfirmed), actor?.id || null],
  );
  return res.rows[0];
}

module.exports = {
  roundMoney,
  calculateTaxAmount,
  getActiveTaxByCode,
  getSetting,
  setSetting,
};
