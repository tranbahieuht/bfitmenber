import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

const source = process.env.BFIT_SQLITE_IMPORT_FILE;
const url = process.env.BFIT_POSTGRES_URL;
if (!source || !url) throw new Error('Set BFIT_SQLITE_IMPORT_FILE and BFIT_POSTGRES_URL for the intended transfer.');

const sqlite = new DatabaseSync(source, { readOnly: true });
const pg = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
const tables = [
  { name: 'members', columns: ['id', 'email', 'salt', 'verifier', 'state', 'revision'], key: ['id'] },
  { name: 'member_action_receipts', columns: ['member_id', 'request_id', 'fingerprint', 'action', 'at'], key: ['member_id', 'request_id'] },
];

try {
  const imported = await pg.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(294827, 1)`;
    let count = 0;
    for (const { name, columns, key } of tables) {
      const exists = sqlite.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name);
      if (!exists && name !== 'members') continue;
      const query = sqlite.prepare(`SELECT ${columns.join(', ')} FROM ${name}`);
      for (const row of query.iterate()) {
        const inserted = await tx`INSERT INTO ${tx(`bfit_member.${name}`)} ${tx(row, ...columns)} ON CONFLICT DO NOTHING RETURNING 1`;
        if (inserted.length) {
          if (name === 'members') count++;
          continue;
        }
        const values = key.map(column => row[column]);
        const where = key.map((column, index) => `${column} = $${index + 1}`).join(' AND ');
        const [existing] = await tx.unsafe(`SELECT ${columns.join(', ')} FROM bfit_member.${name} WHERE ${where}`, values);
        if (!existing || columns.some(column => String(existing[column]) !== String(row[column]))) {
          throw new Error('A destination row differs from the SQLite source.');
        }
      }
    }
    return count;
  });
  console.log(`SQLite transfer committed. Member records added: ${imported}.`);
} catch {
  console.error('SQLite transfer rolled back. Check the source schema, target migration and existing destination records.');
  process.exitCode = 1;
} finally {
  sqlite.close();
  await pg.end({ timeout: 5 });
}
