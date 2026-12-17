import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { initialMember, type MemberAccount, type MemberState } from '../member-data';
import { accountRows, accountTransaction, redeemPasswordReset, writeAccountState, type Receipt } from './account-storage';
import { changedProgramDays, snapshotDays, stampLocks } from '../coach';
import { anonymizeMemberLogs, writeLog, writeVersion, type LogEntry, type VersionEntry } from './audit';
import { blockedAccess, parseIdentifier } from './identity';
import { writeSummary } from './member-summary';

export const cookieName = 'bfit_session';
export const sessionSeconds = 7 * 24 * 60 * 60;

export function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function limit(identifier: string, maximum: number, interval: number) {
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
  const inserted = await accountTransaction(async query => {
    const rows = await query('INSERT INTO bfit_member.members (id, email, salt, verifier, state) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING id',
      [id, email, salt, verifier, JSON.stringify(state)]);
    if (rows.length) {
      await query(`INSERT INTO bfit_member.member_access (member_id, status, created_at, updated_at) VALUES ($1,'active',$2,$2)`, [id, Date.now()]);
      await writeSummary(query, id, state);
    }
    return rows.length > 0;
  });
  return inserted ? { id, verifier } : undefined;
}

// Accepts an email or a username. Locked accounts, and test accounts outside an
// enabled test environment, never verify. Timing is the same for unknown accounts.
export async function verifyMember(identifier: string, password: string) {
  const parsed = parseIdentifier(identifier);
  const column = parsed?.kind === 'username' ? 'm.username' : 'm.email';
  const [row] = parsed ? await accountRows<{ id: string; salt: string; verifier: string }>(
    `SELECT m.id, m.salt, m.verifier FROM bfit_member.members m WHERE ${column} = $1
     AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = m.id AND ${blockedAccess()})`, [parsed.value]) : [];
  const calculated = await derive(password, row?.salt ?? '0'.repeat(32));
  const expected = Buffer.from(row?.verifier ?? '00'.repeat(32), 'hex');
  return expected.length === calculated.length && timingSafeEqual(calculated, expected) && row
    ? { id: row.id, verifier: row.verifier } : undefined;
}

export async function startSession(member: { id: string; verifier: string }) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  return accountTransaction(async query => {
    await query('DELETE FROM bfit_member.sessions WHERE expires <= $1', [now]);
    const [verified] = await query<{ state: string }>(`SELECT m.state FROM bfit_member.members m WHERE m.id = $1 AND m.verifier = $2
      AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = m.id AND ${blockedAccess()}) FOR UPDATE OF m`, [member.id, member.verifier]);
    if (!verified) return undefined;
    await query('INSERT INTO bfit_member.sessions (digest, member_id, expires) VALUES ($1,$2,$3)', [digest(token), member.id, now + sessionSeconds * 1000]);
    await writeSummary(query, member.id, { ...initialMember, ...JSON.parse(verified.state) });
    return token;
  });
}

export async function allowResetAttempt(action: 'request' | 'redeem', key: string) {
  const interval = 15 * 60_000;
  return await limit(`reset-${action}:total`, 100, interval) && await limit(`reset-${action}:${digest(key)}`, action === 'request' ? 3 : 5, interval);
}

export async function issuePasswordReset(email: string, minutes = 30) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await accountRows('DELETE FROM bfit_member.password_resets WHERE expires <= $1', [now]);
  const rows = await accountRows(`INSERT INTO bfit_member.password_resets (member_id, digest, expires)
    SELECT m.id, $2, $3 FROM bfit_member.members m WHERE m.email = $1
      AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = m.id AND a.status = 'locked')
    ON CONFLICT(member_id) DO UPDATE SET digest = excluded.digest, expires = excluded.expires
    RETURNING member_id`, [email, digest(token), now + minutes * 60_000]);
  return rows.length ? token : undefined;
}

export async function resetMemberPassword(token: string, password: string) {
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(password, salt)).toString('hex');
  return redeemPasswordReset(digest(token), salt, verifier);
}

export async function endSession(token?: string) {
  if (token?.length === 43) await accountRows('DELETE FROM bfit_member.sessions WHERE digest = $1', [digest(token)]);
}

