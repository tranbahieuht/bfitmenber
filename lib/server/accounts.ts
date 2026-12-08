import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { initialMember, type MemberAccount, type MemberState } from '../member-data';
import { accountRows, writeAccountState, type Receipt } from './account-storage';

export const cookieName = 'bfit_session';
export const sessionSeconds = 7 * 24 * 60 * 60;

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

async function limit(identifier: string, maximum: number, interval: number) {
  const now = Date.now();
  const row = await accountRows(`INSERT INTO bfit_member.auth_attempts AS counter (identifier, count, until)
    VALUES ($1, 1, $2) ON CONFLICT(identifier) DO UPDATE SET
    count = CASE WHEN counter.until <= $3 THEN 1 ELSE counter.count + 1 END,
    until = CASE WHEN counter.until <= $3 THEN excluded.until ELSE counter.until END
    WHERE counter.until <= $3 OR counter.count < $4 RETURNING identifier`, [identifier, now + interval, now, maximum]);
  return Boolean(row.length);
}

export async function allowAuthAttempt(email: string) {
  const interval = 10 * 60_000;
  if (!await limit('all', 120, interval)) return false;
  return limit(`account:${digest(email)}`, 8, interval);
}

export async function createMember(email: string, password: string, name: string) {
  const id = randomUUID();
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(password, salt)).toString('hex');
  const state = { ...initialMember, name, sample: false as const };
  const inserted = await accountRows('INSERT INTO bfit_member.members (id, email, salt, verifier, state) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING id',
    [id, email, salt, verifier, JSON.stringify(state)]);
  return inserted.length ? id : undefined;
}

export async function verifyMember(email: string, password: string) {
  const [row] = await accountRows<{ id: string; salt: string; verifier: string }>(
    'SELECT id, salt, verifier FROM bfit_member.members WHERE email = $1', [email]);
  const calculated = await derive(password, row?.salt ?? '0'.repeat(32));
  const expected = Buffer.from(row?.verifier ?? '00'.repeat(32), 'hex');
  return expected.length === calculated.length && timingSafeEqual(calculated, expected) ? row?.id : undefined;
}

export async function startSession(id: string) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await accountRows('DELETE FROM bfit_member.sessions WHERE expires <= $1', [now]);
  await accountRows('INSERT INTO bfit_member.sessions (digest, member_id, expires) VALUES ($1,$2,$3)', [digest(token), id, now + sessionSeconds * 1000]);
  return token;
}

export async function endSession(token?: string) {
  if (token?.length === 43) await accountRows('DELETE FROM bfit_member.sessions WHERE digest = $1', [digest(token)]);
}

export async function findAccount(token?: string): Promise<MemberAccount | undefined> {
  if (!token || token.length !== 43) return undefined;
  const [row] = await accountRows<{ id: string; email: string; state: string; revision: number }>(
    `SELECT m.id, m.email, m.state, m.revision FROM bfit_member.members m
     JOIN bfit_member.sessions s ON s.member_id = m.id WHERE s.digest = $1 AND s.expires > $2`, [digest(token), Date.now()]);
  const configured = process.env.BFIT_BANA_URL || process.env.BFIT_OPENAI_API_KEY && process.env.BFIT_OPENAI_MODEL;
  return row ? { ...row, state: { ...initialMember, ...JSON.parse(row.state), sample: false }, banaMode: configured ? 'adapter' : 'rules' } : undefined;
}

export function actionFingerprint(input: unknown) {
  return digest(JSON.stringify(input));
}

export async function receiptFor(member: string, request: string) {
  const [row] = await accountRows<{ fingerprint: string }>(
    'SELECT fingerprint FROM bfit_member.member_action_receipts WHERE member_id = $1 AND request_id = $2', [member, request]);
  return row;
}

export function saveState(account: MemberAccount, expected: number, state: MemberState, receipt?: Receipt) {
  return writeAccountState(account.id, expected, JSON.stringify(state), receipt);
}

export function allowAccountAction(member: string, scope: 'chat' | 'life', maximum: number) {
  return limit(`${scope}:${member}`, maximum, 60_000);
}

export async function removeAccount(account: MemberAccount, token: string) {
  const rows = await accountRows(`DELETE FROM bfit_member.members WHERE id = $1 AND EXISTS
    (SELECT 1 FROM bfit_member.sessions WHERE member_id = $1 AND digest = $2 AND expires > $3) RETURNING id`,
    [account.id, digest(token), Date.now()]);
  return Boolean(rows.length);
}

export function authorizedOrigin(request: NextRequest) {
  const origin = process.env.BFIT_APP_ORIGIN || request.nextUrl.origin;
  const target = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  return (target.protocol === 'https:' || local) && request.headers.get('origin') === target.origin;
}
