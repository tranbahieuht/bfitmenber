import { readdir, readFile } from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.BFIT_POSTGRES_URL;
if (!url) throw new Error('Set BFIT_POSTGRES_URL for the intended database.');
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
try {
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(file => /^\d+_[a-z_]+\.sql$/.test(file)).sort();
  if (!files.length) throw new Error('No migration files found.');
  const changed = await sql.begin(async transaction => {
    await transaction`SELECT pg_advisory_xact_lock(294827, 1)`;
    const [ledger] = await transaction`SELECT to_regclass('bfit_member.schema_migrations') IS NOT NULL AS ready`;
    const applied = new Set(ledger.ready ? (await transaction`SELECT name FROM bfit_member.schema_migrations`).map(row => row.name) : []);
    const missing = files.filter(file => !applied.has(file));
    for (const file of missing) await transaction.unsafe(await readFile(new URL(file, directory), 'utf8')).simple();
    for (const file of missing) {
      await transaction`INSERT INTO bfit_member.schema_migrations (name, applied_at) VALUES (${file}, ${Date.now()})`;
    }
    return missing.length;
  });
  console.log(`BFit Member PostgreSQL migrations up to date (${changed} applied, ${files.length} tracked).`);
} catch {
  console.error('Migration failed. Confirm the target and the database role permissions.');
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
