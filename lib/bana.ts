import { isPending, isProtected, ordered, overlaps, protectedSlots, type Activity, type DayPlan } from './plan';
import type { TaskIntakeDraft } from './life-data';
import type { PendingTurn } from './bana-conversation';

export interface ScheduleChange {
  before?: Activity;
  after: Activity;
}

export interface ScheduleProposal {
  id: string;
  day: string;
  basis: string;
  changes: ScheduleChange[];
  minor: boolean;
  expiresAt?: number;
  workFrames?: { before: Activity[]; after: Activity[] };
}

export interface BanaResponse {
  text: string;
  proposal?: ScheduleProposal;
}

export interface ChatEntry {
  id: string;
  role: 'member' | 'bana';
  text: string;
  proposal?: ScheduleProposal;
  replyTo?: string;
  taskDraft?: TaskIntakeDraft;
  // Only set by the server, scoped to this member's conversation.
  pending?: PendingTurn;
}

export function plain(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

const spokenHours: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7,
  tam: 8, chin: 9, muoi: 10, 'muoi mot': 11, 'muoi hai': 12 };

export function normalizeTimeWords(value: string) {
  return value.replace(/\b(?:muoi mot|muoi hai|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)(?=\s+(?:gio|tieng|ruoi|phut)\b)/g,
    word => String(spokenHours[word])).replace(/\b(?:nua tieng|nua gio)\b/g, '30 phut');
}

export function requestedTiming(value: string) {
  const normalized = normalizeTimeWords(value).replace(/\b\d{4}-\d{2}-\d{2}\b/g, '').replace(/(\d)\s*(?:p|ph|min)\b/g, '$1 phut');
  // Remove duration expressions before scanning wall times. "2 tiếng" and "lúc 2 giờ" differ.
  const hours = normalized.match(/\b(?:(\d{1,2})\s*tieng|(?:trong|keo dai|con|mat)\s+(\d{1,2})\s*(?:gio|h))(?:(?:\s*(\d{1,2})\s*phut)|\s*(ruoi))?\b/);
  const minutes = normalized.replace(/\b(\d{1,2})\s*(?:gio|h|:)\s*(\d{1,2})\s*phut\b/g, '$1:$2').match(/\b(\d{1,4})\s*phut\b/);
  const duration = hours ? Number(hours[1] ?? hours[2]) * 60 + Number(hours[3] ?? (hours[4] ? 30 : 0)) : minutes ? Number(minutes[1]) : undefined;
  const source = (hours ? normalized.replace(hours[0], '') : normalized)
    .replace(/\b(\d{1,2})\s*(?:h|gio)?\s*ruoi\b/g, '$1:30')
    .replace(/\b(\d{1,2})\s*(?=[–—-]\s*\d{1,2}(?:h|:| gio))/g, '$1h')
    .replace(/\b(luc|tu|den|truoc|vao)\s+(\d{1,2})(?=\s*(?:[.,!?]|$|den\b|toi\b|sang\b|chieu\b|gio sau\b))/g, '$1 $2h');
  const tokens = [...source.matchAll(/\b(\d{1,2})(?:\s*(?:h|:|gio)\s*(\d{1,2})?|(?=\s*(?:sang|chieu|toi)\b))(?:\s*(sang|chieu|toi)\b(?!\s*\d))?(?!\d)/g)];
  const period = source.match(/\b(?:buoi )?(chieu|toi) (?:nay|ni|mai)\b/)?.[1];
  const times = tokens.map(([, hour, minute, suffix]) => {
    const h = Number(hour);
    const m = Number(minute ?? 0);
    const pm = suffix === 'chieu' || suffix === 'toi' || !suffix && Boolean(period);
    return h < 24 && m < 60 ? (pm && h < 12 ? h + 12 : h) * 60 + m : undefined;
  });
  let [start, end] = times;
  if (start !== undefined && end !== undefined) {
    if (!tokens[0][3] && tokens[1][3] && start < 720 && start + 720 < end) start += 720;
    if (tokens[0][3] && !tokens[1][3] && end < start && end < 720 && end + 720 > start) end += 720;
    if (start >= 720 && !tokens[1][3] && end < start && end + 720 > start) end += 720;
  }
  return { start, end, duration, invalid: times.length > 2 || times.some(time => time === undefined) ||
    (duration !== undefined && duration < 1) || Number(hours?.[3] ?? 0) >= 60 };
}

function signature(activities: Activity[]) {
  return JSON.stringify(activities.map(item => activityVersion(item)));
}

