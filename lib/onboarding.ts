import type { MemberProfile } from './member-data';
import { demoPlan, minutesOf, ordered, protectedSlots, type Activity, type DayPlan } from './plan';

export const blankProfile: MemberProfile = {
  goal: '', routine: '', workStart: '', workEnd: '', fixed: '', movement: '', meals: '', sleepStart: '', sleepEnd: '', limits: '',
};

export function starterPlan(profile: MemberProfile): DayPlan {
  const plan = demoPlan(false);
  const workStart = minutesOf(profile.workStart);
  const workEnd = minutesOf(profile.workEnd);
  const sleepStart = minutesOf(profile.sleepStart);
  const sleepEnd = minutesOf(profile.sleepEnd);
  const bedtime = sleepStart !== undefined && sleepEnd !== undefined && sleepStart !== sleepEnd
    ? [sleepStart, sleepEnd] as const : [1350, 420] as const;
  const resting = protectedSlots(bedtime);
  const sleepDuration = (bedtime[1] - bedtime[0] + 1440) % 1440;
  const sleep: Activity = { id: 'sleep', title: 'Ngủ & phục hồi', icon: 'moon', start: bedtime[0], duration: sleepDuration, category: 'recovery', completed: false, locked: true };
  const hasWorkWindow = workStart !== undefined && workEnd !== undefined && workEnd > workStart;
  const allowed = plan.activities.filter(item => item.id !== 'sleep' && (!hasWorkWindow || item.id !== 'focus') &&
    !resting.some(slot => item.start < slot.start + slot.duration && item.start + item.duration > slot.start));
  const work: Activity[] = [];
  if (hasWorkWindow) {
    let open = workStart;
    for (const slot of ordered([...resting, ...allowed, { ...sleep, id: 'work-end', start: workEnd, duration: 1 }])) {
      if (slot.start >= workEnd) {
        if (open < workEnd) work.push(workBlock(open, workEnd, work.length));
        break;
      }
      const end = Math.min(slot.start, workEnd);
      if (end > open) work.push(workBlock(open, end, work.length));
      open = Math.max(open, slot.start + slot.duration);
    }
  }
  return { ...plan, activities: ordered([...allowed, ...work, sleep]) };
}

function workBlock(start: number, end: number, index: number): Activity {
  return { id: `work-${index}`, title: 'Làm việc', icon: 'work', kind: 'work', start, duration: end - start, completed: false };
}
