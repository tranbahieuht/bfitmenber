import type { ScheduleProposal } from './bana';
import { ageOn, bodyWeek } from './body';
import type { MemberState } from './member-data';
import type { ProgramOverview, ProgramWeek } from './onboarding';
import { isSleep, minutesOf, mondayOf, ordered, overlaps, protectedSlots, shiftDay, type Activity, type Category, type DayPlan } from './plan';
import { recoveryStatus } from './wellness';

export const programModes = ['AUTO', 'HYBRID', 'MANUAL'] as const;
export type ProgramMode = typeof programModes[number];
export const modeLabels: Record<ProgramMode, { title: string; detail: string }> = {
  AUTO: { title: 'AUTO', detail: 'BANA tự xây dựng và tối ưu lịch trình.' },
  HYBRID: { title: 'HYBRID', detail: 'BANA tối ưu trong giới hạn, khóa và chỉ dẫn của người phụ trách.' },
  MANUAL: { title: 'MANUAL', detail: 'Người phụ trách quản lý chương trình. BANA chỉ phân tích và đề xuất.' },
};

export const lockScopes = ['activity', 'day', 'group', 'week'] as const;
export type LockScope = typeof lockScopes[number];
export const lockScopeLabels: Record<LockScope, string> = { activity: 'Hoạt động', day: 'Cả ngày', group: 'Nhóm hoạt động', week: 'Cả tuần' };

export interface CoachLock {
  id: string;
  scope: LockScope;
  // The civil day for activity/day locks, or the Monday of the week for group/week locks.
  day: string;
  activityId?: string;
  category?: Category;
  singleDay?: boolean;
  until?: number;
  reason: string;
  at: number;
  by: string;
}

export interface CoachProposal {
  id: string;
  week: string;
  at: number;
  trigger: 'admin' | 'member' | 'weekly-review' | 'schedule';
  // The reviewed execution override is never substituted for an approved weekly baseline.
  schedule?: ScheduleProposal;
  operation?: 'apply' | 'tasks' | 'undo';
  zone?: string;
  status: 'pending' | 'approved' | 'rejected';
  summary: string;
  days: Record<string, DayPlan>;
  basis?: string;
  overview?: ProgramOverview;
  issues: string[];
  decidedAt?: number;
  decidedBy?: string;
}

export interface CoachState {
  mode: ProgramMode;
  locks: CoachLock[];
  proposals: CoachProposal[];
  instructions?: string;
  guidance?: 'lighter' | 'rest';
  updatedAt?: number;
}

export function coachMode(member: MemberState): ProgramMode {
  return member.coach?.mode ?? 'HYBRID';
}

// A member becomes supervised on the first admin intervention. HYBRID is the default then.
export function supervised(member: MemberState, at: number): MemberState {
  return member.coach ? member : { ...member, coach: { mode: 'HYBRID', locks: [], proposals: [], updatedAt: at } };
}

export function activeLocks(member: MemberState, now: number) {
  return (member.coach?.locks ?? []).filter(lock => !lock.until || lock.until > now);
}

export function lockCovers(lock: CoachLock, day: string, activity?: Pick<Activity, 'id' | 'category'>) {
  if (lock.scope === 'week') return mondayOf(day) === lock.day;
  if (lock.scope === 'day') return lock.day === day;
  if (lock.scope === 'group') return (lock.singleDay ? day === lock.day : mondayOf(day) === lock.day) && activity?.category === lock.category;
  return lock.day === day && activity?.id === lock.activityId;
}

export function lockFor(member: MemberState, day: string, activity: Pick<Activity, 'id' | 'category'> | undefined, now: number) {
  return activeLocks(member, now).find(lock => lockCovers(lock, day, activity));
}

// Whole-day or whole-week locks also stop BANA from adding new items to that day.
export function dayFrozen(member: MemberState, day: string, now: number) {
  return activeLocks(member, now).find(lock => (lock.scope === 'day' || lock.scope === 'week') && lockCovers(lock, day));
}

export function weekFrozen(member: MemberState, monday: string, now: number) {
  return activeLocks(member, now).find(lock => lock.scope === 'week' && lock.day === monday);
}

export function hasLocksInWeek(member: MemberState, day: string, now: number) {
  const monday = mondayOf(day);
  return activeLocks(member, now).some(lock => mondayOf(lock.day) === monday);
}

function stampPlan(plan: DayPlan, day: string, locks: CoachLock[]) {
  let changed = false;
  const activities = plan.activities.map(item => {
    const lock = locks.find(entry => lockCovers(entry, day, item));
    if (lock) {
      if (item.adminLock?.id === lock.id && item.adminLock.until === lock.until && item.locked) return item;
      changed = true;
      const prior = item.adminLock ? item.adminLock.prior : item.locked;
      return { ...item, locked: true, adminLock: { id: lock.id, ...(lock.until ? { until: lock.until } : {}), ...(prior ? { prior: true } : {}) } };
    }
    if (!item.adminLock) return item;
    changed = true;
    const { adminLock, locked: _locked, ...rest } = item;
    void _locked;
    return adminLock.prior ? { ...rest, locked: true } : rest;
  });
  return changed ? { ...plan, activities } : plan;
}