function activityVersion({ id, title, icon, start, duration, completed, skipped, locked, category, kind, origin, window, content, protection }: Activity) {
  const fields = [id, title, icon, start, duration, completed, Boolean(skipped), Boolean(locked), category, kind, origin, window];
  return content || protection ? [...fields, content, protection] : fields;
}

export function sameActivity(first: Activity, second: Activity) {
  return JSON.stringify(activityVersion(first)) === JSON.stringify(activityVersion(second));
}

function availableSlots(activity: Activity, busy: Activity[]) {
  if (!activity.window) return [];
  const [open, close] = activity.window;
  const choices = new Set<number>();
  for (let start = open; start + activity.duration <= close; start += 5) {
    if (busy.every(block => !overlaps({ ...activity, start }, block))) choices.add(start);
  }
  for (const block of busy) {
    for (const start of [block.start + block.duration, block.start - activity.duration]) {
      if (start >= open && start + activity.duration <= close && busy.every(slot => !overlaps({ ...activity, start }, slot))) choices.add(start);
    }
  }
  return [...choices].sort((first, second) => Math.abs(first - activity.start) - Math.abs(second - activity.start) || second - first);
}

export function placeFlexible(movable: Activity[], occupied: Activity[], budget = { remaining: 6000 }): ScheduleChange[] | undefined {
  if (!movable.length) return [];
  if (budget.remaining-- <= 0) return undefined;
  const choices = movable.map(activity => ({ activity, slots: availableSlots(activity, occupied) }));
  const { activity: before, slots } = choices.reduce((fewest, choice) => choice.slots.length < fewest.slots.length ? choice : fewest);
  const remainder = movable.filter(activity => activity !== before);
  for (const start of slots) {
    if (budget.remaining <= 0) return undefined;
    const after = { ...before, start };
    const following = placeFlexible(remainder, [...occupied, after], budget);
    if (following) return [{ before, after }, ...following];
  }
  return undefined;
}

export function proposal(day: string, plan: DayPlan, changes: ScheduleChange[], minor = false): ScheduleProposal {
  return { id: crypto.randomUUID(), day, basis: signature(plan.activities), changes, minor };
}

export function applyProposal(plan: DayPlan, draft: ScheduleProposal, protectedTime?: readonly [number, number], carry: Activity[] = []): DayPlan | undefined {
  if (signature(plan.activities) !== draft.basis && JSON.stringify(plan.activities) !== draft.basis) return undefined;
  const protectedBlocks = [...protectedSlots(protectedTime), ...carry];
  if (!draft.changes.length || new Set(draft.changes.map(change => change.after.id)).size !== draft.changes.length) return undefined;
  if (draft.changes.some(({ before, after }) => {
    const existing = plan.activities.find(activity => activity.id === after.id);
    if (protectedBlocks.some(slot => overlaps(after, slot) || before && overlaps(before, slot))) return true;
    if (!Number.isInteger(after.start) || !Number.isInteger(after.duration) || after.start < 0 || after.duration < 1 || after.start + after.duration > 1440 ||
      (after.window && (after.start < after.window[0] || after.start + after.duration > after.window[1]))) return true;
    if (after.locked || after.completed || after.skipped || isProtected(after)) return true;
    if (!before) {
      const shortBreak = after.id === `care-${after.start}` && after.duration <= 15 && !after.origin &&
        (after.category === 'wellbeing' || after.category === 'recovery') && !after.content;
      return Boolean(existing || !shortBreak && (after.category || after.content));
    }
    return !existing || !isPending(existing) || existing.locked || isProtected(existing) || existing.category === 'recovery' ||
      existing.category !== after.category || (existing.category === 'nutrition' && (existing.duration !== after.duration || existing.content !== after.content)) ||
      (existing.category === 'movement' && (after.duration > existing.duration || (existing.content !== after.content && after.content !== 'movement-short'))) ||
      JSON.stringify(activityVersion(existing)) !== JSON.stringify(activityVersion(before));
  })) return undefined;
  const updates = new Map(draft.changes.map(change => [change.after.id, change.after]));
  const activities = plan.activities.map(activity => {
    const replacement = updates.get(activity.id);
    updates.delete(activity.id);
    return replacement ?? activity;
  });
  const updated = ordered([...activities, ...updates.values()]);
  const active = updated.filter(item => !item.skipped);
  if (active.some((item, index) => index > 0 && overlaps(item, active[index - 1]))) return undefined;
  return { ...plan, activities: updated };
}
