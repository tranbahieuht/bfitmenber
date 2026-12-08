import { baselineWeek, checkPlan, dayFrozen, snapshotDays, stampLocks, supervised, type CoachLock, type CoachProposal, type LockScope, type ProgramMode, type ProgramSnapshot } from './coach';
import { planFor, type MemberState } from './member-data';
import { buildProgram, type ProgramOverview } from './onboarding';
import { mondayOf, shiftDay, type Category, type DayPlan } from './plan';

export type Outcome = { state: MemberState; before: ProgramSnapshot; after: ProgramSnapshot; warnings: string[] } | { issue: string; details?: string[] };
type Builder = typeof buildProgram;

function sortedDays(days: string[]) {
  return [...new Set(days)].sort();
}

// Plans edited by an admin. Every day is validated against the safety rules first.
export function adminSavePlans(member: MemberState, plans: Record<string, DayPlan>, today: string, now: number): Outcome {
  const days = sortedDays(Object.keys(plans));
  if (!days.length) return { issue: 'Chưa có thay đổi để lưu.' };
  if (days.some(day => day < today)) return { issue: 'Chỉ chỉnh sửa lịch từ hôm nay trở đi. Lịch đã qua được giữ trong hành trình.' };
  const details: string[] = [];
  const warnings: string[] = [];
  for (const day of days) {
    const previous = plans[shiftDay(day, -1)] ?? planFor(member, shiftDay(day, -1), today);
    const check = checkPlan(member, day, plans[day], planFor(member, day, today), today, previous);
    details.push(...check.errors.map(error => `${day}: ${error}`));
    warnings.push(...check.warnings.map(warning => `${day}: ${warning}`));
  }
  if (details.length) return { issue: 'Lịch chưa đạt điều kiện an toàn.', details };
  const before = snapshotDays(member, days);
  const state = stampLocks({ ...supervised(member, now), days: { ...member.days, ...plans } }, now);
  return { state, before, after: snapshotDays(state, days), warnings };
}

// Keeps member-owned items and coach-locked items when BANA rebuilds future days.
function preservedForRebuild(member: MemberState, from: string) {
  const days = Object.fromEntries(Object.entries(member.days).flatMap(([day, plan]) => {
    if (day < from) return [[day, plan]];
    if (plan.activities.some(item => item.adminLock)) return [[day, plan]];
    const own = plan.activities.filter(item => item.origin === 'member');
    return own.length ? [[day, { activities: own, habits: [] }]] : [];
  }));
  return { ...member, days };
}

export function draftProgram(member: MemberState, week: string, today: string, now: number, trigger: CoachProposal['trigger'], builder: Builder = buildProgram):
  { state: MemberState; proposal: CoachProposal } | { issue: string; error?: true } {
  if (!member.profile) return { issue: 'Thành viên chưa hoàn thành hồ sơ để BANA xây dựng chương trình.' };
  const monday = mondayOf(week);
  const start = monday < today ? today : monday;
  if (shiftDay(monday, 6) < today) return { issue: 'Tuần này đã qua.' };
  let built: { days: Record<string, DayPlan>; overview: ProgramOverview; warnings: string[] };
  try {
    built = builder(preservedForRebuild(member, start), member.profile, start, undefined, today);
  } catch {
    // The last valid programme stays in place; the failure is reported to monitoring.
    return { issue: 'BANA chưa tạo được chương trình. Chương trình hợp lệ gần nhất vẫn được giữ nguyên.', error: true };
  }
  const days = Object.fromEntries(Object.entries(built.days).filter(([day]) => day >= start && !dayFrozen(member, day, now)));
  if (!Object.keys(days).length) return { issue: 'Các ngày trong tuần đang được khóa. BANA không thay đổi chương trình đã khóa.' };
  const issues = [...built.warnings];
  for (const [day, plan] of Object.entries(days)) {
    issues.push(...checkPlan(member, day, plan, planFor(member, day, today), today).errors.map(error => `${day}: ${error}`));
  }
  const proposal: CoachProposal = {
    id: crypto.randomUUID(), week: monday, at: now, trigger, status: 'pending', days, overview: built.overview, issues: [...new Set(issues)],
    summary: built.overview.changes ?? built.overview.insight,
  };
  const base = supervised(member, now).coach!;
  const proposals = [proposal, ...base.proposals.filter(item => !(item.status === 'pending' && item.week === monday))].slice(0, 12);
  return { state: { ...member, coach: { ...base, proposals, updatedAt: now } }, proposal };
}

