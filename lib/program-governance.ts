import { createHash } from 'node:crypto';
import { baselineWeek, checkPlan, dayFrozen, lockFor, restoreSnapshot, snapshotDays, stampLocks, supervised, type CoachLock, type CoachProposal, type LockScope, type ProgramMode, type ProgramSnapshot } from './coach';
import { planFor, type MemberState } from './member-data';
import { buildProgram, type ProgramOverview, type WeeklyReview } from './onboarding';
import { mondayOf, ordered, shiftDay, type Category, type DayPlan } from './plan';

export type Outcome = { state: MemberState; before: ProgramSnapshot; after: ProgramSnapshot; warnings: string[] } | { issue: string; details?: string[] };
type Builder = typeof buildProgram;

function sortedDays(days: string[]) {
  return [...new Set(days)].sort();
}

function assessDays(member: MemberState, days: Record<string, DayPlan>, today: string) {
  const effective = (day: string) => days[day] ?? planFor(member, day, today);
  const checks = Object.keys(days).map(day => {
    const result = checkPlan(member, day, days[day], planFor(member, day, today), today,
      effective(shiftDay(day, -1)), effective(shiftDay(day, 1)));
    return { errors: result.errors.map(error => `${day}: ${error}`), warnings: result.warnings.map(warning => `${day}: ${warning}`) };
  });
  return { errors: checks.flatMap(check => check.errors), warnings: checks.flatMap(check => check.warnings) };
}

function proposalBasis(member: MemberState, days: string[], today: string) {
  const adjacent = sortedDays(days.flatMap(day => [shiftDay(day, -1), day, shiftDay(day, 1)]));
  return createHash('sha256').update(JSON.stringify({
    days: adjacent.map(day => planFor(member, day, today)),
    profile: member.profile, lifestyle: member.life?.profile, protectedTime: member.protectedTime,
    instructions: member.coach?.instructions, guidance: member.coach?.guidance,
  })).digest('hex');
}

function changedLockedItems(member: MemberState, day: string, plan: DayPlan, today: string, now: number) {
  const before = planFor(member, day, today);
  const current = new Map(before.activities.map(item => [item.id, item]));
  const next = new Map(plan.activities.map(item => [item.id, item]));
  return [...current.keys(), ...next.keys()].some(id => {
    const a = current.get(id);
    const b = next.get(id);
    return (a && lockFor(member, day, a, now) || b && lockFor(member, day, b, now)) && JSON.stringify(a) !== JSON.stringify(b);
  });
}

