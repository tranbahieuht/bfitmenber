import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

type Value = string | number | Buffer | null;
type Row = Record<string, unknown>;
export type AccountQuery = <T extends Row = Row>(query: string, values?: Value[]) => Promise<T[]>;
export interface Receipt { action: string; requestId: string; fingerprint: string }

export class AccountStorageUnavailable extends Error {}

const update = `UPDATE bfit_member.members SET state = $1, revision = revision + 1 WHERE id = $2 AND revision = $3
  AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = $2 AND a.status = 'locked') RETURNING id`;
const audit = 'INSERT INTO bfit_member.member_action_receipts (member_id, request_id, fingerprint, action, at) VALUES ($1,$2,$3,$4,$5)';

let sqlite: DatabaseSync | undefined;
// Route Handlers and Server Components can load separate copies of this module.
// Share one bounded connection pool in the same Node process.
const pools = globalThis as typeof globalThis & { bfitPostgres?: { url: string; db: ReturnType<typeof postgres> } };

function local() {
  if (sqlite) return sqlite;
  if (process.env.VERCEL === '1') throw new AccountStorageUnavailable('Configure BFIT_POSTGRES_URL or DATABASE_URL on Vercel');
  const dir = process.env.BFIT_DATA_DIR || join(process.cwd(), '.bfit');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'members.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 2500;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, verifier TEXT NOT NULL,
      state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
    CREATE TABLE IF NOT EXISTS auth_attempts (
      identifier TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL
    ) STRICT;
  `);
  if (Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0) === 0) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS member_action_receipts (
        member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (member_id, request_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS receipts_at ON member_action_receipts(at);
      CREATE INDEX IF NOT EXISTS sessions_member ON sessions(member_id);
      PRAGMA user_version = 1;
      COMMIT;
    `);
  }
  if (Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0) < 2) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS password_resets (
        member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        digest TEXT NOT NULL UNIQUE,
        expires INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS password_resets_expires ON password_resets(expires);
      PRAGMA user_version = 2;
      COMMIT;
    `);
  }
  if (Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0) < 3) {
    const ddl = readFileSync(join(process.cwd(), 'migrations', '003_body_admin.sql'), 'utf8')
      .split('-- PostgreSQL only')[0].replaceAll('bfit_member.', '').replaceAll('BYTEA', 'BLOB');
    db.exec(`BEGIN IMMEDIATE;${ddl} PRAGMA user_version = 3; COMMIT;`);
  }
  if (Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0) < 4) {
    // SQLite has no ADD COLUMN IF NOT EXISTS; the user_version gate runs this once.
    const ddl = readFileSync(join(process.cwd(), 'migrations', '004_accounts.sql'), 'utf8')
      .replaceAll('bfit_member.', '').replaceAll('ADD COLUMN IF NOT EXISTS', 'ADD COLUMN');
    db.exec(`BEGIN IMMEDIATE;${ddl} PRAGMA user_version = 4; COMMIT;`);
  }
  sqlite = db;
  return db;
}

type Remote = ReturnType<typeof postgres>;

// PostgreSQL migrations are idempotent files in /migrations. The first query of
// each server instance applies any file not yet recorded in schema_migrations,
// under the same advisory lock as `npm run db:migrate`, so a deployment never
// runs against an older schema. Once the schema is current this costs one query.
let migrated: Promise<void> | undefined;
let migrationFailedAt = 0;

async function migrate(db: Remote) {
  const directory = join(process.cwd(), 'migrations');
  const files = readdirSync(directory).filter(file => /^\d+_[a-z_]+\.sql$/.test(file)).sort();
  if (!files.length) throw new AccountStorageUnavailable();
  const applied = async (query: Remote | postgres.TransactionSql) => {
    const [ledger] = await query.unsafe<{ ready: boolean }[]>("SELECT to_regclass('bfit_member.schema_migrations') IS NOT NULL AS ready");
    if (!ledger?.ready) return new Set<string>();
    return new Set((await query.unsafe<{ name: string }[]>('SELECT name FROM bfit_member.schema_migrations')).map(row => row.name));
  };
  const before = await applied(db);
  if (files.every(file => before.has(file))) return;
  await db.begin(async tx => {
    await tx.unsafe('SELECT pg_advisory_xact_lock(294827, 1)');
    const done = await applied(tx);
    const missing = files.filter(file => !done.has(file));
    for (const file of missing) await tx.unsafe(readFileSync(join(directory, file), 'utf8')).simple();
    const now = Date.now();
    for (const file of files) {
      await tx.unsafe('INSERT INTO bfit_member.schema_migrations (name, applied_at) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [file, now]);
    }
    if (missing.length) console.info(`BFit Member: applied ${missing.length} database migration(s): ${missing.join(', ')}`);
  });
}

function remote() {
  const url = process.env.BFIT_POSTGRES_URL || (process.env.VERCEL === '1' ? process.env.DATABASE_URL : undefined);
  if (!url) return undefined;
  if (pools.bfitPostgres?.url !== url) {
    // Single-session servers (including PGlite) cannot multiplex extended queries safely.
    const max = process.env.BFIT_POSTGRES_POOL_SIZE === '1' ? 1 : 3;
    pools.bfitPostgres = { url, db: postgres(url, { prepare: false, max, max_pipeline: 1, idle_timeout: 20, connect_timeout: 8 }) };
  }
  return pools.bfitPostgres.db;
}

async function ready() {
  const db = remote();
  if (!db) return undefined;
  if (!migrated && Date.now() - migrationFailedAt <= 60_000) throw new AccountStorageUnavailable();
  migrated ??= migrate(db).catch(error => {
    console.error('BFit Member: database migration failed', (error as { code?: string }).code ?? '');
    migrated = undefined;
    migrationFailedAt = Date.now();
    throw new AccountStorageUnavailable();
  });
  await migrated;
  return db;
}

function localRows<T extends Record<string, unknown>>(query: string, values: Value[]) {
  const positional: Value[] = [];
  const statement = query.replaceAll('bfit_member.', '').replace(' FOR UPDATE OF m', '').replace(/\$(\d+)/g, (_, index: string) => {
    positional.push(values[Number(index) - 1]);
    return '?';
  });
  return local().prepare(statement).all(...positional) as T[];
}

export async function redeemPasswordReset(digest: string, salt: string, verifier: string) {
  const claim = 'DELETE FROM bfit_member.password_resets WHERE digest = $1 AND expires > $2 RETURNING member_id';
  const change = `UPDATE bfit_member.members SET salt = $1, verifier = $2 WHERE id = $3
    AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access WHERE member_id = $3 AND status = 'locked') RETURNING id`;
  const revoke = 'DELETE FROM bfit_member.sessions WHERE member_id = $1';
  const parameters = [digest, Date.now()];
  return accountTransaction(async query => {
    const [token] = await query<{ member_id: string }>(claim, parameters);
    if (!token || !(await query(change, [salt, verifier, token.member_id])).length) return false;
    await query(revoke, [token.member_id]);
    await query("UPDATE bfit_member.member_access SET status = 'active' WHERE member_id = $1 AND status = 'invited'", [token.member_id]);
    return true;
  });
}

export async function accountRows<T extends Record<string, unknown>>(query: string, values: Value[] = []): Promise<T[]> {
  try {
    const db = await ready();
    if (db) return await db.unsafe<T[]>(query, values);
    await localQueue;
    return localRows<T>(query, values);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code && /^[A-Z0-9_]{3,40}$/.test(code)) console.error('BFit storage query failed', code);
    throw new AccountStorageUnavailable();
  }
}

export class TransactionConflict extends Error {}

// SQLite stays synchronous within a transaction. The queue prevents other
// local requests from borrowing the connection during callbacks that await.
let localQueue = Promise.resolve();

export async function accountTransaction<T>(run: (query: AccountQuery) => Promise<T>): Promise<T> {
  try {
    const db = await ready();
    if (db) return await db.begin(async tx => run(<R extends Row>(query: string, values: Value[] = []) => tx.unsafe<R[]>(query, values))) as T;
    let release!: () => void;
    const previous = localQueue;
    localQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      const connection = local();
      connection.exec('BEGIN IMMEDIATE');
      try {
        const result = await run(async <R extends Row>(query: string, values: Value[] = []) => localRows<R>(query, values));
        connection.exec('COMMIT');
        return result;
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    } finally { release(); }
  } catch (error) {
    if (error instanceof TransactionConflict) throw error;
    throw new AccountStorageUnavailable();
  }
}

export async function writeAccountState(id: string, revision: number, payload: string, receipt?: Receipt, extra?: (query: AccountQuery) => Promise<void>, adminId?: string) {
  const values = [payload, id, revision, ...(adminId ? [adminId] : [])];
  const statement = adminId ? update.replace('RETURNING id', `AND EXISTS (
    SELECT 1 FROM bfit_member.admin_users u WHERE u.id = $4 AND u.status = 'active' AND (u.role = 'owner' OR EXISTS (
      SELECT 1 FROM bfit_member.admin_assignments a WHERE a.admin_id = u.id AND a.member_id = $2
    ))
  ) RETURNING id`) : update;
  if (!receipt && !extra) return Boolean((await accountRows(statement, values)).length);
  return accountTransaction(async query => {
    if (!(await query(statement, values)).length) return false;
    if (receipt) await query(audit, [id, receipt.requestId, receipt.fingerprint, receipt.action, Date.now()]);
    if (extra) await extra(query);
    return true;
  });
}