function setDay(state: MemberState, day: string, plan: DayPlan, overview: ProgramOverview | undefined, now: number): MemberState {
  const covering = baselineWeek(state, day);
  const start = covering?.start ?? mondayOf(day);
  const week = covering ?? state.weeks?.[start] ?? { start, createdAt: now, days: {} };
  return {
    ...state,
    days: { ...state.days, [day]: plan },
    weeks: { ...state.weeks, [start]: { ...week, days: { ...week.days, [day]: plan }, ...(overview ? { overview } : {}) } },
  };
}

export function applyProgramDays(member: MemberState, days: Record<string, DayPlan>, overview: ProgramOverview | undefined, today: string, now: number): Outcome {
  const targets = sortedDays(Object.keys(days)).filter(day => day >= today && !dayFrozen(member, day, now));
  if (!targets.length) return { issue: 'Không còn ngày nào có thể áp dụng.' };
  const details = targets.flatMap(day => checkPlan(member, day, days[day], planFor(member, day, today), today,
    days[shiftDay(day, -1)] ?? planFor(member, shiftDay(day, -1), today)).errors.map(error => `${day}: ${error}`));
  if (details.length) return { issue: 'Chương trình chưa đạt điều kiện an toàn.', details };
  const before = snapshotDays(member, targets);
  let state = supervised(member, now);
  for (const day of targets) state = setDay(state, day, days[day], overview, now);
  state = stampLocks(state, now);
  return { state, before, after: snapshotDays(state, targets), warnings: [] };
}

export function decideProposal(member: MemberState, id: string, approve: boolean, by: string, today: string, now: number, edited?: Record<string, DayPlan>): Outcome {
  const proposal = member.coach?.proposals.find(item => item.id === id);
  if (!proposal || proposal.status !== 'pending') return { issue: 'Đề xuất không còn chờ duyệt.' };
  const mark = (state: MemberState): MemberState => ({ ...state, coach: { ...state.coach!, updatedAt: now,
    proposals: state.coach!.proposals.map(item => item.id === id ? { ...item, status: approve ? 'approved' : 'rejected', decidedAt: now, decidedBy: by } : item) } });
  if (!approve) return { state: mark(member), before: {}, after: {}, warnings: [] };
  const result = applyProgramDays(member, edited ?? proposal.days, proposal.overview, today, now);
  return 'issue' in result ? result : { ...result, state: mark(result.state) };
}

export function setMode(member: MemberState, mode: ProgramMode, now: number): MemberState {
  const base = supervised(member, now).coach!;
  return { ...member, coach: { ...base, mode, updatedAt: now } };
}

export interface LockInput { scope: LockScope; day: string; activityId?: string; category?: Category; until?: number; reason: string }

export function addLock(member: MemberState, input: LockInput, by: string, now: number): { state: MemberState; lock: CoachLock } | { issue: string } {
  if (input.until !== undefined && input.until <= now) return { issue: 'Chọn thời điểm hết hạn trong tương lai.' };
  const day = input.scope === 'week' || input.scope === 'group' ? mondayOf(input.day) : input.day;
  if (input.scope === 'activity' && !planFor(member, day).activities.some(item => item.id === input.activityId)) return { issue: 'Không tìm thấy hoạt động.' };
  if (input.scope === 'group' && !input.category) return { issue: 'Chọn nhóm hoạt động cần khóa.' };
  const base = supervised(member, now).coach!;
  const lock: CoachLock = { id: crypto.randomUUID(), scope: input.scope, day, at: now, by, reason: input.reason,
    ...(input.scope === 'activity' ? { activityId: input.activityId } : {}), ...(input.scope === 'group' ? { category: input.category } : {}),
    ...(input.until ? { until: input.until } : {}) };
  return { state: stampLocks({ ...member, coach: { ...base, locks: [...base.locks, lock], updatedAt: now } }, now), lock };
}

export function removeLock(member: MemberState, id: string, now: number): MemberState | undefined {
  if (!member.coach?.locks.some(lock => lock.id === id)) return undefined;
  return stampLocks({ ...member, coach: { ...member.coach, locks: member.coach.locks.filter(lock => lock.id !== id), updatedAt: now } }, now);
}