// Plans edited by an admin. Every day is validated against the safety rules first.
export function adminSavePlans(member: MemberState, plans: Record<string, DayPlan>, today: string, now: number): Outcome {
  const days = sortedDays(Object.keys(plans));
  if (!days.length) return { issue: 'Chưa có thay đổi để lưu.' };
  if (days.some(day => day < today)) return { issue: 'Chỉ chỉnh sửa lịch từ hôm nay trở đi. Lịch đã qua được giữ trong hành trình.' };
  const { errors: details, warnings } = assessDays(member, plans, today);
  if (details.length) return { issue: 'Lịch chưa đạt điều kiện an toàn.', details };
  const before = snapshotDays(member, days);
  let state = { ...supervised(member, now), days: { ...member.days, ...plans } };
  for (const day of days) {
    const plan = plans[day];
    const previous = before[day].baseline;
    const care = plan.activities.filter(item => item.category && !item.id.startsWith('care-'));
    if (!previous && !care.length && !plan.habits.length) continue;
    const baseline = {
      activities: ordered([...(previous?.activities.filter(item => !item.category) ?? []), ...care.map(item => ({ ...item, completed: false }))]),
      habits: plan.habits.map(habit => ({ ...habit, completed: false })),
    };
    state = setDay(state, day, plan, undefined, now, baseline);
  }
  state = stampLocks(state, now);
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

export function draftProgram(member: MemberState, week: string, today: string, now: number, trigger: CoachProposal['trigger'], builder: Builder = buildProgram,
  review?: WeeklyReview):
  { state: MemberState; proposal: CoachProposal } | { issue: string; error?: true } {
  if (!member.profile) return { issue: 'Thành viên chưa hoàn thành hồ sơ để BANA xây dựng chương trình.' };
  const monday = mondayOf(week);
  const start = monday < today ? today : monday;
  if (shiftDay(monday, 6) < today) return { issue: 'Tuần này đã qua.' };
  let built: { days: Record<string, DayPlan>; overview: ProgramOverview; warnings: string[] };
  try {
    built = builder(preservedForRebuild(member, start), member.profile, start, review, today);
  } catch {
    // The last valid programme stays in place; the failure is reported to monitoring.
    return { issue: 'BANA chưa tạo được chương trình. Chương trình hợp lệ gần nhất vẫn được giữ nguyên.', error: true };
  }
  const days = Object.fromEntries(Object.entries(built.days).filter(([day, plan]) =>
    day >= start && !dayFrozen(member, day, now) && !changedLockedItems(member, day, plan, today, now)));
  if (!Object.keys(days).length) return { issue: 'Các ngày trong tuần đang được khóa. BANA không thay đổi chương trình đã khóa.' };
  const checks = assessDays(member, days, today);
  const issues = [...built.warnings, ...checks.errors, ...checks.warnings];
  const proposal: CoachProposal = {
    id: crypto.randomUUID(), week: monday, at: now, trigger, status: 'pending', days, overview: built.overview, issues: [...new Set(issues)],
    basis: proposalBasis(member, Object.keys(days), today),
    summary: built.overview.changes ?? built.overview.insight,
  };
  const base = supervised(member, now).coach!;
  const proposals = [proposal, ...base.proposals.filter(item => !(item.status === 'pending' && item.week === monday))].slice(0, 12);
  return { state: { ...member, coach: { ...base, proposals, updatedAt: now } }, proposal };
}

function setDay(state: MemberState, day: string, plan: DayPlan, overview: ProgramOverview | undefined, now: number, baseline = plan): MemberState {
  const covering = baselineWeek(state, day);
  const start = covering?.start ?? mondayOf(day);
  const week = covering ?? state.weeks?.[start] ?? { start, createdAt: now, days: {} };
  return {
    ...state,
    days: { ...state.days, [day]: plan },
    weeks: { ...state.weeks, [start]: { ...week, days: { ...week.days, [day]: baseline }, ...(overview ? { overview } : {}) } },
  };
}

export function validateBanaProgramDays(member: MemberState, days: Record<string, DayPlan>, today: string, now: number):
  { issue: string; details?: string[] } | { warnings: string[] } {
  if (!Object.keys(days).length) return { issue: 'Không còn ngày nào có thể áp dụng.' };
  if (Object.entries(days).some(([day, plan]) => dayFrozen(member, day, now) || changedLockedItems(member, day, plan, today, now))) {
    return { issue: 'Đề xuất thay đổi hoạt động đã khóa.' };
  }
  const { errors: details, warnings } = assessDays(member, days, today);
  if (details.length) return { issue: 'Chương trình chưa đạt điều kiện an toàn.', details };
  return { warnings };
}

export function applyProgramDays(member: MemberState, days: Record<string, DayPlan>, overview: ProgramOverview | undefined, today: string, now: number): Outcome {
  const targets = sortedDays(Object.keys(days)).filter(day => day >= today && !dayFrozen(member, day, now));
  const validation = validateBanaProgramDays(member, Object.fromEntries(targets.map(day => [day, days[day]])), today, now);
  if ('issue' in validation) return validation;
  const before = snapshotDays(member, targets);
  let state = supervised(member, now);
  for (const day of targets) state = setDay(state, day, days[day], overview, now);
  state = stampLocks(state, now);
  return { state, before, after: snapshotDays(state, targets), warnings: validation.warnings };
}

export function decideProposal(member: MemberState, id: string, approve: boolean, by: string, today: string, now: number, edited?: Record<string, DayPlan>): Outcome {
  const proposal = member.coach?.proposals.find(item => item.id === id);
  if (!proposal || proposal.status !== 'pending') return { issue: 'Đề xuất không còn chờ duyệt.' };
  const mark = (state: MemberState): MemberState => ({ ...state, coach: { ...state.coach!, updatedAt: now,
    proposals: state.coach!.proposals.map(item => item.id === id ? { ...item, status: approve ? 'approved' : 'rejected', decidedAt: now, decidedBy: by } : item) } });
  if (!approve) return { state: mark(member), before: {}, after: {}, warnings: [] };
  if (!proposal.basis || proposal.basis !== proposalBasis(member, Object.keys(proposal.days), today)) {
    return { issue: 'Lịch hoặc hồ sơ đã thay đổi sau khi tạo đề xuất. Hãy tạo lại đề xuất trước khi duyệt.' };
  }
  if (edited && Object.keys(edited).some(day => !proposal.days[day])) return { issue: 'Chỉ chỉnh các ngày có trong đề xuất.' };
  const result = applyProgramDays(member, edited ?? proposal.days, proposal.overview, today, now);
  return 'issue' in result ? result : { ...result, state: mark(result.state) };
}

export function restoreProgramVersion(member: MemberState, snapshot: ProgramSnapshot, today: string, now: number): Outcome {
  const touched = Object.keys(snapshot);
  if (!touched.length || touched.some(day => day < today)) return { issue: 'Chỉ khôi phục được lịch từ hôm nay.' };
  let state = restoreSnapshot(supervised(member, now), snapshot, now);
  for (const day of touched) {
    const current = planFor(member, day);
    const restored = planFor(state, day);
    const keepCompletion = <T extends { id: string; completed: boolean }>(items: T[], previous: T[]) => {
      const completed = new Set(previous.filter(item => item.completed).map(item => item.id));
      return items.map(item => completed.has(item.id) ? { ...item, completed: true } : item);
    };
    if (current.activities.some(item => item.completed && !restored.activities.some(next => next.id === item.id)) ||
        current.habits.some(item => item.completed && !restored.habits.some(next => next.id === item.id))) {
      return { issue: 'Phiên bản cũ sẽ xóa hoạt động đã hoàn thành. Hãy sửa lịch hiện tại trực tiếp.' };
    }
    if (current.observed?.length || current.activities.some(item => item.completed) || current.habits.some(item => item.completed)) {
      state = { ...state, days: { ...state.days, [day]: { ...restored,
        activities: keepCompletion(restored.activities, current.activities), habits: keepCompletion(restored.habits, current.habits),
        observed: [...new Set([...(restored.observed ?? []), ...(current.observed ?? [])])],
      } } };
    }
  }
  const { errors: details, warnings } = assessDays(member, Object.fromEntries(touched.map(day => [day, planFor(state, day)])), today);
  if (details.length) return { issue: 'Phiên bản cũ chưa đạt điều kiện an toàn với lịch hiện tại.', details };
  state = stampLocks(state, now);
  return { state, before: snapshotDays(member, touched), after: snapshotDays(state, touched), warnings };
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
