import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadEnv } from '../lib/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRIZZLE_DIR = path.resolve(__dirname, '../../../drizzle');

/**
 * Applies pending SQL migrations from backend/drizzle in deterministic filename order.
 */
export async function runMigrations(pool: pg.Pool): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const entries = await fs.readdir(DRIZZLE_DIR);
  const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort();
  const appliedResult = await pool.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations'
  );
  const appliedSet = new Set(appliedResult.rows.map((r) => r.filename));

  const newlyApplied: string[] = [];
  for (const filename of sqlFiles) {
    if (appliedSet.has(filename)) continue;

    const sql = await fs.readFile(path.join(DRIZZLE_DIR, filename), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      newlyApplied.push(filename);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const env = loadEnv();
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  runMigrations(pool)
    .then((applied) => {
      console.log(
        applied.length > 0
          ? `Migraciones aplicadas: ${applied.join(', ')}`
          : 'Base de datos al día (sin migraciones pendientes).'
      );
      return pool.end();
    })
    .catch(async (err) => {
      console.error('Error ejecutando migraciones:', err);
      await pool.end();
      process.exit(1);
    });
}
