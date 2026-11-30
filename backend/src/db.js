import pg from 'pg';
import 'dotenv/config';

// Tests use a separate database so they never wipe your demo data.
const connectionString =
  process.env.NODE_ENV === 'test'
    ? process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/helpdesk_test'
    : process.env.DATABASE_URL || 'postgres://localhost:5432/helpdesk';

// One shared connection pool for the whole app
export const pool = new pg.Pool({
  connectionString,
  // Hosted databases (e.g. Render's external URL) require SSL; local PostgreSQL does not
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

/** Run a query and return its rows. `db` can be the pool or a transaction client. */
export async function query(sql, params = [], db = pool) {
  const result = await db.query(sql, params);
  return result.rows;
}

/** Run `fn(client)` inside a transaction; rolls back automatically on error. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