// Applies active admin locks to every stored plan and releases expired ones. Every
// existing BANA path already refuses to move a locked activity.
export function stampLocks(member: MemberState, now: number): MemberState {
  const locks = activeLocks(member, now);
  const stamped = (member.coach?.locks.length ?? 0) > 0 || Object.values(member.days).some(plan => plan.activities.some(item => item.adminLock)) ||
    Object.values(member.weeks ?? {}).some(week => Object.values(week.days).some(plan => plan.activities.some(item => item.adminLock)));
  if (!stamped) return member;
  let changed = false;
  const days = Object.fromEntries(Object.entries(member.days).map(([day, plan]) => {
    const next = stampPlan(plan, day, locks);
    changed ||= next !== plan;
    return [day, next];
  }));
  const weeks = member.weeks && Object.fromEntries(Object.entries(member.weeks).map(([start, week]) => {
    let weekChanged = false;
    const weekDays = Object.fromEntries(Object.entries(week.days).map(([day, plan]) => {
      const next = stampPlan(plan, day, locks);
      weekChanged ||= next !== plan;
      return [day, next];
    }));
    changed ||= weekChanged;
    return [start, weekChanged ? { ...week, days: weekDays } : week];
  }));
  const expired = (member.coach?.locks.length ?? 0) !== locks.length;
  if (!changed && !expired) return member;
  return { ...member, days, weeks, coach: member.coach && { ...member.coach, locks } };
}

export function proposalBlocked(member: MemberState, day: string, changes: { before?: Activity; after: Activity }[], now: number) {
  const frozen = dayFrozen(member, day, now);
  if (frozen) return frozen;
  return changes.map(change => lockFor(member, day, change.before ?? change.after, now) ?? lockFor(member, day, change.after, now)).find(Boolean);
}

export function minimumSleepHours(member: MemberState, today: string) {
  const birth = member.body?.profile?.birthDate;
  const age = birth ? ageOn(birth, today) : member.life?.profile?.age;
  return age !== undefined && age < 18 ? 8 : 7;
}

export interface PlanCheck { errors: string[]; warnings: string[] }

