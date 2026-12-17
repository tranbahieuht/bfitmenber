import { bodySummary, bodyWeek } from '../body';
import { activeLocks, coachMode, type ProgramMode } from '../coach';
import { lifeGoalLabels, lifeTimeZone } from '../life-data';
import { planFor, type MemberState } from '../member-data';
import { localDay, ordered, shiftDay } from '../plan';
import type { AccountQuery } from './account-storage';

export interface MemberSummary {
  name: string;
  lastActive: number;
  checkInWeek?: string;
  checkInAt?: number;
  pendingSince?: number;
  conflict?: { day: string; minute: number };
  currentKg?: number;
  age?: number;
  heightCm?: number;
  goal?: string;
  shareCare?: boolean;
  startingKg?: number;
  targetKg?: number;
  mode: ProgramMode;
  supervised: boolean;
  locks: number;
  pending: number;
  hasProgram: boolean;
  onboarded: boolean;
  sharePhotos: boolean;
  attention: string[];
}

// Only the public summary is sent to an authorised client. These small indices
// let a directory opened tomorrow age out stale alerts without loading chats.
interface IndexedSummary extends MemberSummary {
  scheduleIndex?: { zone: string; days: string[]; conflicts: { day: string; minute: number }[]; expiries: number[]; support: string[]; week: string[] };
}

export function firstConflict(state: MemberState, day: string) {
  const previous = planFor(state, shiftDay(day, -1));
  let end = previous.activities.reduce((last, item) => item.skipped ? last : Math.max(last, item.start + item.duration - 1440), 0);
  for (const item of ordered(planFor(state, day).activities.filter(item => !item.skipped))) {
    if (item.start < end) return { day, minute: item.start };
    end = item.start + item.duration;
  }
}

function evaluate(summary: IndexedSummary, now: number): MemberSummary {
  const { scheduleIndex: index, ...row } = summary;
  if (!index) return row;
  const today = localDay(index.zone, new Date(now));
  const conflict = index.conflicts.find(item => item.day >= today);
  const hasProgram = index.days.includes(today);
  const attention = [...index.support];
  if (row.checkInWeek === bodyWeek(new Date(now))) attention.push(...index.week);
  if (conflict) attention.push('Có hoạt động trùng giờ');
  if (row.pending) attention.push('Có đề xuất BANA chờ duyệt');
  if (row.onboarded && !hasProgram) attention.push('Chưa có chương trình hôm nay');
  return { ...row, conflict, hasProgram, attention, locks: index.expiries.filter(until => !until || until > now).length };
}

// Derived from the member state on every write. Admin lists read this instead of
// parsing every account, while the member state remains the source of truth.
export function summarize(state: MemberState, now: number): IndexedSummary {
  const zone = lifeTimeZone(state.life);
  const today = localDay(zone, new Date(now));
  const weeks = state.body?.weeks ?? {};
  const latest = Object.keys(weeks).sort().at(-1);
  const entry = latest ? weeks[latest] : undefined;
  const body = bodySummary(state, today);
  const support = entry?.review?.status === 'support' ? ['Cần hỗ trợ theo đánh giá tuần'] : [];
  const week: string[] = [];
  if ((entry?.energy ?? 3) <= 2) week.push(`Năng lượng ${entry?.energy}/5`);
  if ((entry?.sleepQuality ?? 3) <= 2) week.push(`Giấc ngủ ${entry?.sleepQuality}/5`);
  if ((entry?.programFit ?? 3) <= 2) week.push(`Mức phù hợp ${entry?.programFit}/5`);
  const proposals = state.coach?.proposals.filter(item => item.status === 'pending') ?? [];
  // Invited members may carry a prefilled goal; they are onboarded once a programme exists.
  const onboarded = Object.keys(state.weeks ?? {}).length > 0;
  const days = Object.values(state.weeks ?? {}).flatMap(value => Object.keys(value.days)).filter(day => day >= today);
  const conflicts = [...new Set([...days, ...Object.keys(state.days).filter(day => day >= today)])].sort()
    .flatMap(day => firstConflict(state, day) ?? []);
  const expiries = activeLocks(state, now).map(lock => lock.until ?? 0);
  const goal = state.life?.profile?.goal;
  const summary: IndexedSummary = {
    name: state.name, lastActive: now, checkInWeek: latest, currentKg: body.current, startingKg: body.starting, targetKg: body.target,
    checkInAt: entry?.at, pendingSince: proposals.length ? Math.min(...proposals.map(item => item.at)) : undefined,
    shareCare: Boolean(state.support?.shareCare), age: body.age ?? state.life?.profile?.age, heightCm: state.life?.profile?.heightCm,
    goal: state.profile?.goal || (goal && lifeGoalLabels[goal]),
    mode: coachMode(state), supervised: Boolean(state.coach), locks: expiries.length, pending: proposals.length, hasProgram: false, onboarded,
    sharePhotos: Boolean(state.body?.profile?.sharePhotos), attention: [], scheduleIndex: { zone, days, conflicts, expiries, support, week },
  };
  return { ...evaluate(summary, now), scheduleIndex: summary.scheduleIndex };
}

export function directorySummary(summary: IndexedSummary, now = Date.now(), locked = false): MemberSummary {
  if (summary.shareCare && !locked) return evaluate(summary, now);
  return { name: summary.name, lastActive: summary.lastActive, mode: 'AUTO', supervised: false, locks: 0, pending: 0,
    hasProgram: false, onboarded: false, sharePhotos: false, shareCare: false, attention: [] };
}

// `memberActivity` is false for admin writes, which keep the member's last activity time.
export async function writeSummary(query: AccountQuery, memberId: string, state: MemberState, memberActivity = true) {
  const now = Date.now();
  const summary = summarize(state, now);
  if (!memberActivity) {
    const [previous] = await query<{ summary: string }>('SELECT summary FROM bfit_member.member_summaries WHERE member_id = $1', [memberId]);
    summary.lastActive = previous ? Number(JSON.parse(previous.summary).lastActive) || 0 : 0;
  }
  await query(`INSERT INTO bfit_member.member_summaries (member_id, summary, updated_at) VALUES ($1,$2,$3)
    ON CONFLICT(member_id) DO UPDATE SET summary = excluded.summary, updated_at = excluded.updated_at`,
  [memberId, JSON.stringify(summary), now]);
}
