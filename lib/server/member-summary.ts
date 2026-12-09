import { bodySummary, bodyWeek } from '../body';
import { activeLocks, coachMode, type ProgramMode } from '../coach';
import { lifeGoalLabels } from '../life-data';
import { programBaseline, type MemberState } from '../member-data';
import { localDay } from '../plan';
import type { AccountQuery } from './account-storage';

export interface MemberSummary {
  name: string;
  lastActive: number;
  checkInWeek?: string;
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

// Derived from the member state on every write. Admin lists read this instead of
// parsing every account, while the member state remains the source of truth.
export function summarize(state: MemberState, now: number): MemberSummary {
  const week = bodyWeek(new Date(now));
  const today = localDay('Asia/Ho_Chi_Minh', new Date(now));
  const weeks = state.body?.weeks ?? {};
  const latest = Object.keys(weeks).sort().at(-1);
  const entry = latest ? weeks[latest] : undefined;
  const body = bodySummary(state, today);
  const attention: string[] = [];
  if (entry?.review?.status === 'support') attention.push('Cần hỗ trợ theo đánh giá tuần');
  if (latest && latest >= week && ((entry?.energy ?? 3) <= 2 || (entry?.sleepQuality ?? 3) <= 2)) attention.push('Năng lượng hoặc giấc ngủ thấp');
  if (latest && latest >= week && (entry?.programFit ?? 3) <= 2) attention.push('Chương trình chưa phù hợp');
  const pending = state.coach?.proposals.filter(item => item.status === 'pending').length ?? 0;
  if (pending) attention.push('Có đề xuất BANA chờ duyệt');
  // Invited members may carry a prefilled goal; they are onboarded once a programme exists.
  const onboarded = Object.keys(state.weeks ?? {}).length > 0;
  const hasProgram = Boolean(programBaseline(state, today));
  if (onboarded && !hasProgram) attention.push('Chưa có chương trình tuần này');
  const goal = state.life?.profile?.goal;
  return {
    name: state.name, lastActive: now, checkInWeek: latest, currentKg: body.current, startingKg: body.starting, targetKg: body.target,
    shareCare: Boolean(state.support?.shareCare), age: body.age ?? state.life?.profile?.age, heightCm: state.life?.profile?.heightCm,
    goal: state.profile?.goal || (goal && lifeGoalLabels[goal]),
    mode: coachMode(state), supervised: Boolean(state.coach), locks: activeLocks(state, now).length, pending, hasProgram, onboarded,
    sharePhotos: Boolean(state.body?.profile?.sharePhotos), attention,
  };
}

export function directorySummary(summary: MemberSummary): MemberSummary {
  if (summary.shareCare) return summary;
  return { name: summary.name, lastActive: summary.lastActive, mode: 'AUTO', supervised: false, locks: 0, pending: 0,
    hasProgram: false, onboarded: summary.onboarded, sharePhotos: false, shareCare: false, attention: [] };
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
