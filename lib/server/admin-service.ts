import { randomBytes, randomUUID } from 'node:crypto';
import { bodyWeek, recordWeight } from '../body';
import { stampLocks } from '../coach';
import { initialMember, type MemberState } from '../member-data';
import { blankProfile } from '../onboarding';
import type { LifeProfile } from '../life-data';
import { accountRows, accountTransaction, type AccountQuery } from './account-storage';
import { derive, digest, issuePasswordReset, saveState, type StateEffects } from './accounts';
import type { Admin } from './admin-auth';
import { anonymizeMemberLogs, readLogs, writeLog, type LogEntry } from './audit';
import { listPhotos, signedPhotoUrl } from './body-photos';
import { deliverableEmail, placeholderEmail } from './identity';
import { directorySummary, summarize, writeSummary, type MemberSummary } from './member-summary';
import { resetLink, resetMailConfig, sendResetMail } from './reset-mail';

export type AccessStatus = 'active' | 'invited' | 'locked';

export interface MemberRow {
  id: string;
  email: string;
  username?: string;
  testAccount: boolean;
  status: AccessStatus;
  coachIds: string[];
  createdAt?: number;
  deletionRequestedAt?: number;
  summary: MemberSummary;
}

type RawMember = { id: string; email: string; username: string | null; test_account: number | string | null; status: string | null; created_at: number | string | null;
  deletion_requested_at: number | string | null; summary: string | null; state?: string };

export function directoryVersion(admin: Admin, members: MemberRow[]) {
  return digest(JSON.stringify([admin.id, admin.role, members.map(row =>
    [row.id, row.status, row.summary.shareCare, row.summary.sharePhotos, row.coachIds, row.deletionRequestedAt])]));
}

export async function listMembers(admin: Admin): Promise<MemberRow[]> {
  const scope = admin.role === 'owner' ? '' : ' WHERE EXISTS (SELECT 1 FROM bfit_member.admin_assignments x WHERE x.member_id = m.id AND x.admin_id = $1)';
  const rows = await accountRows<RawMember>(`SELECT m.id, m.email, m.username, a.test_account, a.status, a.created_at, a.deletion_requested_at, s.summary,
    CASE WHEN s.summary IS NULL OR s.summary NOT LIKE '%"scheduleIndex":%' THEN m.state END AS state
    FROM bfit_member.members m LEFT JOIN bfit_member.member_access a ON a.member_id = m.id
    LEFT JOIN bfit_member.member_summaries s ON s.member_id = m.id${scope} ORDER BY m.email`, scope ? [admin.id] : []);
  const coaches = new Map<string, string[]>();
  if (admin.role === 'owner') {
    const assignments = await accountRows<{ member_id: string; admin_id: string }>(`SELECT x.member_id, x.admin_id FROM bfit_member.admin_assignments x
      JOIN bfit_member.admin_users u ON u.id = x.admin_id WHERE u.role = 'coach' AND u.status = 'active' ORDER BY x.admin_id`);
    for (const { member_id, admin_id } of assignments) coaches.set(member_id, [...(coaches.get(member_id) ?? []), admin_id]);
  }
  const now = Date.now();
  return rows.map(row => {
    const cached = row.summary && JSON.parse(row.summary);
    const summary = row.state ? { ...summarize({ ...initialMember, ...JSON.parse(row.state) }, now), lastActive: cached?.lastActive ?? 0 } : cached;
    return {
      id: row.id, email: row.email, username: row.username ?? undefined, testAccount: Number(row.test_account ?? 0) === 1,
      coachIds: admin.role === 'owner' ? coaches.get(row.id) ?? [] : [admin.id],
      status: (row.status ?? 'active') as AccessStatus, createdAt: row.created_at === null ? undefined : Number(row.created_at),
      deletionRequestedAt: row.deletion_requested_at === null ? undefined : Number(row.deletion_requested_at),
      summary: directorySummary(summary, now, row.status === 'locked'),
    };
  });
}

