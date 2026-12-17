import { proposal, sameActivity } from './bana';
import { planFor, type MemberState } from './member-data';
import { activityKinds, ordered, type Activity, type ActivityKind } from './plan';
import { optimizeTasks, taskActivityId, taskOccurs, unavailableSlots } from './timelife';
import { lockFor } from './coach';
import { plannedBreaks, recoveryStatus } from './wellness';
import { planWorkBlock, trimWorkFrames, workFrames } from './work-block';

const kinds = { work: 'work', study: 'focus', meeting: 'meeting', personal: 'personal' } as const satisfies Record<string, ActivityKind>;

export function planMemberDay(member: MemberState, day: string, today: string, minute: number, at = Date.now()) {
  const current = planFor(member, day, today);
  const originalFrames = workFrames(member, day, current.activities);
  const earliest = day === today ? minute : 0;
  let working = current;
  const withPlan = (activities: Activity[]) => ({ ...member, days: { ...member.days, [day]: { ...current, activities } } });
  const anchors = (member.life?.tasks ?? []).filter(task => taskOccurs(task, day) && task.start !== undefined && task.duration &&
    !task.dependencies.length && !current.activities.some(item => item.id === taskActivityId(task.id)));
  anchors.sort((a, b) => a.start! - a.travel - (b.start! - b.travel));
  for (const task of anchors) {
    const id = taskActivityId(task.id);
    const start = task.start!;
    const end = start + task.duration!;
    if (start - task.travel < earliest || end > (task.deadline ?? 1440) || end > 1440) continue;
    const kind = kinds[task.kind];
    const candidate = planWorkBlock(withPlan(working.activities), day, today, minute,
      { title: task.title, start: start - task.travel, end, kind }, id);
    if ('error' in candidate) continue;
    if (!task.travel) {
      working = candidate.plan;
      continue;
    }
    const travel: Activity = { id: `${id}-travel`, title: 'Di chuyển', start: start - task.travel, duration: task.travel,
      completed: false, kind: 'personal', icon: 'event', origin: 'member' };
    const activities = candidate.plan.activities.map(item => item.id === id
      ? { ...item, start, duration: task.duration!, kind, icon: activityKinds[kind].icon } : item);
    working = { ...candidate.plan, activities: ordered([...activities, travel]) };
  }

  const flexibleFrames = workFrames(member, day, working.activities).filter(frame => !frame.locked && frame.start >= earliest);
  const optimized = optimizeTasks(withPlan(working.activities.filter(item => !flexibleFrames.includes(item))), day, today, minute);
  // A parsed workout must not bypass a subsequent rest instruction or a group lock
  // simply because flexible task intake represents it as a personal errand.
  const movement = (member.life?.tasks ?? []).filter(task => taskOccurs(task, day) && task.source === 'bana' &&
    task.kind === 'personal' && task.title === 'Tập luyện' && !current.activities.some(item => item.id === taskActivityId(task.id)));
  if (movement.length && (member.coach?.guidance === 'rest' || recoveryStatus(member, day) === 'rest' ||
    member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim() ||
    current.activities.some(item => item.category === 'movement' && item.locked) ||
    lockFor(member, day, { id: '', category: 'movement' }, at))) {
    const unscheduled = movement.map(task => ({ id: task.id, title: task.title, reason: 'protected' as const, canDefer: false }));
    return { plan: { ...optimized, status: 'infeasible' as const, changes: [], unscheduled }, draft: proposal(day, current, []) };
  }
  const additions = optimized.changes.map(change => change.after);
  const adjustedFrames = trimWorkFrames(flexibleFrames, additions);
  const scheduled = ordered([
    ...working.activities.filter(item => !adjustedFrames.before.includes(item)), ...adjustedFrames.after, ...additions,
  ]);
  const reserved = unavailableSlots(member, day, today);
  const anchorsPlaced = working !== current;
  const breaks = anchorsPlaced || additions.length ? plannedBreaks(member, day, scheduled, reserved, earliest) : [];
  const activities = ordered([...scheduled, ...breaks]);
  const finalFrames = workFrames(member, day, activities);
  const changedFrames = (from: Activity[], to: Activity[]) => from.filter(item => !to.some(other => sameActivity(item, other)));
  const frames = { before: changedFrames(originalFrames, finalFrames), after: changedFrames(finalFrames, originalFrames) };
  const original = new Map(current.activities.map(item => [item.id, item]));
  const changes = activities.filter(item => !finalFrames.includes(item)).flatMap(after => {
    const before = original.get(after.id);
    return before && sameActivity(before, after) ? [] : [{ before, after }];
  });
  const draft = proposal(day, { ...current, activities: current.activities.filter(item => !frames.before.includes(item)) }, changes);
  if (frames.before.length) draft.workFrames = frames;
  return { plan: { ...optimized, changes }, draft };
}
