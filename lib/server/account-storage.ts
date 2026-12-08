import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

type Value = string | number | Buffer | null;
type Row = Record<string, unknown>;
export type AccountQuery = <T extends Row = Row>(query: string, values?: Value[]) => Promise<T[]>;
export interface Receipt { action: string; requestId: string; fingerprint: string }

export class AccountStorageUnavailable extends Error {}

const update = 'UPDATE bfit_member.members SET state = $1, revision = revision + 1 WHERE id = $2 AND revision = $3 RETURNING id';
const audit = 'INSERT INTO bfit_member.member_action_receipts (member_id, request_id, fingerprint, action, at) VALUES ($1,$2,$3,$4,$5)';

let sqlite: DatabaseSync | undefined;
let sql: ReturnType<typeof postgres> | undefined;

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

function remote() {
  const url = process.env.BFIT_POSTGRES_URL || (process.env.VERCEL === '1' ? process.env.DATABASE_URL : undefined);
  if (url && !sql) sql = postgres(url, { prepare: false, max: 3, max_pipeline: 1, idle_timeout: 20, connect_timeout: 8 });
  return sql;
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
    const db = remote();
    if (db) return await db.unsafe<T[]>(query, values);
    await localQueue;
    return localRows<T>(query, values);
  } catch { throw new AccountStorageUnavailable(); }
}

export class TransactionConflict extends Error {}

// SQLite stays synchronous within a transaction. The queue prevents other
// local requests from borrowing the connection during callbacks that await.
let localQueue = Promise.resolve();

export async function accountTransaction<T>(run: (query: AccountQuery) => Promise<T>): Promise<T> {
  try {
    const db = remote();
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

export async function writeAccountState(id: string, revision: number, payload: string, receipt?: Receipt, extra?: (query: AccountQuery) => Promise<void>) {
  const values = [payload, id, revision];
  if (!receipt && !extra) return Boolean((await accountRows(update, values)).length);
  return accountTransaction(async query => {
    if (!(await query(update, values)).length) return false;
    if (receipt) await query(audit, [id, receipt.requestId, receipt.fingerprint, receipt.action, Date.now()]);
    if (extra) await extra(query);
    return true;
  });
}