export async function dashboard(admin: Admin) {
  const members = await listMembers(admin);
  const now = Date.now();
  const week = bodyWeek(new Date(now));
  const ids = admin.role === 'owner' ? undefined : members.map(member => member.id);
  const banaErrors = (await readLogs({ source: 'BANA', outcome: 'error', members: ids, limit: 200 })).filter(row => row.at > now - 7 * 86_400_000);
  const rejected = (await readLogs({ source: 'BANA', outcome: 'rejected', members: ids, limit: 200 })).filter(row => row.at > now - 7 * 86_400_000);
  return {
    total: members.length,
    active: members.filter(member => member.status === 'active' && member.summary.lastActive > now - 7 * 86_400_000).length,
    fresh: members.filter(member => (member.createdAt ?? 0) > now - 14 * 86_400_000).length,
    noCheckIn: members.filter(member => member.summary.shareCare && member.status === 'active' && (member.summary.checkInWeek ?? '') < week),
    attention: members.filter(member => member.summary.attention.length > 0),
    review: members.filter(member => member.summary.pending > 0).sort((a, b) => (a.summary.pendingSince ?? 0) - (b.summary.pendingSince ?? 0)),
    adjusting: members.filter(member => member.summary.supervised && (member.summary.locks > 0 || member.summary.mode !== 'AUTO')),
    banaErrors, rejected,
    recent: await readLogs({ members: ids, limit: 12 }),
    members,
  };
}

export interface MemberRecord { id: string; email: string; username?: string; testAccount: boolean; revision: number; state: MemberState; status: AccessStatus;
  createdAt?: number; deletionRequestedAt?: number }

export async function loadMember(id: string): Promise<MemberRecord | undefined> {
  const [row] = await accountRows<RawMember & { revision: number; state: string }>(`SELECT m.id, m.email, m.username, a.test_account, m.revision, m.state, a.status, a.created_at,
    a.deletion_requested_at FROM bfit_member.members m LEFT JOIN bfit_member.member_access a ON a.member_id = m.id WHERE m.id = $1`, [id]);
  if (!row) return undefined;
  return {
    id: row.id, email: row.email, username: row.username ?? undefined, testAccount: Number(row.test_account ?? 0) === 1,
    revision: Number(row.revision), status: (row.status ?? 'active') as AccessStatus,
    state: stampLocks({ ...initialMember, ...JSON.parse(row.state), sample: false }, Date.now()),
    createdAt: row.created_at === null ? undefined : Number(row.created_at),
    deletionRequestedAt: row.deletion_requested_at === null ? undefined : Number(row.deletion_requested_at),
  };
}

export async function memberSharing(id: string) {
  const [row] = await accountRows<{ summary: string | null; state: string | null; status: string }>(`SELECT s.summary, COALESCE(a.status, 'active') AS status,
    CASE WHEN s.summary IS NULL THEN m.state END AS state FROM bfit_member.members m
    LEFT JOIN bfit_member.member_access a ON a.member_id = m.id LEFT JOIN bfit_member.member_summaries s ON s.member_id = m.id WHERE m.id = $1`, [id]);
  if (!row) return undefined;
  if (row.status === 'locked') return { shareCare: false, sharePhotos: false, status: row.status };
  if (row.summary) {
    const summary: MemberSummary = JSON.parse(row.summary);
    return { shareCare: Boolean(summary.shareCare), sharePhotos: Boolean(summary.sharePhotos), status: row.status };
  }
  const state: MemberState = JSON.parse(row.state ?? '{}');
  return { shareCare: Boolean(state.support?.shareCare), sharePhotos: Boolean(state.body?.profile?.sharePhotos), status: row.status };
}

// What an admin client receives. Private BANA conversations, journal reflections and
// one-time decision capabilities never leave the server through the admin console.
export type AdminMemberView = Omit<MemberRecord, 'state'> & { state: Omit<MemberState, 'chats' | 'activeChats' | 'coachDraft' | 'reflections' | 'issued' | 'undo'> };

export function adminView(record: MemberRecord): AdminMemberView {
  const { name, support, profile, days, weeks, protectedTime, life, body, coach, history, checkIns } = record.state;
  const basic = { name, autoAdjust: false, days: {}, decisions: {} };
  if (record.status === 'locked' || !support?.shareCare) return { ...record, state: basic };
  const careWeeks = weeks && Object.fromEntries(Object.entries(weeks).map(([day, { start, days, createdAt, overview }]) => [day, {
    start, days, createdAt, overview: overview && { ...overview, insight: overview.changes || overview.focus },
  }]));
  const careCoach = coach && { ...coach, proposals: coach.proposals.map(({ id, at, week, trigger, status, summary, days, issues, decidedAt, decidedBy }) =>
    ({ id, at, week, trigger, status, summary, days, issues, decidedAt, decidedBy })) };
  return { ...record, state: { ...basic, support, profile, days, weeks: careWeeks, protectedTime, body, coach: careCoach, checkIns,
    history: history?.map(({ at, undone, proposal }) => ({ at, undone, proposal: { ...proposal, basis: '' } })),
    life: life && { profile: life.profile, tasks: life.tasks, checkIns: life.checkIns, feedback: life.feedback, movementHolds: life.movementHolds,
      deferred: life.deferred } } };
}

