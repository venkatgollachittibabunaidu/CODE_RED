// Reset any database (local or hosted) without needing psql:
//   node scripts/reset-db.js
// Uses DATABASE_URL from .env (set DATABASE_SSL=true for a hosted database).
import 'dotenv/config';
import { resetDatabase } from '../src/initDb.js';
import { pool } from '../src/db.js';

resetDatabase()
  .then(() => console.log('Database reset: tables and demo data created.'))
  .catch((err) => {
    console.error('Reset failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
