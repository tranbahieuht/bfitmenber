import { planFor, type MemberState } from '../member-data';
import { nextDayRestCarry } from '../onboarding';
import { isProtected, overlaps, protectedSlots, shiftDay, type Activity } from '../plan';
import { recoveryStatus } from '../wellness';
import { coachMode, dayFrozen } from '../coach';

function sameSchedule(before: Activity, after: Activity) {
  return before.start === after.start && before.duration === after.duration && before.title === after.title &&
    before.icon === after.icon && before.kind === after.kind && before.content === after.content &&
    before.protection === after.protection && before.category === after.category && before.origin === after.origin &&
    before.window?.[0] === after.window?.[0] && before.window?.[1] === after.window?.[1];
}

function stable(value?: object) {
  return value ? JSON.stringify(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b))) : '';
}

export function manualEditsAllowed(current: MemberState, incoming: MemberState, today: string, now = Date.now(), minute = 0) {
  if (Object.keys(current.days).some(day => !incoming.days[day])) return false;
  for (const [day, plan] of Object.entries(incoming.days)) {
    const original = planFor(current, day, today);
    if (JSON.stringify(original) === JSON.stringify(plan)) continue;
    if (dayFrozen(current, day, now) && plan.activities.length !== original.activities.length) return false;
    const nextById = new Map(plan.activities.map(item => [item.id, item]));
    const originalById = new Map(original.activities.map(item => [item.id, item]));
    for (const item of original.activities) {
      const next = nextById.get(item.id);
      const changed = !next || !sameSchedule(item, next);
      if (changed && (item.completed || day < today || day === today && item.start < minute ||
        coachMode(current) === 'MANUAL' && item.category)) return false;
      if (isProtected(item) && (!next || !sameSchedule(item, next) || next.locked !== item.locked || next.skipped !== item.skipped)) return false;
      if (item.category && (!next || next.content !== item.content || next.category !== item.category ||
        next.protection !== item.protection || (item.content && next.duration !== item.duration) ||
        (item.content && item.category !== 'movement' && next.skipped !== item.skipped))) return false;
      if (item.category === 'movement' && item.skipped && next && !next.skipped && day >= today &&
        (current.profile?.limits.trim() || current.life?.profile?.movementLimits?.trim() || recoveryStatus(current, day) === 'rest' ||
          current.life?.deferred?.some(move => !move.undone && move.sourceDay === day && move.before.id === item.id))) return false;
      if (item.locked && (!next || !sameSchedule(item, next) || next.skipped !== item.skipped)) return false;
      // Coach locks and coaching details can only be changed by an authorised admin.
      if (stable(next?.adminLock) !== stable(item.adminLock) || stable(next?.detail) !== stable(item.detail) ||
        item.adminLock && next?.locked !== item.locked) return false;
    }
    const protection = [...protectedSlots(current.protectedTime), ...protectedSlots(incoming.protectedTime),
      ...nextDayRestCarry({ ...current, days: incoming.days }, day)];
    const following = planFor({ ...current, days: incoming.days }, shiftDay(day, 1), today).activities;
    for (const item of plan.activities) {
      const before = originalById.get(item.id);
      if (!before && (item.category || item.protection || item.content || item.origin !== 'member' || item.adminLock || item.detail)) return false;
      if (before && (before.category !== item.category || before.protection !== item.protection ||
        (Boolean(before.category) && (before.window?.[0] !== item.window?.[0] || before.window?.[1] !== item.window?.[1])))) return false;
      if (before && sameSchedule(before, item) && !(before.skipped && !item.skipped)) continue;
      if (day < today || day === today && item.start < minute) return false;
      if (item.window && (item.start < item.window[0] || item.start + item.duration > item.window[1])) return false;
      if (!item.skipped && (protection.some(slot => overlaps(item, slot)) ||
        following.some(slot => !slot.skipped && slot.start < item.start + item.duration - 1440))) return false;
    }
    if (original.habits.length !== plan.habits.length || original.habits.some((item, index) => {
      const after = plan.habits[index];
      return item.id !== after.id || item.title !== after.title || item.category !== after.category;
    })) return false;
  }
  return true;
}
