import { applyProposal, sameActivity, type ScheduleProposal } from './bana';
import { autonomyOf, planFor, type MemberState } from './member-data';
import { lifeTimeZone } from './life-data';
import { recoveryStatus } from './wellness';
import { mondayOf, ordered, overlaps, isProtected, protectedSlots, type DayPlan } from './plan';
import { nextDayRestCarry, stageProgramForDay } from './onboarding';
import { unavailableSlots } from './timelife';
import { coachMode, proposalBlocked, type CoachLock, type CoachProposal } from './coach';

export function allowsAutomaticChange(member: MemberState, draft: ScheduleProposal) {
  const mode = autonomyOf(member);
  if (mode === 'manual' || coachMode(member) === 'MANUAL') return false;
  return draft.changes.length > 0 && !draft.workFrames && draft.changes.every(({ before, after }) =>
    before && before.window && !before.locked && before.category !== 'recovery' && before.duration === after.duration && before.content === after.content &&
      before.window[0] === after.window?.[0] && before.window[1] === after.window?.[1] &&
      (mode === 'adaptive' || (before.category === 'movement' && Math.abs(after.start - before.start) <= 30)));
}

export type ProposalDecision = 'applied' | 'dismissed' | 'stale' | 'duplicate' | 'pending';

export function scheduleLock(member: MemberState, draft: ScheduleProposal, at: number) {
  const frames = draft.workFrames;
  return proposalBlocked(member, draft.day, [...draft.changes,
    ...[...(frames?.before ?? []), ...(frames?.after ?? [])].map(after => ({ after }))], at);
}

// Queue only the server-computed plan. The original days, baseline and undo stack stay untouched.
export function requestScheduleReview(member: MemberState, draft: ScheduleProposal, plan: DayPlan, at: number,
  operation: NonNullable<CoachProposal['operation']> = 'apply'): MemberState {
  const coach = member.coach!;
  const undo = operation === 'undo';
  const proposal: CoachProposal = {
    id: crypto.randomUUID(), week: mondayOf(draft.day), at, trigger: 'schedule', status: 'pending',
    schedule: draft, operation, zone: lifeTimeZone(member.life), days: { [draft.day]: plan }, issues: [],
    summary: `${undo ? 'Hoàn tác' : 'Điều chỉnh'} lịch ngày ${draft.day} · ${draft.changes.length} thay đổi do thành viên yêu cầu.`,
  };
  const previous = coach.proposals.filter(item => item.status === 'pending');
  const decided = coach.proposals.filter(item => item.status !== 'pending').slice(0, 12);
  return { ...member, coach: { ...coach, updatedAt: at, proposals: [proposal, ...previous, ...decided] },
    decisions: undo ? member.decisions : { ...member.decisions, [draft.id]: 'pending' } };
}

export function elapsedChange(draft: ScheduleProposal, today: string, minute: number) {
  return draft.day < today || draft.day === today && draft.changes.some(({ before, after }) =>
    after.start < minute || before && before.start < minute);
}

export function recordSchedule(member: MemberState, draft: ScheduleProposal, plan: DayPlan, at: number): MemberState {
  return {
    ...member,
    decisions: { ...member.decisions, [draft.id]: 'applied' },
    days: { ...member.days, [draft.day]: plan },
    undo: { ...member.undo, [draft.day]: draft },
    history: [{ proposal: draft, at }, ...(member.history ?? [])],
  };
}

export function validateSchedule(member: MemberState, draft: ScheduleProposal, today: string) {
  if (draft.changes.some(change => change.after.category === 'movement') &&
    (member.coach?.guidance === 'rest' || recoveryStatus(member, draft.day) === 'rest' ||
      member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim())) return undefined;
  const plan = planFor(member, draft.day, today);
  const carry = unavailableSlots(member, draft.day, today);
  const frames = draft.workFrames;
  if (!frames) return applyProposal(plan, draft, member.protectedTime, carry);
  if (!frames.before.every(frame => plan.activities.some(item => sameActivity(item, frame)))) return undefined;
  const effective = { ...plan, activities: plan.activities.filter(item => !frames.before.some(frame => frame.id === item.id)) };
  const updated = applyProposal(effective, draft, member.protectedTime, carry);
  if (!updated) return undefined;
  const activities = ordered([...updated.activities, ...frames.after]);
  const active = activities.filter(item => !item.skipped);
  return active.some((item, index) => index > 0 && overlaps(item, active[index - 1])) ? undefined : { ...updated, activities };
}

