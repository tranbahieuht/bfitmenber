import { readFile } from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.BFIT_POSTGRES_URL;
if (!url) throw new Error('Set BFIT_POSTGRES_URL for the intended database.');
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
try {
  const migration = await readFile(new URL('../migrations/001_member_postgres.sql', import.meta.url), 'utf8');
  await sql.begin(async transaction => {
    await transaction`SELECT pg_advisory_xact_lock(294827, 1)`;
    await transaction.unsafe(migration).simple();
  });
  console.log('BFit Member PostgreSQL migration 001 applied.');
} catch {
  console.error('Migration failed. Confirm the target and the database role permissions.');
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
