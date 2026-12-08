import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { NextRequest } from 'next/server';
import { initialMember, type MemberAccount, type MemberState } from '../member-data';

export const cookieName = 'bfit_session';
export const sessionSeconds = 7 * 24 * 60 * 60;
let sqlite: DatabaseSync | undefined;

function db() {
  if (sqlite) return sqlite;
  const dir = process.env.BFIT_DATA_DIR || join(process.cwd(), '.bfit');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(join(dir, 'members.sqlite'));
  connection.exec(`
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
  const version = Number(connection.prepare('PRAGMA user_version').get()?.user_version ?? 0);
  if (version === 0) {
    connection.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS member_action_receipts (
        member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        action TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (member_id, request_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS receipts_at ON member_action_receipts(at);
      CREATE INDEX IF NOT EXISTS sessions_member ON sessions(member_id);
      PRAGMA user_version = 1;
      COMMIT;
    `);
  }
  sqlite = connection;
  return connection;
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function allowAuthAttempt(email: string) {
  const connection = db();
  const now = Date.now();
  connection.prepare('DELETE FROM auth_attempts WHERE until <= ?').run(now);
  const update = connection.prepare(`
    INSERT INTO auth_attempts (identifier, count, until) VALUES (?, 1, ?)
    ON CONFLICT(identifier) DO UPDATE SET count = count + 1 WHERE count < ?
  `);
  const until = now + 10 * 60_000;
  if (!update.run('all', until, 120).changes) return false;
  return Boolean(update.run(`account:${digest(email)}`, until, 8).changes);
}

export async function createMember(email: string, password: string, name: string) {
  const id = randomUUID();
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(password, salt)).toString('hex');
  const state = { ...initialMember, name, sample: false as const };
  const inserted = db().prepare('INSERT OR IGNORE INTO members (id, email, salt, verifier, state) VALUES (?, ?, ?, ?, ?)')
    .run(id, email, salt, verifier, JSON.stringify(state));
  return inserted.changes ? id : undefined;
}

export async function verifyMember(email: string, password: string) {
  const row = db().prepare('SELECT id, salt, verifier FROM members WHERE email = ?').get(email) as { id: string; salt: string; verifier: string } | undefined;
  const calculated = await derive(password, row?.salt ?? '00000000000000000000000000000000');
  const expected = Buffer.from(row?.verifier ?? '00'.repeat(32), 'hex');
  return timingSafeEqual(calculated, expected) ? row?.id : undefined;
}

export function startSession(id: string) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db().prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
  db().prepare('INSERT INTO sessions (digest, member_id, expires) VALUES (?, ?, ?)').run(digest(token), id, now + sessionSeconds * 1000);
  return token;
}

export function endSession(token?: string) {
  if (token) db().prepare('DELETE FROM sessions WHERE digest = ?').run(digest(token));
}

export function findAccount(token?: string): MemberAccount | undefined {
  if (!token || token.length !== 43) return undefined;
  const row = db().prepare(`
    SELECT m.id, m.email, m.state, m.revision FROM members m
    JOIN sessions s ON s.member_id = m.id WHERE s.digest = ? AND s.expires > ?
  `).get(digest(token), Date.now()) as { id: string; email: string; state: string; revision: number } | undefined;
  const configured = process.env.BFIT_BANA_URL || process.env.BFIT_OPENAI_API_KEY && process.env.BFIT_OPENAI_MODEL;
  return row ? { ...row, state: JSON.parse(row.state), banaMode: configured ? 'adapter' : 'rules' } : undefined;
}

export interface ActionReceipt {
  action: string;
  requestId: string;
  fingerprint: string;
}

export function actionFingerprint(input: unknown) {
  return digest(JSON.stringify(input));
}

export function receiptFor(member: string, request: string) {
  return db().prepare('SELECT fingerprint FROM member_action_receipts WHERE member_id = ? AND request_id = ?')
    .get(member, request) as { fingerprint: string } | undefined;
}

export function saveState(account: MemberAccount, expected: number, state: MemberState, receipt?: ActionReceipt) {
  const connection = db();
  const payload = JSON.stringify(state);
  const update = () => Boolean(connection.prepare('UPDATE members SET state = ?, revision = revision + 1 WHERE id = ? AND revision = ?')
    .run(payload, account.id, expected).changes);
  if (!receipt) return update();
  connection.exec('BEGIN IMMEDIATE');
  try {
    const applied = update();
    if (applied) {
      connection.prepare('INSERT INTO member_action_receipts (member_id, request_id, fingerprint, action, at) VALUES (?, ?, ?, ?, ?)')
        .run(account.id, receipt.requestId, receipt.fingerprint, receipt.action, Date.now());
    }
    connection.exec('COMMIT');
    return applied;
  } catch (error) {
    connection.exec('ROLLBACK');
    throw error;
  }
}

export function allowAccountAction(member: string, scope: 'chat' | 'life', limit: number) {
  const connection = db();
  const now = Date.now();
  connection.prepare('DELETE FROM auth_attempts WHERE until <= ?').run(now);
  return Boolean(connection.prepare(`
    INSERT INTO auth_attempts (identifier, count, until) VALUES (?, 1, ?)
    ON CONFLICT(identifier) DO UPDATE SET count = count + 1 WHERE count < ?
  `).run(`${scope}:${member}`, now + 60_000, limit).changes);
}

export function removeAccount(account: MemberAccount, token: string) {
  return Boolean(db().prepare(`DELETE FROM members WHERE id = ? AND EXISTS
    (SELECT 1 FROM sessions WHERE member_id = ? AND digest = ? AND expires > ?)`)
    .run(account.id, account.id, digest(token), Date.now()).changes);
}

export function authorizedOrigin(request: NextRequest) {
  const origin = process.env.BFIT_APP_ORIGIN || request.nextUrl.origin;
  const target = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  return (target.protocol === 'https:' || local) && request.headers.get('origin') === target.origin;
}