// Safety rules for plans edited by a person. A lock never bypasses these checks.
export function checkPlan(member: MemberState, day: string, plan: DayPlan, original: DayPlan, today: string,
  previousDay?: DayPlan, followingDay?: DayPlan): PlanCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const active = ordered(plan.activities.filter(item => !item.skipped));
  const originalById = new Map(original.activities.map(item => [item.id, item]));
  const reserved = protectedSlots(member.protectedTime);
  const ids = [...plan.activities, ...plan.habits].map(item => item.id);
  if (new Set(ids).size !== ids.length) errors.push('Mỗi hoạt động cần một mã riêng.');
  for (const item of active) {
    if (!item.title.trim()) errors.push('Mỗi hoạt động cần có tên.');
    if (item.duration < 1 || item.start < 0 || item.start > 1439) errors.push(`“${item.title}” có thời gian không hợp lệ.`);
    if (!isSleep(item) && item.start + item.duration > 1440) errors.push(`“${item.title}” cần kết thúc trong ngày.`);
    const before = originalById.get(item.id);
    if (!isSleep(item) && (!before || before.skipped || before.start !== item.start || before.duration !== item.duration) &&
      reserved.some(slot => overlaps(item, slot))) errors.push(`“${item.title}” trùng khung giờ thành viên đã bảo vệ.`);
  }
  for (let i = 1; i < active.length; i++) {
    if (overlaps(active[i - 1], active[i])) errors.push(`Trùng giờ: “${active[i - 1].title}” và “${active[i].title}”.`);
  }
  const carried = previousDay?.activities.filter(item => !item.skipped && item.start + item.duration > 1440) ?? [];
  for (const block of carried) {
    const end = block.start + block.duration - 1440;
    const clash = active.find(item => item.start < end);
    if (clash) errors.push(`“${clash.title}” trùng với ${isSleep(block) ? 'giờ ngủ' : `“${block.title}”`} từ hôm trước.`);
  }
  for (const block of active) {
    const end = block.start + block.duration - 1440;
    const clash = followingDay?.activities.find(item => !item.skipped && item.start < end);
    if (clash) errors.push(`“${block.title}” trùng với “${clash.title}” ngày tiếp theo.`);
  }
  const minimum = minimumSleepHours(member, today);
  const sleep = active.filter(isSleep);
  const originalSleep = original.activities.filter(item => isSleep(item) && !item.skipped);
  if (originalSleep.length && !sleep.length) errors.push('Không thể xóa khung ngủ. Hãy dời giờ ngủ nếu cần.');
  if (sleep.some(item => item.duration < minimum * 60)) errors.push(`Khung ngủ cần ít nhất ${minimum} giờ.`);
  const meals = (value: DayPlan) => value.activities.filter(item => item.category === 'nutrition' && item.content === 'meal' && !item.skipped).length;
  if (meals(plan) < meals(original)) errors.push('Không bỏ bữa để thêm việc. Hãy dời giờ ăn thay vì xóa.');
  const limits = Boolean(member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim());
  const movement = active.filter(item => item.category === 'movement');
  if (member.coach?.guidance === 'rest' && movement.some(item => !originalById.get(item.id)?.completed)) {
    errors.push('Người phụ trách đang tạm ngưng xếp vận động cho thành viên.');
  }
  if (limits && movement.some(item => item.detail?.intensity === 'hard')) {
    errors.push('Thành viên đã ghi giới hạn vận động. Không đặt cường độ cao.');
  }
  if (movement.reduce((sum, item) => sum + item.duration, 0) > 120) errors.push('Tổng thời gian vận động trong ngày tối đa 120 phút.');
  if (limits && movement.some(item => !original.activities.some(before => before.id === item.id))) {
    warnings.push('Thành viên có giới hạn vận động. Hãy xác nhận buổi tập mới phù hợp.');
  }
  if (recoveryStatus(member, day) === 'rest' && movement.some(item => item.detail?.intensity !== 'light')) {
    warnings.push('Ghi nhận gần nhất cho thấy thành viên cần nghỉ. Ưu tiên cường độ nhẹ.');
  }
  const work = active.filter(item => item.kind === 'work' || item.kind === 'focus' || item.kind === 'meeting' || item.icon === 'work')
    .reduce((sum, item) => sum + item.duration, 0);
  if (work > 12 * 60) warnings.push('Thời gian làm việc vượt 12 giờ trong ngày.');
  const sleepStart = minutesOf(member.profile?.sleepStart ?? '');
  if (sleepStart !== undefined && !sleep.length && !originalSleep.length && active.some(item => item.start + item.duration > sleepStart && !isSleep(item) && item.category !== 'recovery')) {
    warnings.push('Có hoạt động kéo dài qua giờ ngủ thường lệ.');
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

export interface DaySnapshot { override: DayPlan | null; baseline: DayPlan | null; week?: Omit<ProgramWeek, 'days'> }
export type ProgramSnapshot = Record<string, DaySnapshot>;

export function baselineWeek(member: MemberState, day: string) {
  return Object.values(member.weeks ?? {}).find(week => week.days[day]);
}

export function snapshotDays(member: MemberState, days: string[]): ProgramSnapshot {
  return Object.fromEntries(days.map(day => {
    const week = baselineWeek(member, day);
    return [day, {
      override: member.days[day] ?? null, baseline: week?.days[day] ?? null,
      ...(week && { week: { start: week.start, createdAt: week.createdAt, overview: week.overview, review: week.review } }),
    }];
  }));
}

export function changedProgramDays(before: MemberState, after: MemberState) {
  if (before.days === after.days && before.weeks === after.weeks) return [];
  const weekPlans = (state: MemberState) => Object.assign({}, ...Object.values(state.weeks ?? {}).map(week => week.days)) as Record<string, DayPlan>;
  const oldWeeks = weekPlans(before);
  const newWeeks = weekPlans(after);
  const days = new Set([...Object.keys(before.days), ...Object.keys(after.days), ...Object.keys(oldWeeks), ...Object.keys(newWeeks)]);
  const definition = (plan?: DayPlan) => plan && JSON.stringify({
    activities: plan.activities.map(item => ({ ...item, completed: undefined })),
    habits: plan.habits.map(item => ({ ...item, completed: undefined })),
  }, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
  return [...days].filter(day => {
    const a = before.days[day] ?? oldWeeks[day];
    const b = after.days[day] ?? newWeeks[day];
    return a !== b && definition(a) !== definition(b) ||
      oldWeeks[day] !== newWeeks[day] && definition(oldWeeks[day]) !== definition(newWeeks[day]);
  });
}

export function restoreSnapshot(member: MemberState, snapshot: ProgramSnapshot, at: number): MemberState {
  const days = { ...member.days };
  const weeks = { ...member.weeks };
  for (const [day, { override, baseline, week: entry }] of Object.entries(snapshot)) {
    if (override) days[day] = override;
    else delete days[day];
    const week = Object.values(weeks).find(entry => entry.days[day]);
    if (week && (!entry || entry.start === week.start)) {
      const weekDays = { ...week.days };
      if (baseline) weekDays[day] = baseline;
      else delete weekDays[day];
      if (Object.keys(weekDays).length) weeks[week.start] = { ...week, ...entry, days: weekDays };
      else delete weeks[week.start];
    } else if (baseline) {
      if (week) {
        const remaining = { ...week.days };
        delete remaining[day];
        if (Object.keys(remaining).length) weeks[week.start] = { ...week, days: remaining };
        else delete weeks[week.start];
      }
      const start = entry?.start ?? mondayOf(day);
      const destination = weeks[start] ?? { start, createdAt: at, days: {} };
      weeks[start] = { ...destination, ...entry, days: { ...destination.days, [day]: baseline } };
    }
  }
  return { ...member, days, weeks };
}

export function weekDays(monday: string) {
  return Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
}

export function currentWeek(at: number) {
  return bodyWeek(new Date(at));
}
