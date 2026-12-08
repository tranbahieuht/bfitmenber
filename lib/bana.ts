import { activityKind, activityKinds, clock, formatDuration, isPending, isProtected, isWorkActivity, ordered, overlaps, protectedSlots, workFlexWindow, workWindow, type Activity, type DayPlan } from './plan';
import type { TaskIntakeDraft } from './life-data';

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
  workFrames?: { before: Activity[]; after: Activity[] };
}

export interface BanaRequest {
  message: string;
  day: string;
  plan: DayPlan;
  protectedTime?: readonly [number, number];
}

export interface BanaResponse {
  text: string;
  proposal?: ScheduleProposal;
}

export interface BanaClient {
  reply(request: BanaRequest, signal?: AbortSignal): Promise<BanaResponse>;
}

export interface ChatEntry {
  id: string;
  role: 'member' | 'bana';
  text: string;
  proposal?: ScheduleProposal;
  replyTo?: string;
  taskDraft?: TaskIntakeDraft;
}

export function plain(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

export function requestedTiming(value: string) {
  const hours = value.match(/\b(?:trong|keo dai|con)\s+(\d{1,2})\s*(?:gio|tieng)(?:\s*(\d{1,2})\s*phut)?\b/);
  const minutes = value.match(/\b(\d{1,3})\s*phut\b/);
  const duration = hours ? Number(hours[1]) * 60 + Number(hours[2] ?? 0) : minutes ? Number(minutes[1]) : undefined;
  const source = hours ? value.replace(hours[0], '') : value;
  const tokens = [...source.matchAll(/\b(\d{1,2})(?:\s*(?:h|:|gio)\s*(\d{1,2})?|(?=\s*(?:sang|chieu|toi)\b))(?:\s*(sang|chieu|toi)\b)?/g)];
  const times = tokens.map(([, hour, minute, suffix]) => {
    const h = Number(hour);
    const m = Number(minute ?? 0);
    const pm = suffix === 'chieu' || suffix === 'toi';
    return h < 24 && m < 60 ? (pm && h < 12 ? h + 12 : h) * 60 + m : undefined;
  });
  let [start, end] = times;
  if (start !== undefined && end !== undefined) {
    if (!tokens[0][3] && tokens[1][3] && start < 720 && start + 720 < end) start += 720;
    if (tokens[0][3] && !tokens[1][3] && end < start && end < 720 && end + 720 > start) end += 720;
  }
  return { start, end, duration, invalid: times.some(time => time === undefined) };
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
    if (!before) return Boolean(existing || after.category || after.content);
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

function scheduleWork(day: string, plan: DayPlan, after: Activity, before?: Activity, estimated = false, protectedTime?: readonly [number, number]): BanaResponse {
  const protectedBlocks = protectedSlots(protectedTime);
  if (protectedBlocks.some(slot => overlaps(after, slot) || before && overlaps(before, slot))) {
    return { text: 'Khung giờ này chạm vào thời gian bạn đã bảo vệ trong Cài đặt. Bạn có thể chọn khung khác.' };
  }
  const otherActivities = plan.activities.filter(activity => activity.id !== after.id && !activity.skipped);
  const conflicts = otherActivities.filter(activity => overlaps(activity, after));
  const fixed = conflicts.find(activity => activity.completed || activity.locked || !activity.window || protectedBlocks.some(slot => overlaps(activity, slot)));
  const { start, duration } = after;
  if (start < workWindow[0] || start + duration > workWindow[1] || fixed?.id === 'sleep') {
    return { text: 'Khung giờ đó chạm vào thời gian dành cho giấc ngủ (22:30 – 07:00). Bạn có thể chọn một khung khác trong ngày.' };
  }
  if (fixed) return { text: `Khung giờ đó trùng với “${fixed.title}” lúc ${clock(fixed.start)}. Mục này được giữ nguyên. Bạn muốn chọn giờ nào khác?` };

  const occupied = [...otherActivities.filter(activity => !conflicts.includes(activity)), ...protectedBlocks, after];
  const moved = placeFlexible(ordered(conflicts), occupied);
  if (!moved) {
    return { text: `Lịch bị trùng với ${conflicts.map(activity => `“${activity.title}”`).join(', ')} và không còn đủ khoảng trống để dời. Bạn có thể thử giờ khác hoặc rút ngắn thời lượng.` };
  }

  const slot = `${clock(start)} – ${clock(start + duration)}`;
  const title = after.title === 'Cuộc họp' ? 'cuộc họp' : `“${after.title}”`;
  const durationNote = estimated ? ` Mình tạm tính ${title} kéo dài ${formatDuration(duration)}.` : '';
  return {
    text: `Mình đề xuất ${before ? 'dời' : 'thêm'} ${title} vào ${slot}.${durationNote} ${conflicts.length ? 'Những hoạt động linh hoạt bị trùng được dời sang các khung bên dưới.' : 'Khung giờ này còn trống.'}`,
    proposal: proposal(day, plan, [{ before, after }, ...moved]),
  };
}

function workResponse(day: string, plan: DayPlan, message: string, value: string, timing: ReturnType<typeof requestedTiming>, protectedTime?: readonly [number, number]): BanaResponse {
  const kind = /\b(hop|meeting)\b/.test(value.replace(/\b(phu hop|ket hop)\b/g, '')) ? 'meeting'
    : /\b(tap trung|focus)\b/.test(value) ? 'focus' : 'work';
  const moving = /\b(doi|chuyen|rui)\b/.test(value);
  const { start, end, duration } = timing;
  const existing = ordered(plan.activities).filter(item => isWorkActivity(item) && (kind === 'work' || activityKind(item) === kind));
  const named = message.match(/["“]([^"”]+)["”]/)?.[1].trim().slice(0, 80);
  if (moving) {
    const fromTo = start !== undefined && end !== undefined && /\btu\b.+?\bsang\s+\d/.test(value);
    const matches = existing.filter(item => named ? plain(item.title) === plain(named) : !fromTo || item.start === start);
    const before = matches.length === 1 ? matches[0] : undefined;
    if (!before) return { text: matches.length ? 'Bạn muốn dời mục nào? Hãy ghi tên hoạt động trong dấu ngoặc kép hoặc mở mục đó trong Lịch trình để chọn giờ mới.' : 'Mình chưa tìm thấy mục công việc đó trong ngày này. Bạn có thể xem tên và giờ bắt đầu trong Lịch trình.' };
    if (before.locked) return { text: `“${before.title}” đang được khóa. Bạn có thể mở khóa trong Lịch trình trước khi yêu cầu dời.` };
    if (!isPending(before)) return { text: `“${before.title}” đã kết thúc. Bạn có thể thêm một khung giờ làm việc mới.` };
    const target = fromTo ? end : start;
    if (target === undefined) return { text: `Bạn muốn dời “${before.title}” sang mấy giờ?` };
    const length = !fromTo && end !== undefined ? end - target : duration ?? before.duration;
    if (length <= 0) return { text: 'Giờ kết thúc cần sau giờ bắt đầu trong cùng ngày.' };
    if (target === before.start && length === before.duration) return { text: `“${before.title}” đã nằm trong khung giờ này.` };
    const after = { ...before, start: target, duration: length, window: before.window && workFlexWindow(before, target, target + length) };
    return scheduleWork(day, plan, after, before, false, protectedTime);
  }
  const add = start !== undefined || duration !== undefined || /\b(xep|them|danh|tao|can)\b/.test(value) || kind === 'meeting' && !/\blich\b/.test(value);
  if (!add) {
    if (!existing.length) return { text: 'Chưa có khung giờ làm việc trong lịch ngày này.' };
    const total = existing.reduce((sum, item) => sum + item.duration, 0);
    return { text: `Bạn có ${formatDuration(total)} làm việc đã lên lịch.\n${existing.map(item => `${clock(item.start)} – ${clock(item.start + item.duration)} · ${item.title}`).join('\n')}` };
  }
  if (start === undefined && duration === undefined) return { text: kind === 'meeting'
    ? 'Cuộc họp bắt đầu lúc mấy giờ và dự kiến kéo dài bao lâu? Ví dụ “Họp lúc 8h30 trong 45 phút”.'
    : 'Bạn muốn dành khung nào cho công việc? Ví dụ “Xếp thời gian làm việc từ 13h đến 15h”.' };
  const length = start !== undefined && end !== undefined ? end - start : duration ?? (kind === 'meeting' ? 30 : 60);
  if (length <= 0) return { text: 'Giờ kết thúc cần sau giờ bắt đầu trong cùng ngày.' };
  const item: Activity = {
    id: crypto.randomUUID(), title: named || (kind === 'focus' ? 'Phiên tập trung' : activityKinds[kind].label),
    kind, icon: activityKinds[kind].icon, start: start ?? workWindow[0], duration: length, completed: false,
    window: kind !== 'meeting' && /\blinh hoat\b/.test(value) ? workWindow : undefined,
  };
  if (start === undefined) {
    const slot = availableSlots({ ...item, window: workWindow }, [...plan.activities.filter(activity => !activity.skipped), ...protectedSlots(protectedTime)])[0];
    if (slot === undefined) return { text: `Chưa có khoảng trống liên tục ${formatDuration(length)}. Bạn có thể chọn khung cụ thể để mình kiểm tra các hoạt động linh hoạt có thể dời.` };
    item.start = slot;
  }
  return scheduleWork(day, plan, item, undefined, duration === undefined && end === undefined, protectedTime);
}

function workoutResponse(day: string, plan: DayPlan, start: number | undefined, duration: number | undefined, protectedTime?: readonly [number, number]): BanaResponse {
  const before = plan.activities.find(activity => activity.id === 'strength');
  if (before?.locked) return { text: 'Buổi tập đang được khóa. Bạn có thể mở khóa trong Lịch trình nếu muốn điều chỉnh.' };
  if (!before?.window || !isPending(before)) return { text: 'Buổi tập trong kế hoạch ngày này đã kết thúc hoặc chưa được lên lịch.' };
  const after = { ...before, start: start ?? before.start, duration: duration ?? before.duration };
  const [open, close] = before.window;
  if (after.start < open || after.start + after.duration > close || after.duration < 5) {
    return { text: `Buổi tập có thể xếp trong khoảng ${clock(open)} – ${clock(close)}, với thời lượng từ 5 phút. Bạn muốn thử khung giờ nào?` };
  }
  if (protectedSlots(protectedTime).some(slot => overlaps(slot, before) || overlaps(slot, after))) {
    return { text: 'Buổi tập chạm vào khung giờ bạn đã bảo vệ. Bạn có thể chọn một khung khác trong Lịch trình.' };
  }
  const collision = plan.activities.find(activity => activity.id !== before.id && !activity.skipped && overlaps(activity, after));
  if (collision) return { text: `Khung giờ đó trùng với “${collision.title}” lúc ${clock(collision.start)}. Bạn có thể chọn giờ khác hoặc đề xuất một buổi tập ngắn hơn.` };
  if (after.start === before.start && after.duration === before.duration) {
    return { text: `Buổi tập đang bắt đầu lúc ${clock(before.start)} và kéo dài ${before.duration} phút. Hãy cho mình giờ hoặc thời lượng mới mà bạn muốn.` };
  }
  const minor = after.duration === before.duration && Math.abs(after.start - before.start) <= 30;
  return { text: `Mình đề xuất xếp buổi tập lúc ${clock(after.start)}, trong ${after.duration} phút.`, proposal: proposal(day, plan, [{ before, after }], minor) };
}

function reply({ message, day, plan, protectedTime }: BanaRequest): BanaResponse {
  const value = plain(message.replace(/\btới\b/giu, 'đến')).replace(/["“][^"”]+["”]/g, ' ');
  const timing = requestedTiming(value);
  const { start, duration } = timing;

  if (timing.invalid) return { text: 'Bạn hãy nhập giờ theo định dạng 24 giờ, ví dụ 08:30 hoặc 13h30.' };
  if (duration !== undefined && (duration < 1 || duration > 720)) {
    return { text: 'Bạn có thể cho mình thời lượng từ 1 đến 720 phút cho hoạt động này.' };
  }
  if (/\b(ngay mai|ngay kia)\b/.test(value)) {
    return { text: 'Bạn hãy chọn ngày trong Lịch trình, bấm “Hỏi BANA về ngày này”, rồi gửi yêu cầu với giờ cụ thể.' };
  }
  if (/\b(buoi tap|tap luyen|workout|strength|tap(?!\s+trung\b))\b/.test(value) && /\b(doi|chuyen|rut|ngan|tap luc|tap trong)\b/.test(value)) {
    return start === undefined && duration === undefined
      ? { text: 'Bạn muốn bắt đầu buổi tập lúc mấy giờ hoặc tập trong bao lâu? Ví dụ “Dời buổi tập tới 17h00”.' }
      : workoutResponse(day, plan, start, duration, protectedTime);
  }
  if (/\b(doi|chuyen|rui)\b/.test(value) && /\b(bua trua|an trua|bua toi|an toi)\b/.test(value)) {
    const before = plan.activities.find(activity => activity.id === (/\b(trua)\b/.test(value) ? 'lunch' : 'dinner'));
    if (!before || !isPending(before)) return { text: 'Bữa ăn này đã kết thúc hoặc chưa có trong lịch ngày bạn đang xem.' };
    if (before.locked || !before.window) return { text: 'Khung giờ của bữa ăn đang cố định.' };
    if (start === undefined) return { text: `Bạn muốn dời “${before.title}” sang mấy giờ?` };
    if (start < before.window[0] || start + before.duration > before.window[1]) return { text: `Có thể dời bữa này trong khoảng ${clock(before.window[0])} – ${clock(before.window[1])}.` };
    return scheduleWork(day, plan, { ...before, start }, before, false, protectedTime);
  }
  if (/\b(lam viec|cong viec|tap trung|focus|hop|meeting)\b/.test(value.replace(/\b(phu hop|ket hop)\b/g, ''))) {
    return workResponse(day, plan, message, value, timing, protectedTime);
  }
  if (/\b(met|qua tai|kiet suc)\b/.test(value)) {
    return { text: 'Bạn có thể dành thêm một khoảng nghỉ trong ngày. Nếu muốn điều chỉnh kế hoạch, bạn có thể nhờ mình rút ngắn buổi tập. Khi tình trạng mệt kéo dài hoặc ảnh hưởng sinh hoạt, hãy trao đổi với chuyên gia y tế.' };
  }
  if (/\b(ngu|phuc hoi|nghi ngoi)\b/.test(value)) {
    const sleep = plan.activities.find(activity => activity.id === 'sleep');
    return { text: sleep ? `Kế hoạch dành thời gian phục hồi từ ${clock(sleep.start)} đến ${clock(sleep.start + sleep.duration)} sáng hôm sau. Bạn có thể dùng khoảng trống trước giờ ngủ để thư giãn nhẹ.` : 'Lịch ngày này chưa có hoạt động phục hồi. Bạn có thể xem tiến độ phục hồi trong mục Tiến độ.' };
  }
  if (/\b(lich|tiep theo|ke hoach)\b/.test(value)) {
    if (!plan.activities.length) return { text: 'Lịch ngày bạn đang xem chưa có hoạt động nào.' };
    const next = ordered(plan.activities).find(isPending);
    return { text: next ? `Hoạt động tiếp theo là “${next.title}” vào ${clock(next.start)}, trong ${next.duration} phút.` : 'Bạn đã hoàn thành các hoạt động trên lịch ngày này.' };
  }
  return { text: 'Mình có thể đọc lịch trong ngày, sắp xếp công việc và cuộc họp hoặc điều chỉnh buổi tập. Bạn có thể thử “Xếp thời gian làm việc từ 13h đến 15h”.' };
}

export const demoBana: BanaClient = {
  async reply(request, signal) {
    signal?.throwIfAborted();
    return reply(request);
  },
};
