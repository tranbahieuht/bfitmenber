import { randomUUID } from 'node:crypto';
import { accountRows, type AccountQuery } from './account-storage';

export type LogSource = 'MEMBER' | 'BANA' | 'ADMIN';
export type LogOutcome = 'ok' | 'rejected' | 'error' | 'pending' | 'info';

export interface LogEntry {
  memberId?: string | null;
  actor: string;
  source: LogSource;
  event: string;
  outcome: LogOutcome;
  // A short business explanation. Never include passwords, tokens, images or chat text.
  summary: string;
}

export interface VersionEntry {
  actor: string;
  source: LogSource;
  reason: string;
  before: unknown;
  after: unknown;
}

const insertLog = `INSERT INTO bfit_member.operational_log (id, member_id, actor, source, event, outcome, summary, at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`;

function logValues(entry: LogEntry) {
  return [randomUUID(), entry.memberId ?? null, entry.actor.slice(0, 120), entry.source, entry.event.slice(0, 60), entry.outcome,
    entry.summary.slice(0, 400), Date.now()];
}

export async function writeLog(query: AccountQuery, entry: LogEntry) {
  await query(insertLog, logValues(entry));
}

export async function logEvent(entry: LogEntry) {
  await accountRows(insertLog, logValues(entry));
}

// The foreign key deliberately keeps an anonymous audit trail. Remove free text
// before the member id is nulled, in the same transaction as account deletion.
export async function anonymizeMemberLogs(query: AccountQuery, id: string) {
  await query("UPDATE bfit_member.operational_log SET summary = 'Dữ liệu thành viên đã xóa.' WHERE member_id = $1", [id]);
}

export async function writeVersion(query: AccountQuery, memberId: string, entry: VersionEntry) {
  const [row] = await query<{ next: number | string }>(
    'SELECT COALESCE(MAX(revision), 0) + 1 AS next FROM bfit_member.program_versions WHERE member_id = $1', [memberId]);
  const revision = Number(row?.next ?? 1);
  await query(`INSERT INTO bfit_member.program_versions (id, member_id, revision, actor, source, reason, at, before_state, after_state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [randomUUID(), memberId, revision, entry.actor.slice(0, 120), entry.source,
    entry.reason.slice(0, 300), Date.now(), JSON.stringify(entry.before), JSON.stringify(entry.after)]);
  return revision;
}

export type LogRow = { id: string; member_id: string | null; actor: string; source: LogSource; event: string; outcome: LogOutcome; summary: string; at: number };

export async function readLogs(filter: { memberId?: string; source?: LogSource; outcome?: LogOutcome; members?: string[]; limit?: number; before?: number; beforeId?: string }) {
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  if (filter.memberId) { values.push(filter.memberId); clauses.push(`member_id = $${values.length}`); }
  if (filter.source) { values.push(filter.source); clauses.push(`source = $${values.length}`); }
  if (filter.outcome) { values.push(filter.outcome); clauses.push(`outcome = $${values.length}`); }
  if (filter.before) {
    const time = values.push(filter.before);
    clauses.push(filter.beforeId
      ? `(at < $${time} OR (at = $${time} AND id < $${values.push(filter.beforeId)}))`
      : `at < $${time}`);
  }
  if (filter.members) {
    if (!filter.members.length) return [];
    const start = values.length;
    values.push(...filter.members);
    clauses.push(`member_id IN (${filter.members.map((_, index) => `$${start + index + 1}`).join(',')})`);
  }
  values.push(Math.min(filter.limit ?? 50, 200));
  const rows = await accountRows<LogRow & { share_summary?: string }>(`SELECT l.id, l.member_id, l.actor, l.source, l.event, l.outcome, l.summary, l.at,
    (SELECT s.summary FROM bfit_member.member_summaries s WHERE s.member_id = l.member_id
      AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access a WHERE a.member_id = s.member_id AND a.status = 'locked')) AS share_summary
    FROM bfit_member.operational_log l ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY l.at DESC, l.id DESC LIMIT $${values.length}`, values);
  const accessEvents = new Set(['access.member', 'member.invite', 'member.reset', 'member.lock', 'member.unlock', 'member.create', 'consent.care', 'consent.photos']);
  // Legacy rows with a missing member id can also be former member events.
  const systemEvents = new Set(['admin.login', 'admin.password', 'admin.create', 'admin.status', 'member.delete']);
  return rows.map(({ share_summary, ...row }) => ({ ...row, at: Number(row.at),
    summary: (!row.member_id ? systemEvents.has(row.event) : accessEvents.has(row.event) || share_summary && JSON.parse(share_summary).shareCare)
      ? row.summary : 'Nội dung riêng tư của thành viên.' }));
}
