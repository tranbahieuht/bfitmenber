import { type ScheduleChange } from './bana';
import { type LifeTask } from './life-data';
import { planFor, type MemberState } from './member-data';
import { nextDayRestCarry } from './onboarding';
import { activityKinds, isSleep, minutesOf, ordered, overlaps, protectedSlots, weekdayOf, type Activity } from './plan';

const priorities = { high: 3, normal: 2, low: 1 };
const energyLevels = { high: 3, medium: 2, low: 1 };
const kinds = { work: 'work', study: 'focus', personal: 'personal', meeting: 'meeting' } as const;

export interface SchedulingWeights {
  priority: number;
  time: number;
  changes: number;
  splits: number;
  energy: number;
}

export const defaultSchedulingWeights: SchedulingWeights = { priority: 1000, time: 1, changes: 8, splits: 25, energy: 30 };

export function taskOccurs(task: LifeTask, day: string) {
  return task.day === day || Boolean(task.repeat && day > task.day && (!task.repeat.until || day <= task.repeat.until) &&
    task.repeat.days.includes(weekdayOf(day)));
}

export function taskActivityId(id: string) { return `task-${id}`; }

function taskEvents(activities: Activity[], id: string) {
  const prefix = taskActivityId(id);
  return activities.filter(item => item.id === prefix || item.id.startsWith(`${prefix}-`) && /-\d+$/.test(item.id));
}

export function unavailableSlots(member: MemberState, day: string, today: string) {
  const plan = planFor(member, day, today);
  const from = minutesOf(member.profile?.sleepStart ?? '');
  const to = minutesOf(member.profile?.sleepEnd ?? '');
  const sleep = from !== undefined && to !== undefined && !plan.activities.some(isSleep) ? protectedSlots([from, to]) : [];
  return [...protectedSlots(member.protectedTime), ...nextDayRestCarry(member, day), ...sleep];
}

export function freeSlots(occupied: Activity[], from: number, until = 1440) {
  const slots: [number, number][] = [];
  let start = from;
  for (const item of ordered(occupied.filter(activity => !activity.skipped))) {
    if (start < item.start && start < until) slots.push([start, Math.min(until, item.start)]);
    start = Math.max(start, item.start + item.duration);
  }
  if (start < until) slots.push([start, until]);
  return slots;
}

interface Unscheduled {
  id: string;
  title: string;
  reason: 'duration' | 'dependency' | 'capacity' | 'protected';
  canDefer: boolean;
}

export interface TimeLifePlan {
  status: 'feasible' | 'partial' | 'infeasible';
  alternatives: number;
  changes: ScheduleChange[];
  unscheduled: Unscheduled[];
}

function activity(task: LifeTask, start: number, duration: number, segment: number): Activity {
  const kind = kinds[task.kind];
  return {
    id: `${taskActivityId(task.id)}${segment ? `-${segment}` : ''}`, title: task.title, start, duration,
    completed: false, kind, icon: activityKinds[kind].icon, origin: 'member',
  };
}

function candidates(task: LifeTask, busy: Activity[], earliest: number, preferred: number) {
  const duration = task.duration!;
  const deadline = task.deadline ?? 1440;
  if (task.start !== undefined) {
    return task.start >= earliest + task.travel && task.start + duration <= deadline &&
      busy.every(item => !overlaps(item, { start: task.start! - task.travel, duration: duration + task.travel }))
      ? [[activity(task, task.start, duration, 0)]] : [];
  }
  const slots = freeSlots(busy, earliest, deadline);
  const options = slots.flatMap(([start, end]) => {
    const first = start + task.travel;
    const last = end - duration;
    if (first > last) return [];
    const closest = Math.min(last, Math.max(first, preferred));
    return [...new Set([first, closest])].map(candidate => [activity(task, candidate, duration, 0)]);
  });
  if (task.split && task.minimum && !task.travel && !options.length) {
    let left = duration;
    const pieces: Activity[] = [];
    for (const [start, end] of slots) {
      let length = Math.min(left, end - start);
      if (length < left && left - length < task.minimum) length = left - task.minimum;
      if (length < task.minimum) continue;
      pieces.push(activity(task, start, length, pieces.length));
      left -= length;
      if (!left) return [pieces];
    }
  }
  return options;
}

