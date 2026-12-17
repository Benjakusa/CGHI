const db = require('../db');

async function getActiveFiscalYearCode(clientOrDb = db) {
  const runner = clientOrDb && typeof clientOrDb.query === 'function' ? clientOrDb : db;
  const res = await runner.query(
    'SELECT code FROM erp_financial_years WHERE is_active = TRUE ORDER BY start_date DESC LIMIT 1',
  );
  if (res.rows[0]?.code) return res.rows[0].code;
  return String(new Date().getUTCFullYear());
}

/**
 * Generates the next unique sequential document number inside a transaction,
 * e.g. TR-FY2026-27-0001 or TR-2026-0001 depending on configured fiscal year / series prefix.
 * Cancelled document numbers are never decremented or reused.
 */
async function nextDocumentNumber(seriesCode, { fiscalYearCode = null, client = null } = {}) {
  const exec = async (txClient) => {
    const fyCode = fiscalYearCode || (await getActiveFiscalYearCode(txClient));
    const existing = await txClient.query(
      'SELECT * FROM erp_number_sequences WHERE series_code = $1 AND fiscal_year_code = $2 FOR UPDATE',
      [seriesCode, fyCode],
    );
    let row = existing.rows[0];
    if (!row) {
      const inserted = await txClient.query(
        `INSERT INTO erp_number_sequences (series_code, prefix, fiscal_year_code, last_number, padding)
         VALUES ($1, $1, $2, 0, 4)
         ON CONFLICT (series_code, fiscal_year_code) DO UPDATE SET series_code = EXCLUDED.series_code
         RETURNING *`,
        [seriesCode, fyCode],
      );
      row = inserted.rows[0];
    }
    const nextVal = Number(row.last_number) + 1;
    await txClient.query(
      'UPDATE erp_number_sequences SET last_number = $1, updated_at = NOW() WHERE id = $2',
      [nextVal, row.id],
    );
    const padded = String(nextVal).padStart(row.padding || 4, '0');
    return `${row.prefix}-${fyCode}-${padded}`;
  };

  if (client) return exec(client);
  return db.withTransaction(exec);
}

module.exports = { nextDocumentNumber, getActiveFiscalYearCode };
