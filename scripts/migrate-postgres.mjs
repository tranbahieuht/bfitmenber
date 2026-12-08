import { readdir, readFile } from 'node:fs/promises';
import postgres from 'postgres';

const url = process.env.BFIT_POSTGRES_URL;
if (!url) throw new Error('Set BFIT_POSTGRES_URL for the intended database.');
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
try {
  const directory = new URL('../migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(file => /^\d+_[a-z_]+\.sql$/.test(file)).sort();
  const migrations = await Promise.all(files.map(file => readFile(new URL(file, directory), 'utf8')));
  await sql.begin(async transaction => {
    await transaction`SELECT pg_advisory_xact_lock(294827, 1)`;
    for (const migration of migrations) await transaction.unsafe(migration).simple();
    // Same ledger the application reads at start-up to skip migrations already applied.
    for (const file of files) {
      await transaction.unsafe('INSERT INTO bfit_member.schema_migrations (name, applied_at) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [file, Date.now()]);
    }
  });
  console.log(`BFit Member PostgreSQL migrations applied (${files.length}).`);
} catch {
  console.error('Migration failed. Confirm the target and the database role permissions.');
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