export async function memberVersions(id: string) {
  const rows = await accountRows<{ id: string; revision: number | string; actor: string; source: string; reason: string; at: number | string }>(
    'SELECT id, revision, actor, source, reason, at FROM bfit_member.program_versions WHERE member_id = $1 ORDER BY revision DESC LIMIT 60', [id]);
  return rows.map(row => ({ ...row, revision: Number(row.revision), at: Number(row.at) }));
}

export async function readVersion(memberId: string, versionId: string) {
  const [row] = await accountRows<{ revision: number | string; before_state: string; after_state: string }>(
    'SELECT revision, before_state, after_state FROM bfit_member.program_versions WHERE member_id = $1 AND id = $2', [memberId, versionId]);
  return row && { revision: Number(row.revision), before: JSON.parse(row.before_state), after: JSON.parse(row.after_state) };
}

// Photos are listed for a coach only after the member has agreed to share them.
export async function sharedPhotos(record: MemberRecord) {
  if (record.status === 'locked' || !record.state.body?.profile?.sharePhotos) return [];
  const photos = await listPhotos(record.id);
  return Promise.all(photos.map(async photo => ({ ...photo, url: await signedPhotoUrl(photo.id) })));
}

export async function memberDetail(record: MemberRecord) {
  const member = adminView(record);
  return { member, versions: member.state.support?.shareCare ? await memberVersions(record.id) : [], photos: await sharedPhotos(record),
    sharePhotos: record.status !== 'locked' && Boolean(record.state.body?.profile?.sharePhotos) };
}

export async function adminWrite(admin: Admin, record: MemberRecord, expected: number, state: MemberState, effects: Omit<StateEffects, 'admin' | 'adminId'>) {
  return saveState(record, expected, state, undefined, { ...effects, admin: true, adminId: admin.id, actor: admin.email,
    logs: (effects.logs ?? []).map(entry => ({ ...entry, actor: entry.source === 'ADMIN' ? admin.email : entry.actor })) });
}

export interface NewMember { email?: string; username?: string; name: string; goal?: string; occupation?: string; heightCm?: number; weightKg?: number; limits?: string }

export async function createManagedMember(admin: Admin, input: NewMember, password?: string) {
  const id = randomUUID();
  // Username-only accounts keep an undeliverable address until the member adds an email.
  const email = input.email ?? placeholderEmail(input.username!, 'member');
  const salt = randomBytes(16).toString('hex');
  const verifier = (password === undefined ? randomBytes(32) : await derive(password, salt)).toString('hex');
  const status = password === undefined ? 'invited' : 'active';
  const now = Date.now();
  const life: LifeProfile = Object.fromEntries(Object.entries({ occupation: input.occupation, heightCm: input.heightCm,
    movementLimits: input.limits }).filter(([, value]) => value !== undefined && value !== ''));
  let state: MemberState = { ...initialMember, name: input.name, sample: false,
    ...(input.goal ? { profile: { ...blankProfile, goal: input.goal, limits: input.limits ?? '' } } : {}),
    ...(Object.keys(life).length ? { life: { profile: life } } : {}) };
  if (input.weightKg) state = recordWeight(state, input.weightKg, now);
  const created = await accountTransaction(async query => {
    const rows = await query('INSERT INTO bfit_member.members (id, email, username, salt, verifier, state) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id',
      [id, email, input.username ?? null, salt, verifier, JSON.stringify(state)]);
    if (!rows.length) return false;
    await query('INSERT INTO bfit_member.member_access (member_id, status, created_at, created_by, updated_at) VALUES ($1,$2,$3,$4,$3)', [id, status, now, admin.email]);
    await writeSummary(query, id, state, false);
    if (admin.role === 'coach') await query('INSERT INTO bfit_member.admin_assignments (admin_id, member_id) VALUES ($1,$2)', [admin.id, id]);
    await writeLog(query, { memberId: id, actor: admin.email, source: 'ADMIN', event: 'member.create', outcome: 'ok',
      summary: status === 'active' ? 'Tạo tài khoản có thể đăng nhập ngay.' : 'Tạo tài khoản chờ kích hoạt.' });
    return true;
  });
  if (!created) return undefined;
  if (status === 'active') return { id, status };
  return { id, status, ...await sendInvitation(email) };
}

export async function sendInvitation(email: string) {
  const token = await issuePasswordReset(email, 7 * 24 * 60);
  if (!token) return { delivered: false };
  const config = resetMailConfig();
  if (config && deliverableEmail(email) && await sendResetMail(config, email, token, 'invite')) return { delivered: true };
  // Without a mail provider the link is shown once to the admin to deliver privately.
  const origin = process.env.BFIT_APP_ORIGIN;
  return { delivered: false, link: origin ? resetLink(origin, token) : `#dat-lai-mat-khau?ma=${token}` };
}

