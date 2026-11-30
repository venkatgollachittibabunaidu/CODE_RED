import { readFileSync } from 'node:fs';
import { pool } from './db.js';

const sql = (file) => readFileSync(new URL(`../db/${file}`, import.meta.url), 'utf8');

/** Create all tables and load the demo data. WARNING: drops existing data. */
export async function resetDatabase() {
  await pool.query(sql('schema.sql'));
  await pool.query(sql('seed.sql'));
}

/** On a brand-new database (e.g. the first deploy), create the tables and demo data automatically. */
export async function initDatabaseIfEmpty() {
  const [{ exists }] = (await pool.query(`SELECT to_regclass('public.organizations') IS NOT NULL AS exists`)).rows;
  if (exists) return false;
  console.log('[db] empty database - creating tables and demo data…');
  await resetDatabase();
  console.log('[db] ready');
  return true;
}
