import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { accountRows, accountTransaction } from './account-storage';
import { derive, digest, limit } from './accounts';
import { parseIdentifier } from './identity';

export const adminCookie = 'bfit_admin';
export const adminSessionSeconds = 12 * 60 * 60;

export type AdminRole = 'owner' | 'coach';
// `owner` is the super_admin role: every member, coach management, deletion and BANA intervention.
// `email` holds the admin's display identity: the username when one is set.
export interface Admin { id: string; email: string; role: AdminRole }
type VerifiedAdmin = Admin & { verifier: string; method: 'password' | 'totp' };

const passwordOnlyPrefix = 'admin-password-only:';
const passwordOnly = !process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'production' ? `m.role = 'owner' AND EXISTS (
  SELECT 1 FROM bfit_member.app_keys k WHERE k.name = '${passwordOnlyPrefix}' || m.id AND k.value = 'enabled'
)` : 'false';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function fromBase32(text: string) {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error('Invalid secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// RFC 6238 time-based one-time password (SHA-1, 30 seconds, 6 digits).
export function totp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  const code = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

export function currentStep(now = Date.now()) {
  return Math.floor(now / 30_000);
}

function matchingStep(secret: string, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return undefined;
  const step = currentStep(now);
  for (const candidate of [step - 1, step, step + 1]) {
    const expected = Buffer.from(totp(secret, candidate));
    if (timingSafeEqual(expected, Buffer.from(code))) return candidate;
  }
  return undefined;
}

export function provisioningUri(email: string, secret: string) {
  return `otpauth://totp/${encodeURIComponent(`BFit Admin:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('BFit Admin')}&period=30&digits=6`;
}

export async function createAdmin(email: string, password: string, role: AdminRole, username?: string) {
  const id = randomUUID();
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(password, salt)).toString('hex');
  const secret = base32(randomBytes(20));
  const label = username ?? email.toLowerCase();
  const rows = await accountRows(`INSERT INTO bfit_member.admin_users (id, email, username, role, salt, verifier, mfa, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`, [id, email.toLowerCase(), username ?? null, role, salt, verifier, secret, Date.now()]);
  return rows.length ? { id, secret, uri: provisioningUri(label, secret) } : undefined;
}

// Replaces the password and the TOTP secret, and ends every session of that admin.
// Used by the bootstrap script when the owner has lost access.
export async function resetAdminCredentials(id: string, password: string) {
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(password, salt)).toString('hex');
  const secret = base32(randomBytes(20));
  return accountTransaction(async query => {
    const rows = await query<{ email: string; username: string | null }>(`UPDATE bfit_member.admin_users SET salt = $1, verifier = $2, mfa = $3, last_step = 0,
      status = 'active' WHERE id = $4 RETURNING email, username`, [salt, verifier, secret, id]);
    await query('DELETE FROM bfit_member.admin_sessions WHERE admin_id = $1', [id]);
    if (rows.length) await query('DELETE FROM bfit_member.app_keys WHERE name = $1', [passwordOnlyPrefix + id]);
    return rows[0] ? { secret, uri: provisioningUri(rows[0].username ?? rows[0].email, secret) } : undefined;
  });
}

export async function allowAdminAttempt(email: string) {
  const interval = 15 * 60_000;
  return await limit('admin-login:all', 60, interval) && await limit(`admin-login:${digest(email.toLowerCase())}`, 6, interval);
}

// `email` may be the admin's email or username.
export async function verifyAdmin(email: string, password: string, code?: string): Promise<VerifiedAdmin | 'mfa-required' | undefined> {
  const identifier = parseIdentifier(email);
  const column = identifier?.kind === 'username' ? 'm.username' : 'm.email';
  const [row] = identifier ? await accountRows<{ id: string; email: string; role: AdminRole; salt: string; verifier: string; mfa: string; status: string; password_only: boolean | number }>(
    `SELECT m.id, COALESCE(m.username, m.email) AS email, m.role, m.salt, m.verifier, m.mfa, m.status,
      ${passwordOnly} AS password_only FROM bfit_member.admin_users m WHERE ${column} = $1`, [identifier.value]) : [];
  const calculated = await derive(password, row?.salt ?? '0'.repeat(32));
  const expected = Buffer.from(row?.verifier ?? '00'.repeat(32), 'hex');
  if (!row || row.status !== 'active' || expected.length !== calculated.length || !timingSafeEqual(expected, calculated)) return undefined;
  const identity = { id: row.id, email: row.email, role: row.role, verifier: row.verifier };
  if (row.password_only) return { ...identity, method: 'password' };
  if (code === undefined) return 'mfa-required';
  const step = matchingStep(row.mfa, code);
  if (step === undefined) return undefined;
  // Each code is accepted once.
  const claimed = await accountRows(`UPDATE bfit_member.admin_users SET last_step = $1
    WHERE id = $2 AND last_step < $1 AND verifier = $3 AND status = 'active' RETURNING id`, [step, row.id, row.verifier]);
  return claimed.length ? { ...identity, method: 'totp' } : undefined;
}

export async function startAdminSession(admin: VerifiedAdmin) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await accountRows('DELETE FROM bfit_member.admin_sessions WHERE expires <= $1', [now]);
  const sessions = await accountRows(`INSERT INTO bfit_member.admin_sessions (digest, admin_id, expires)
    SELECT $1, verified.id, $2 FROM (
      SELECT m.id FROM bfit_member.admin_users m WHERE m.id = $3 AND m.verifier = $4 AND m.status = 'active'
        AND ($5 = 'totp' OR (${passwordOnly})) FOR UPDATE OF m
    ) verified RETURNING digest`, [digest(token), now + adminSessionSeconds * 1000, admin.id, admin.verifier, admin.method]);
  return sessions.length ? token : undefined;
}

export async function endAdminSession(token?: string) {
  if (token?.length === 43) await accountRows('DELETE FROM bfit_member.admin_sessions WHERE digest = $1', [digest(token)]);
}

export async function findAdmin(token?: string): Promise<Admin | undefined> {
  if (!token || token.length !== 43) return undefined;
  const [row] = await accountRows<{ id: string; email: string; role: AdminRole }>(
    `SELECT u.id, COALESCE(u.username, u.email) AS email, u.role FROM bfit_member.admin_users u JOIN bfit_member.admin_sessions s ON s.admin_id = u.id
     WHERE s.digest = $1 AND s.expires > $2 AND u.status = 'active'`, [digest(token), Date.now()]);
  // SQLite returns null-prototype rows, which cannot cross a Server Component boundary.
  return row && { id: row.id, email: row.email, role: row.role };
}

export function adminFromRequest(request: NextRequest) {
  return findAdmin(request.cookies.get(adminCookie)?.value);
}

export async function canAccessMember(admin: Admin, memberId: string) {
  if (admin.role === 'owner') return (await accountRows('SELECT id FROM bfit_member.members WHERE id = $1', [memberId])).length > 0;
  return (await accountRows('SELECT member_id FROM bfit_member.admin_assignments WHERE admin_id = $1 AND member_id = $2', [admin.id, memberId])).length > 0;
}

export async function assignedMembers(admin: Admin) {
  if (admin.role === 'owner') return undefined;
  return (await accountRows<{ member_id: string }>('SELECT member_id FROM bfit_member.admin_assignments WHERE admin_id = $1', [admin.id]))
    .map(row => row.member_id);
}

export async function changeAdminPassword(admin: Admin, current: string, next: string) {
  const [row] = await accountRows<{ salt: string; verifier: string }>('SELECT salt, verifier FROM bfit_member.admin_users WHERE id = $1', [admin.id]);
  if (!row) return false;
  const calculated = await derive(current, row.salt);
  if (!timingSafeEqual(calculated, Buffer.from(row.verifier, 'hex'))) return false;
  const salt = randomBytes(16).toString('hex');
  const verifier = (await derive(next, salt)).toString('hex');
  return accountTransaction(async query => {
    await query('UPDATE bfit_member.admin_users SET salt = $1, verifier = $2 WHERE id = $3', [salt, verifier, admin.id]);
    await query('DELETE FROM bfit_member.admin_sessions WHERE admin_id = $1', [admin.id]);
    return true;
  });
}

export async function listAdmins() {
  const rows = await accountRows<{ id: string; email: string; role: AdminRole; status: string; created_at: number | string; members: number | string }>(
    `SELECT u.id, COALESCE(u.username, u.email) AS email, u.role, u.status, u.created_at, (SELECT COUNT(*) FROM bfit_member.admin_assignments a WHERE a.admin_id = u.id) AS members
     FROM bfit_member.admin_users u ORDER BY u.created_at`);
  return rows.map(row => ({ ...row, created_at: Number(row.created_at), members: Number(row.members) }));
}

export async function setAdminStatus(id: string, status: 'active' | 'disabled') {
  return accountTransaction(async query => {
    const rows = await query(`UPDATE bfit_member.admin_users SET status = $1 WHERE id = $2 AND role = 'coach' RETURNING id`, [status, id]);
    if (status === 'disabled') await query('DELETE FROM bfit_member.admin_sessions WHERE admin_id = $1', [id]);
    return rows.length > 0;
  });
}

export async function setAssignment(adminId: string, memberId: string, assigned: boolean) {
  if (assigned) {
    await accountRows('INSERT INTO bfit_member.admin_assignments (admin_id, member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [adminId, memberId]);
  } else {
    await accountRows('DELETE FROM bfit_member.admin_assignments WHERE admin_id = $1 AND member_id = $2', [adminId, memberId]);
  }
}

export async function memberAssignments(memberId: string) {
  return (await accountRows<{ admin_id: string }>('SELECT admin_id FROM bfit_member.admin_assignments WHERE member_id = $1', [memberId])).map(row => row.admin_id);
}