export async function findAccount(token?: string): Promise<MemberAccount | undefined> {
  if (!token || token.length !== 43) return undefined;
  const [row] = await accountRows<{ id: string; email: string; state: string; revision: number }>(
    `SELECT m.id, m.email, m.state, m.revision FROM bfit_member.members m
     JOIN bfit_member.sessions s ON s.member_id = m.id WHERE s.digest = $1 AND s.expires > $2
     AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = m.id AND ${blockedAccess()})`, [digest(token), Date.now()]);
  const configured = process.env.BFIT_BANA_URL || process.env.BFIT_OPENAI_API_KEY && process.env.BFIT_OPENAI_MODEL;
  // Expired coach locks are released whenever the account is loaded.
  return row ? { ...row, state: stampLocks({ ...initialMember, ...JSON.parse(row.state), sample: false }, Date.now()), banaMode: configured ? 'adapter' : 'rules' } : undefined;
}

export function actionFingerprint(input: unknown) {
  return digest(JSON.stringify(input));
}

export async function receiptFor(member: string, request: string) {
  const [row] = await accountRows<{ fingerprint: string }>(
    'SELECT fingerprint FROM bfit_member.member_action_receipts WHERE member_id = $1 AND request_id = $2', [member, request]);
  return row;
}

export interface StateEffects {
  logs?: LogEntry[];
  version?: VersionEntry;
  // Admin writes do not count as member activity.
  admin?: boolean;
  adminId?: string;
  actor?: string;
}

// The single write path for Member state. The summary index, operational log and
// programme version are written in the same transaction as the state revision.
export function saveState(account: Pick<MemberAccount, 'id' | 'state'>, expected: number, state: MemberState, receipt?: Receipt, effects: StateEffects = {}) {
  const days = effects.version ? [] : changedProgramDays(account.state, state);
  const log = effects.logs?.find(entry => entry.outcome === 'ok');
  const source = effects.admin ? 'ADMIN' : log?.source ?? (receipt?.action === 'bana.chat' ? 'BANA' : 'MEMBER');
  const version = effects.version ?? (days.length ? {
    actor: effects.actor ?? log?.actor ?? (source === 'BANA' ? 'BANA' : account.id),
    source, reason: log?.summary ?? (source === 'BANA' ? 'BANA điều chỉnh lịch.' : 'Cập nhật lịch và hoạt động từ hồ sơ thành viên.'),
    before: snapshotDays(account.state, days), after: snapshotDays(state, days),
  } : undefined);
  return writeAccountState(account.id, expected, JSON.stringify(state), receipt, async query => {
    await writeSummary(query, account.id, state, !effects.admin);
    for (const entry of effects.logs ?? []) await writeLog(query, { memberId: account.id, ...entry });
    if (version) await writeVersion(query, account.id, version);
  }, effects.adminId);
}

export async function changeMemberEmail(memberId: string, email: string) {
  const rows = await accountRows('UPDATE bfit_member.members SET email = $1 WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM bfit_member.members WHERE email = $1) RETURNING id', [email, memberId]);
  return rows.length > 0;
}

export function allowAccountAction(member: string, scope: 'chat' | 'life' | 'photo', maximum: number) {
  return limit(`${scope}:${member}`, maximum, 60_000);
}

export async function removeAccount(account: MemberAccount, token: string, verifier: string) {
  return accountTransaction(async query => {
    const rows = await query(`SELECT m.id FROM bfit_member.members m WHERE m.id = $1 AND m.verifier = $4 AND EXISTS
      (SELECT 1 FROM bfit_member.sessions WHERE member_id = $1 AND digest = $2 AND expires > $3) FOR UPDATE OF m`,
    [account.id, digest(token), Date.now(), verifier]);
    if (!rows.length) return false;
    await anonymizeMemberLogs(query, account.id);
    await query('DELETE FROM bfit_member.members WHERE id = $1', [account.id]);
    return true;
  });
}

export function authorizedOrigin(request: NextRequest) {
  const origin = process.env.BFIT_APP_ORIGIN || request.nextUrl.origin;
  const target = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  return (target.protocol === 'https:' || local) && request.headers.get('origin') === target.origin;
}
