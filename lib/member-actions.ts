import { applyProposal, type ScheduleProposal } from './bana';
import { autonomyOf, planFor, type MemberState } from './member-data';
import { ordered } from './plan';

export function allowsAutomaticChange(member: MemberState, draft: ScheduleProposal) {
  const mode = autonomyOf(member);
  if (mode === 'manual') return false;
  if (draft.minor) return true;
  return mode === 'adaptive' && draft.changes.every(({ before, after }) =>
    before && before.window && !before.locked && before.category !== 'recovery' && before.duration === after.duration);
}

export type ProposalDecision = 'applied' | 'dismissed' | 'stale' | 'duplicate';

export function decideSchedule(member: MemberState, draft: ScheduleProposal, accept: boolean, today: string, now: number): { state: MemberState; decision: ProposalDecision } {
  if (member.decisions[draft.id]) return { state: member, decision: 'duplicate' };
  const plan = accept ? applyProposal(planFor(member, draft.day, today), draft, member.protectedTime) : undefined;
  const decision = !accept ? 'dismissed' : plan ? 'applied' : 'stale';
  const decisions: MemberState['decisions'] = { ...member.decisions, [draft.id]: decision };
  if (!plan) return { state: { ...member, decisions }, decision };
  return {
    decision,
    state: {
      ...member, decisions,
      days: { ...member.days, [draft.day]: plan },
      undo: { ...member.undo, [draft.day]: draft },
      history: [{ proposal: draft, at: now }, ...(member.history ?? [])],
    },
  };
}

export function reverseSchedule(member: MemberState, day: string, today: string): { state: MemberState; draft?: ScheduleProposal; error?: string } {
  const draft = member.undo[day];
  if (!draft) return { state: member, error: 'Chưa có thay đổi nào để hoàn tác.' };
  const current = planFor(member, day, today);
  const activities = [...current.activities];
  for (const { before, after } of draft.changes) {
    const index = activities.findIndex(item => item.id === after.id);
    const item = activities[index];
    if (!item || item.start !== after.start || item.duration !== after.duration || (item.locked && !after.locked) || (!before && item.completed)) {
      return { state: member, error: 'Hoạt động đã thay đổi hoặc được đánh dấu hoàn thành.' };
    }
    if (before) {
      const window = JSON.stringify(item.window) === JSON.stringify(after.window) ? before.window : item.window;
      activities[index] = { ...item, start: before.start, duration: before.duration, window };
    } else {
      activities.splice(index, 1);
    }
  }
  const restored = ordered(activities);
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
