import { placeFlexible, sameActivity } from '../bana';
import type { DeferredWorkout, WorkoutPreview } from '../life-data';
import { planFor, programBaseline, type MemberState } from '../member-data';
import { isProtected, mondayOf, ordered, overlaps, shiftDay, type Activity } from '../plan';
import { unavailableSlots } from '../timelife';
import { movementWindow, recoveryStatus } from '../wellness';
import type { LifeClock } from './life-service';
import { lockFor } from '../coach';

export function findWorkoutMove(member: MemberState, sourceDay: string, sourceId: string, clock: LifeClock): WorkoutPreview | undefined {
  if (member.coach?.guidance === 'rest' || member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim()) return undefined;
  const baseline = programBaseline(member, sourceDay);
  const current = planFor(member, sourceDay, clock.today);
  const before = current.activities.find(item => item.id === sourceId);
  if (!baseline?.activities.some(item => item.id === sourceId && item.category === 'movement') || !before ||
    before.completed || before.locked || isProtected(before) || lockFor(member, sourceDay, before, clock.at) ||
    member.life?.deferred?.some(item => !item.undone && item.sourceDay === sourceDay && item.before.id === sourceId)) return undefined;
  if (!before.skipped && sourceDay === clock.today && before.start < clock.minute && before.start + before.duration > clock.minute) return undefined;
  const end = shiftDay(mondayOf(sourceDay), 6);
  for (let targetDay = shiftDay(sourceDay, 1); targetDay <= end; targetDay = shiftDay(targetDay, 1)) {
    if (targetDay < clock.today || !programBaseline(member, targetDay) || recoveryStatus(member, targetDay) === 'rest') continue;
    const plan = planFor(member, targetDay, clock.today);
    if (plan.activities.some(item => item.category === 'movement' && !item.skipped)) continue;
    const [open, close] = movementWindow(member, targetDay);
    const window = [Math.max(open, targetDay === clock.today ? clock.minute : 0), close] as const;
    const candidate = { ...before, skipped: false, window, id: `deferred-${sourceDay}-${sourceId}` };
    if (lockFor(member, targetDay, candidate, clock.at)) continue;
    if (candidate.id.length > 80 || [...plan.activities, ...plan.habits].some(item => item.id === candidate.id)) continue;
    const blocked = [...plan.activities.filter(item => !item.skipped), ...unavailableSlots(member, targetDay, clock.today)];
    const target = placeFlexible([candidate], blocked)?.[0]?.after;
    if (target && plan.activities.length < 288) return { sourceDay, targetDay, before, target };
  }
}

export function deferWorkout(member: MemberState, preview: WorkoutPreview, clock: LifeClock, id: string): MemberState {
  const before = planFor(member, preview.sourceDay, clock.today);
  const target = planFor(member, preview.targetDay, clock.today);
  const deferred: DeferredWorkout = { ...preview, id, at: clock.at };
  return {
    ...member, days: {
      ...member.days,
      [preview.sourceDay]: { ...before, activities: before.activities.map(item => item.id === preview.before.id ? { ...item, skipped: true } : item) },
      [preview.targetDay]: { ...target, activities: ordered([...target.activities, preview.target]) },
    },
    life: { ...member.life, deferred: [deferred, ...(member.life?.deferred ?? [])] },
  };
}

export function undoWorkoutMove(member: MemberState, id: string, clock: LifeClock): MemberState | undefined {
  const list = member.life?.deferred ?? [];
  const move = list.find(item => item.id === id && !item.undone);
  if (!move || move.targetDay < clock.today || move.targetDay === clock.today && move.target.start < clock.minute) return undefined;
  const from = planFor(member, move.sourceDay, clock.today);
  const to = planFor(member, move.targetDay, clock.today);
  const placed = to.activities.find(item => item.id === move.target.id);
  const original = from.activities.find(item => item.id === move.before.id);
  if (!placed || !original || lockFor(member, move.targetDay, placed, clock.at) || lockFor(member, move.sourceDay, original, clock.at) ||
    !sameActivity(placed, move.target) || !sameActivity(original, { ...move.before, skipped: true })) return undefined;
  if (!move.before.skipped && move.sourceDay >= clock.today) {
    const occupied = [...from.activities.filter(item => item.id !== original.id && !item.skipped), ...unavailableSlots(member, move.sourceDay, clock.today)];
    if (member.coach?.guidance === 'rest' || occupied.some(item => overlaps(item, move.before)) || recoveryStatus(member, move.sourceDay) === 'rest' ||
      member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim() || move.sourceDay === clock.today && move.before.start < clock.minute) return undefined;
  }
  // Keep an elapsed workout marked as skipped; only an upcoming, still-valid slot is restored.
  const restored: Activity = move.sourceDay < clock.today ? original : move.before;
  return { ...member, days: { ...member.days,
    [move.sourceDay]: { ...from, activities: from.activities.map(item => item.id === original.id ? restored : item) },
    [move.targetDay]: { ...to, activities: to.activities.filter(item => item.id !== placed.id) },
  }, life: { ...member.life, deferred: list.map(item => item.id === id ? { ...item, undone: true } : item) } };
}