// Mails a reset link when possible. Otherwise (no mail provider, or a username-only
// account) the single-use link is returned once for the admin to hand over privately.
// The admin never sees or sets the password itself.
export async function sendPasswordReset(email: string): Promise<{ delivered: boolean; link?: string } | undefined> {
  const token = await issuePasswordReset(email, 60);
  if (!token) return undefined;
  const config = resetMailConfig();
  if (config && deliverableEmail(email) && await sendResetMail(config, email, token)) return { delivered: true };
  const origin = process.env.BFIT_APP_ORIGIN;
  return { delivered: false, link: origin ? resetLink(origin, token) : `#dat-lai-mat-khau?ma=${token}` };
}

// Account lifecycle changes use the same row lock as sign-in and account removal.
async function claimMember(query: AccountQuery, admin: Admin, id: string) {
  const rows = await query(`SELECT m.id FROM bfit_member.members m JOIN bfit_member.admin_users u ON u.id = $2
    WHERE m.id = $1 AND u.status = 'active' AND u.role = $3 AND (u.role = 'owner' OR EXISTS
      (SELECT 1 FROM bfit_member.admin_assignments a WHERE a.admin_id = u.id AND a.member_id = m.id))
    FOR UPDATE OF m`, [id, admin.id, admin.role]);
  return Boolean(rows.length);
}

export async function setAccess(admin: Admin, id: string, status: 'active' | 'locked') {
  return accountTransaction(async query => {
    if (!await claimMember(query, admin, id)) return false;
    const now = Date.now();
    await query(`INSERT INTO bfit_member.member_access (member_id, status, created_at, updated_at) VALUES ($1,$2,$3,$3)
      ON CONFLICT(member_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`, [id, status, now]);
    if (status === 'locked') {
      await query('DELETE FROM bfit_member.sessions WHERE member_id = $1', [id]);
      await query('DELETE FROM bfit_member.password_resets WHERE member_id = $1', [id]);
    }
    await writeLog(query, { memberId: id, actor: admin.email, source: 'ADMIN', event: status === 'locked' ? 'member.lock' : 'member.unlock',
      outcome: 'ok', summary: status === 'locked' ? 'Tạm khóa tài khoản và kết thúc các phiên đăng nhập.' : 'Kích hoạt lại tài khoản.' });
    return true;
  });
}

export async function markDeletion(admin: Admin, id: string, requested: boolean) {
  const now = Date.now();
  return accountTransaction(async query => {
    if (!await claimMember(query, admin, id)) return false;
    await query(`INSERT INTO bfit_member.member_access (member_id, status, created_at, updated_at, deletion_requested_at) VALUES ($1,'active',$2,$2,$3)
      ON CONFLICT(member_id) DO UPDATE SET deletion_requested_at = excluded.deletion_requested_at, updated_at = $2`, [id, now, requested ? now : null]);
    await writeLog(query, { memberId: id, actor: admin.email, source: 'ADMIN', event: 'member.deletion', outcome: requested ? 'pending' : 'info',
      summary: requested ? 'Ghi nhận yêu cầu xóa tài khoản và dữ liệu.' : 'Hủy yêu cầu xóa tài khoản.' });
    return true;
  });
}

// Permanently deletes an account after a recorded request. Photos, versions and
// summaries cascade; the audit entry is kept without the member reference.
export async function deleteMember(admin: Admin, record: MemberRecord) {
  return accountTransaction(async query => {
    if (admin.role !== 'owner' || !record.deletionRequestedAt || !await claimMember(query, admin, record.id)) return false;
    const rows = await query(`SELECT m.id FROM bfit_member.members m JOIN bfit_member.member_access a ON a.member_id = m.id
      WHERE m.id = $1 AND m.email = $2 AND a.deletion_requested_at = $3`, [record.id, record.email, record.deletionRequestedAt]);
    if (!rows.length) return false;
    await anonymizeMemberLogs(query, record.id);
    await query('DELETE FROM bfit_member.members WHERE id = $1', [record.id]);
    const entry: LogEntry = { memberId: null, actor: admin.email, source: 'ADMIN', event: 'member.delete', outcome: 'ok',
      summary: `Đã xóa tài khoản và dữ liệu theo yêu cầu ghi nhận lúc ${new Date(record.deletionRequestedAt ?? Date.now()).toISOString()}.` };
    await writeLog(query, entry);
    return true;
  });
}
