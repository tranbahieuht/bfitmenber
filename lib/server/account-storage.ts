import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';

type Value = string | number;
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
  const change = 'UPDATE bfit_member.members SET salt = $1, verifier = $2 WHERE id = $3 RETURNING id';
  const revoke = 'DELETE FROM bfit_member.sessions WHERE member_id = $1';
  const parameters = [digest, Date.now()];
  try {
    const db = remote();
    if (db) return await db.begin(async tx => {
      const [token] = await tx.unsafe<{ member_id: string }[]>(claim, parameters);
      if (!token) return false;
      const updated = await tx.unsafe(change, [salt, verifier, token.member_id]);
      await tx.unsafe(revoke, [token.member_id]);
      return updated.length === 1;
    });
    const connection = local();
    connection.exec('BEGIN IMMEDIATE');
    try {
      const [token] = localRows<{ member_id: string }>(claim, parameters);
      const updated = token ? localRows(change, [salt, verifier, token.member_id]) : [];
      if (token) localRows(revoke, [token.member_id]);
      connection.exec('COMMIT');
      return updated.length === 1;
    } catch (error) {
      connection.exec('ROLLBACK');
      throw error;
    }
  } catch { throw new AccountStorageUnavailable(); }
}

export async function accountRows<T extends Record<string, unknown>>(query: string, values: Value[] = []): Promise<T[]> {
  try {
    const db = remote();
    return db ? await db.unsafe<T[]>(query, values) : localRows<T>(query, values);
  } catch { throw new AccountStorageUnavailable(); }
}

export async function writeAccountState(id: string, revision: number, payload: string, receipt?: Receipt) {
  const values = [payload, id, revision];
  if (!receipt) return Boolean((await accountRows(update, values)).length);
  const auditValues = [id, receipt.requestId, receipt.fingerprint, receipt.action, Date.now()];
  try {
    const db = remote();
    if (db) return await db.begin(async transaction => {
      const applied = Boolean((await transaction.unsafe(update, values)).length);
      if (applied) await transaction.unsafe(audit, auditValues);
      return applied;
    });
    const connection = local();
    connection.exec('BEGIN IMMEDIATE');
    try {
      const applied = Boolean(localRows(update, values).length);
      if (applied) localRows(audit, auditValues);
      connection.exec('COMMIT');
      return applied;
    } catch (error) {
      connection.exec('ROLLBACK');
      throw error;
    }
  } catch { throw new AccountStorageUnavailable(); }
}