export function optimizeTasks(member: MemberState, day: string, today: string, minute: number,
  weights: SchedulingWeights = defaultSchedulingWeights): TimeLifePlan {
  const plan = planFor(member, day, today);
  const occupied = [...plan.activities.filter(item => !item.skipped), ...unavailableSlots(member, day, today)];
  const earliest = day === today ? minute : 0;
  const check = member.life?.checkIns?.[day];
  const lowEnergy = (check?.energy ?? 3) <= 2 || member.checkIns?.[day] === 'tired';
  const tasks = (member.life?.tasks ?? []).filter(task => taskOccurs(task, day));
  const placed = new Map<string, number>();
  const prior = (member.life?.tasks ?? []).filter(task => task.day < day);
  const previousPlans = Object.entries(member.days).filter(([date]) => date < day).map(([, dayPlan]) => dayPlan);
  for (const task of prior) {
    if (previousPlans.some(dayPlan => {
      const events = taskEvents(dayPlan.activities, task.id);
      return events.length > 0 && events.every(item => item.completed && !item.skipped);
    })) placed.set(task.id, 0);
  }
  const remaining = tasks.filter(task => {
    const events = taskEvents(plan.activities, task.id);
    if (!events.length) return true;
    if (events.every(item => !item.skipped)) placed.set(task.id, Math.max(...events.map(item => item.start + item.duration)));
    else placed.delete(task.id);
    return false;
  });
  const deadlineOrder = (a: LifeTask, b: LifeTask) => (a.deadline ?? 1440) - (b.deadline ?? 1440);
  const priorityOrder = (a: LifeTask, b: LifeTask) => priorities[b.priority] - priorities[a.priority];
  const hardOrder = (a: LifeTask, b: LifeTask) => Number(b.start !== undefined) - Number(a.start !== undefined);
  const orders = [
    [...remaining].sort((a, b) => hardOrder(a, b) || deadlineOrder(a, b) || priorityOrder(a, b)),
    [...remaining].sort((a, b) => hardOrder(a, b) || priorityOrder(a, b) || deadlineOrder(a, b)),
    [...remaining].sort((a, b) => hardOrder(a, b) || (b.duration ?? 0) - (a.duration ?? 0)),
  ];

  const alternatives = orders.map(queue => {
    const endTimes = new Map(placed);
    const busy = [...occupied];
    const changes: ScheduleChange[] = [];
    const unscheduled: Unscheduled[] = [];
    let score = 0;
    while (queue.length) {
      const index = queue.findIndex(task => task.dependencies.every(id => endTimes.has(id)));
      if (index < 0) {
        unscheduled.push(...queue.map(task => ({ id: task.id, title: task.title, reason: 'dependency' as const, canDefer: task.defer && task.start === undefined })));
        break;
      }
      const task = queue.splice(index, 1)[0];
      const first = Math.max(earliest, ...task.dependencies.map(id => endTimes.get(id)!));
      const preferred = Math.max(first, energyLevels[task.energy] > 2 && !lowEnergy ? 9 * 60 : 14 * 60);
      const cost = (items: Activity[]) => Math.abs(items[0].start - preferred) * weights.time +
        (items.length - 1) * weights.splits + (lowEnergy && task.energy === 'high' ? weights.energy : 0);
      const option = task.duration ? candidates(task, busy, first, preferred).sort((a, b) => cost(a) - cost(b))[0] : undefined;
      if (!option) {
        unscheduled.push({ id: task.id, title: task.title, reason: task.duration ? 'capacity' : 'duration', canDefer: task.defer && task.start === undefined });
        continue;
      }
      if (task.travel) {
        const travel: Activity = {
          id: `${taskActivityId(task.id)}-travel`, title: 'Di chuyển', start: option[0].start - task.travel, duration: task.travel,
          kind: 'personal', icon: 'event', completed: false, origin: 'member',
        };
        option.unshift(travel);
      }
      busy.push(...option);
      changes.push(...option.map(after => ({ after })));
      const last = option[option.length - 1];
      endTimes.set(task.id, last.start + last.duration);
      score += priorities[task.priority] * weights.priority - cost(option) - weights.changes * option.length;
    }
    return { score, changes, unscheduled, blocked: unscheduled.filter(task => !task.canDefer).length };
  });
  const best = alternatives.sort((a, b) => a.blocked - b.blocked || b.score - a.score)[0];
  return { status: best.blocked ? 'infeasible' : best.unscheduled.length ? 'partial' : 'feasible',
    alternatives: new Set(alternatives.map(item => JSON.stringify(item.changes))).size,
    changes: best.changes, unscheduled: best.unscheduled };
}
