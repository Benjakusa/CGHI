const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('../db');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function runMigrations() {
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f) && !f.endsWith('.down.sql'))
    .sort();

  await db.query(`
    CREATE TABLE IF NOT EXISTS erp_schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const applied = new Set(
    (await db.all('SELECT version FROM erp_schema_migrations')).map((r) => r.version),
  );

  const newlyApplied = [];
  for (const file of files) {
    const version = file.split('_')[0];
    if (applied.has(version)) continue;

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');

    await db.withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO erp_schema_migrations (version, name, checksum) VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING',
        [version, file, checksum],
      );
    });
    newlyApplied.push(file);
  }
  return newlyApplied;
}

async function rollbackMigration(version) {
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.startsWith(`${version}_`) && f.endsWith('.down.sql'));
  if (!files.length) {
    throw new Error(`No rollback script found for migration version ${version}`);
  }
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, files[0]), 'utf8');
  await db.withTransaction(async (client) => {
    await client.query(sql);
    await client.query('DELETE FROM erp_schema_migrations WHERE version = $1', [version]);
  });
  return files[0];
}

if (require.main === module) {
  const arg = process.argv[2] || 'up';
  (async () => {
    await db.initDb();
    if (arg === 'up') {
      const applied = await runMigrations();
      console.log('[migrate] Applied:', applied.length ? applied.join(', ') : 'none (up to date)');
    } else if (arg.startsWith('down:')) {
      const version = arg.split(':')[1];
      const file = await rollbackMigration(version);
      console.log('[migrate] Rolled back:', file);
    } else {
      throw new Error(`Unknown command: ${arg}`);
    }
    await db.pool.end();
  })().catch((err) => {
    console.error('[migrate] FAILED:', err.message);
    process.exit(1);
  });
}

module.exports = { runMigrations, rollbackMigration };