export function decideSchedule(member: MemberState, draft: ScheduleProposal, accept: boolean, today: string, now: number, elapsed = false): { state: MemberState; decision: ProposalDecision; blocked?: CoachLock } {
  if (member.decisions[draft.id]) return { state: member, decision: 'duplicate' };
  // Coach locks are checked when the change is applied, not only when it was suggested.
  const blocked = accept ? scheduleLock(member, draft, now) : undefined;
  if (blocked) return { state: { ...member, decisions: { ...member.decisions, [draft.id]: 'stale' } }, decision: 'stale', blocked };
  const mayApply = accept && !elapsed && draft.day >= today && (!draft.expiresAt || draft.expiresAt > now);
  const work = draft.changes.some(change => change.after.origin === 'member' && !change.after.category);
  const scheduledMember = mayApply && work ? stageProgramForDay(member, draft.day, today, now) : member;
  const plan = mayApply ? validateSchedule(scheduledMember, draft, today) : undefined;
  if (plan && coachMode(member) === 'MANUAL') {
    return { decision: 'pending', state: requestScheduleReview(member, draft, plan, now) };
  }
  const decision = !accept ? 'dismissed' : plan ? 'applied' : 'stale';
  return { decision, state: plan ? recordSchedule(scheduledMember, draft, plan, now)
    : { ...member, decisions: { ...member.decisions, [draft.id]: decision } } };
}

export function reverseSchedule(member: MemberState, day: string, today: string, now = Date.now(), minute = 0): { state: MemberState; draft?: ScheduleProposal; error?: string } {
  if (day < today) return { state: member, error: 'Lịch đã qua được giữ nguyên trong hành trình.' };
  const draft = member.undo[day];
  if (!draft) return { state: member, error: 'Chưa có thay đổi nào để hoàn tác.' };
  if (elapsedChange(draft, today, minute)) return { state: member, error: 'Hoạt động đã bắt đầu. Mình giữ nguyên lịch đã ghi nhận.' };
  if (draft.changes.some(change => change.before?.category === 'movement') && (member.coach?.guidance === 'rest' ||
      recoveryStatus(member, day) === 'rest' || member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim())) {
    return { state: member, error: 'Lịch cũ không còn phù hợp với giới hạn vận động hiện tại.' };
  }
  if (scheduleLock(member, draft, now)) return { state: member, error: 'Lịch đã được người phụ trách khóa.' };
  const current = planFor(member, day, today);
  const frames = draft.workFrames;
  if (frames?.after.some(frame => !current.activities.some(item => item.id === frame.id && sameActivity(item, frame)))) {
    return { state: member, error: 'Khung làm việc đã được cập nhật. Hãy kiểm tra lịch hiện tại.' };
  }
  const activities = current.activities.filter(item => !frames?.after.some(frame => frame.id === item.id));
  const protection = [...protectedSlots(member.protectedTime), ...nextDayRestCarry(member, day)];
  for (const { before, after } of draft.changes) {
    const index = activities.findIndex(item => item.id === after.id);
    const item = activities[index];
    if (!item || item.start !== after.start || item.duration !== after.duration || item.content !== after.content || item.title !== after.title ||
      (item.locked && !after.locked) || isProtected(item) || item.skipped || item.completed) {
      return { state: member, error: 'Hoạt động đã thay đổi hoặc được đánh dấu hoàn thành.' };
    }
    if (before) {
      const window = JSON.stringify(item.window) === JSON.stringify(after.window) ? before.window : item.window;
      if (protection.some(slot => overlaps(before, slot))) {
        return { state: member, error: 'Khung giờ cũ hiện được bảo vệ.' };
      }
      activities[index] = { ...item, ...before, window };
    } else {
      activities.splice(index, 1);
    }
  }
  if (frames?.before.some(frame => protection.some(slot => overlaps(frame, slot)) || activities.some(item => item.id === frame.id))) {
    return { state: member, error: 'Khung làm việc cũ đã thay đổi hoặc hiện được bảo vệ.' };
  }
  const restored = ordered([...activities, ...(frames?.before ?? [])]);
  const active = restored.filter(item => !item.skipped);
  if (active.some((item, index) => index > 0 && active[index - 1].start + active[index - 1].duration > item.start)) {
    return { state: member, error: 'Khung giờ cũ hiện trùng với một hoạt động khác.' };
  }
  const undo = { ...member.undo };
  delete undo[day];
  const history = member.history?.map(record => record.proposal.id === draft.id ? { ...record, undone: true } : record);
  const earlier = history?.find(record => record.proposal.day === day && !record.undone);
  if (earlier) undo[day] = earlier.proposal;
  return {
    draft,
    state: {
      ...member, undo,
      decisions: { ...member.decisions, [draft.id]: 'undone' },
      days: { ...member.days, [day]: { ...current, activities: restored } },
      history,
    },
  };
}
