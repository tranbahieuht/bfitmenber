import { applyProposal, placeFlexible, proposal, type ScheduleProposal } from './bana';
import { recordSchedule } from './member-actions';
import { planFor, programBaseline, type MemberState } from './member-data';
import { nextDayRestCarry } from './onboarding';
import { activityKinds, canEditActivity, isPending, isProtected, isSleep, isWorkActivity, minutesOf, ordered, overlaps, protectedSlots, shiftDay, validDay, type Activity } from './plan';
import { recoveryStatus } from './wellness';

export interface WorkBlock {
  title: string;
  start: number;
  end: number;
  kind?: 'work' | 'meeting' | 'focus';
  edit?: Pick<Activity, 'id' | 'title' | 'start' | 'duration'>;
}

export function usesWorkBlock(activity: Activity) {
  return activity.origin === 'member' && isWorkActivity(activity) && isPending(activity) && canEditActivity(activity);
}

export function saveWorkBlock(member: MemberState, day: string, today: string, minute: number, input: WorkBlock, now: number):
  { state: MemberState; error: string } | { state: MemberState; moved: string[]; draft?: ScheduleProposal } {
  const fail = (error: string) => ({ state: member, error });
  const { start, end, edit } = input;
  const title = input.title.trim();
  if (!title || title.length > 80 || /[\r\n]/.test(title)) return fail('Nhập tên công việc từ 1 đến 80 ký tự.');
  if (!validDay(day) || day < today || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end >= 1440 || end <= start) {
    return fail('Chọn giờ kết thúc sau giờ bắt đầu trong một ngày từ hôm nay.');
  }
  const current = planFor(member, day, today);
  const before = edit && current.activities.find(item => item.id === edit.id);
  if (edit && (!before || !usesWorkBlock(before) || edit.title !== before.title || edit.start !== before.start || edit.duration !== before.duration)) {
    return fail('Công việc đã thay đổi. Hãy mở lại để chỉnh sửa.');
  }
  if (before?.title === title && before.start === start && before.start + before.duration === end) return { state: member, moved: [] };
  const earliest = day === today ? minute : 0;
  if (end <= earliest || before && before.start + before.duration <= earliest) {
    return fail('Chọn một khung công việc chưa kết thúc.');
  }

  const kind = before?.kind ?? input.kind ?? 'work';
  const after: Activity = {
    id: before?.id ?? crypto.randomUUID(), title, start, duration: end - start, completed: false,
    kind, icon: before?.icon ?? activityKinds[kind].icon, origin: 'member',
  };
  const previous = shiftDay(day, -1);
  const carry = member.sample === false ? nextDayRestCarry(member, day)
    : planFor(member, previous, today).activities.flatMap(item => !item.skipped && item.start + item.duration > 1440
      ? [{ ...item, start: 0, duration: item.start + item.duration - 1440 }] : []);
  const sleepStart = minutesOf(member.profile?.sleepStart ?? '');
  const sleepEnd = minutesOf(member.profile?.sleepEnd ?? '');
  const missingSleep = !current.activities.some(isSleep) && sleepStart !== undefined && sleepEnd !== undefined
    ? protectedSlots([sleepStart, sleepEnd]) : [];
  const rest = [...carry, ...missingSleep];
  const protectedBlocks = [...protectedSlots(member.protectedTime), ...rest];
  if (protectedBlocks.some(slot => overlaps(after, slot))) return fail('Giờ công việc trùng với giấc ngủ hoặc khung nghỉ được bảo vệ. Hãy chọn giờ khác.');

  // Programme work frames represent availability. Concrete jobs and moved health activities take their place within that frame.
  const baseline = programBaseline(member, day)?.activities;
  const frames = current.activities.filter(item => {
    const [, originalId] = /^(work-\d+)(?:-at-\d+)?$/.exec(item.id) ?? [];
    const original = originalId && baseline?.find(candidate => candidate.id === originalId);
    return original && isPending(item) && !item.origin && item.kind === 'work' && !item.category &&
      item.title === original.title && item.start >= original.start && item.start + item.duration <= original.start + original.duration &&
      (item.protection === 'fixed' || !item.locked);
  });
  const activities = current.activities.filter(item => !frames.includes(item));
  const others = activities.filter(item => item.id !== after.id && !item.skipped);
  const conflicts = others.filter(item => overlaps(item, after));
  const blocked = conflicts.find(item => item.locked || isProtected(item) || !isPending(item) || !item.window ||
    item.start < earliest || (item.category !== 'nutrition' && item.category !== 'movement' && item.category !== 'wellbeing' &&
      !(member.sample !== false && item.id === 'focus' && !item.origin)));
  if (blocked) return fail(`Giờ này trùng với “${blocked.title}”. Hãy chọn khung giờ khác.`);

  const occupied = [...others.filter(item => !conflicts.includes(item)), ...protectedBlocks, after];
  const movable = conflicts.map(item => ({
    ...item, window: [Math.max(item.window![0], earliest), item.window![1]] as const,
  }));
  let moves = placeFlexible(movable, occupied);
  const canShorten = recoveryStatus(member, day) !== 'rest' &&
    !member.profile?.limits.trim() && !member.life?.profile?.movementLimits?.trim() && movable.some(item => item.category === 'movement');
  if (!moves && canShorten) {
    for (const length of [15, 10, 5, 3]) {
      const shorter = movable.map(item => item.category === 'movement' && item.duration > length
        ? { ...item, duration: length, content: 'movement-short' as const, title: 'Vận động ngắn, nhịp nhẹ' } : item);
      moves = placeFlexible(shorter, occupied, { remaining: 1200 });
      if (moves) break;
    }
  }
  if (!moves) return fail('BANA chưa tìm được chỗ cho hoạt động bị trùng. Hãy chia công việc hoặc chuyển buổi tập sang ngày khác để giữ thời gian ăn và nghỉ.');
  const updated = [{ before, after }, ...moves.map(move => {
    const original = conflicts.find(item => item.id === move.after.id)!;
    return { before: original, after: { ...move.after, window: original.window } };
  })];
  const effectivePlan = { ...current, activities };
  const draft = proposal(day, effectivePlan, updated);
  const planned = applyProposal(effectivePlan, draft, member.protectedTime, rest);
  if (!planned) return fail('Khung công việc này không thể lưu cùng lịch hiện tại. Hãy chọn giờ khác.');

  const blocks = ordered(updated.map(change => change.after));
  const affected = frames.filter(frame => blocks.some(block => overlaps(frame, block)));
  const remaining = affected.flatMap(frame => {
    const segments: Activity[] = [];
    const frameEnd = frame.start + frame.duration;
    const baseId = frame.id.split('-at-')[0];
    let open = frame.start;
    for (const block of blocks.filter(item => overlaps(frame, item))) {
      if (block.start > open) segments.push({ ...frame, start: open, duration: block.start - open });
      open = Math.max(open, block.start + block.duration);
    }
    if (open < frameEnd) segments.push({ ...frame, start: open, duration: frameEnd - open });
    return segments.map((segment, index) => index === 0 ? segment : { ...segment, id: `${baseId}-at-${segment.start}` });
  });
  const final = ordered([...planned.activities, ...frames.filter(frame => !affected.includes(frame)), ...remaining]);
  if (final.length > 288) return fail('Lịch ngày này đã đầy. Hãy gộp hoặc xóa bớt một số mục.');
  if (affected.length) draft.workFrames = { before: affected, after: remaining };
  return { state: recordSchedule(member, draft, { ...planned, activities: final }, now), moved: moves.map(move => move.after.id), draft };
}
