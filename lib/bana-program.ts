import { placeFlexible, plain, proposal, requestedTiming, type BanaResponse } from './bana';
import { dailyProgramBaseline, planFor, type MemberState } from './member-data';
import { programContent, stageProgramForDay } from './onboarding';
import { clock, formatDay, formatDuration, isPending, isProtected, isSleep, mondayOf, ordered, overlaps, progress, shiftDay, validDay, type Activity } from './plan';
import { freeSlots, unavailableSlots } from './timelife';
import { mealGuidance, nutritionReference, recoveryStatus, relaxationSuggestion } from './wellness';
import { saveWorkBlock, usesWorkBlock, workFrames } from './work-block';

type Target = { activityId?: string; title?: string; category?: 'movement' | 'nutrition'; from?: number };
export type ProgramIntent =
  | { tool: 'schedule'; day: string; topic: 'day' | 'week' | 'rest' }
  | { tool: 'meeting'; day: string; start?: number; duration?: number; title?: string; movementMinutes?: number }
  | { tool: 'work'; day: string; start?: number; duration?: number; title?: string; kind?: 'work' | 'focus' }
  | { tool: 'read'; day: string; topic: 'free' | 'meal' | 'energy' | 'recovery' | 'progress' | 'profile' | 'memory' }
  | ({ tool: 'move'; day: string; start?: number } & Target)
  | ({ tool: 'shorten'; day: string; duration?: number } & Target)
  | { tool: 'clarify'; day: string };

export const programTools = ['schedule', 'meeting', 'work', 'read', 'move', 'shorten', 'clarify'] as const;

export interface ProgramContext {
  member: MemberState;
  day: string;
  today: string;
  minute: number;
  message: string;
  at?: number;
}

export function requestedDay(message: string, day: string, today: string) {
  const explicit = message.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? null;
  if (validDay(explicit)) return explicit;
  const value = plain(message);
  if (/\bngay kia\b/.test(value)) return shiftDay(today, 2);
  if (/\bmai\b/.test(value)) return shiftDay(today, 1);
  if (/\btuan sau\b/.test(value)) return shiftDay(mondayOf(today), 7);
  return /\b(?:hn|(?:hom|toi|chieu|sang|trua) (?:nay|ni))\b/.test(value) ? today : day;
}

export function localIntent(context: ProgramContext): ProgramIntent {
  const input = context.message;
  const day = requestedDay(input, context.day, context.today);
  const value = plain(input.replace(/\b\d{4}-\d{2}-\d{2}\b/g, '')).replace(/(\d)\s*p\b/g, '$1 phut');
  const timing = requestedTiming(value);
  const name = input.match(/[“"]([^”"]{1,80})[”"]/)?.[1].trim();
  const category = /\b(?:bua|an trua|an toi|an sang)\b/.test(value) ? 'nutrition'
    : /\b(?:van dong|tap|gym|di bo)\b/.test(value) ? 'movement' : undefined;
  const move = /\b(?:doi|chuyen|lui|rui)\b/.test(value) && Boolean(category || name || /\b(?:cuoc hop|lam them|lich hoc|lam viec|hop)\b/.test(value));
  const shortening = asksToShorten(value) && (timing.duration !== undefined || /\brut ngan\b/.test(value));
  const fromTo = timing.end !== undefined && /\b(?:den|toi|sang)\b|[–—-]/.test(value);
  if (timing.invalid || isNegativeRequest(value)) return { tool: 'clarify', day };
  // A duration cap followed by "được không" asks for a shorter option.
  // Keep availability questions and past activity reports read-only.
  if (category === 'movement' && shortening && durationLimit(value)) {
    if (/\b(?:da|hom qua|xong|xem|kiem tra|lich|hop|hoc|lam viec)\b/.test(value)) return { tool: 'schedule', day, topic: 'day' };
    return { tool: 'shorten', day, category, duration: timing.duration, from: timing.start };
  }
  if (/\b(?:hop|lam viec|hoc|tap|lich)\b/.test(value) && /\b(?:xem|kiem tra|lich gi|khi nao|may gio|luc nao|co .+ khong|tiep theo|ke tiep|sap toi|hop xong)\b/.test(value) &&
    !/\b(?:them|xep|doi|chuyen|rut ngan)\b/.test(value)) return { tool: 'schedule', day, topic: value.includes('tuan') ? 'week' : 'day' };
  if (/\b(?:hop|meeting|gap khach|hen khach)\b/.test(value) && !/\b(?:phu hop|ket hop)\b/.test(value) && !move) {
    const movement = value.match(/\b(?:chi con|chi co|con)\s+(\d{1,2})\s*phut\s*(?:de\s+)?(?:van dong|tap|di bo)\b/);
    const meetingTime = movement ? requestedTiming(value.replace(movement[0], '')) : timing;
    const duration = fromTo && meetingTime.start !== undefined && meetingTime.end !== undefined
      ? meetingTime.end - meetingTime.start : meetingTime.duration;
    const title = name ?? (/\b(?:gap khach|hen khach)\b/.test(value) ? 'Gặp khách' : undefined);
    return { tool: 'meeting', day, start: meetingTime.start, duration, title, movementMinutes: movement ? Number(movement[1]) : undefined };
  }
  if (!move && /\b(?:lam them|tang ca|lam viec|hoc)\b/.test(value) && (timing.start !== undefined || timing.duration !== undefined)) {
    const study = /\bhoc\b/.test(value);
    return { tool: 'work', day, title: name ?? (study ? 'Lịch học' : /\b(?:lam them|tang ca)\b/.test(value) ? 'Làm thêm' : 'Làm việc'),
      kind: study ? 'focus' : 'work', start: timing.start,
      duration: fromTo && timing.start !== undefined ? timing.end! - timing.start : timing.duration };
  }
  if (shortening && (category || name)) return { tool: 'shorten', day, title: name, category, duration: timing.duration, from: timing.start };
  if (shortening && /\b(?:chi con|chi co)\b/.test(value) && timing.duration! <= 15) {
    const sessions = planFor(context.member, day, context.today).activities.filter(item => item.category === 'movement' && isPending(item) &&
      (day > context.today || item.start >= context.minute));
    if (sessions.length === 1) return { tool: 'shorten', day, activityId: sessions[0].id, duration: timing.duration };
  }
  if (move) {
    const meal = value.includes('bua trua') ? 'Bữa trưa' : value.includes('bua toi') ? 'Bữa tối' : value.includes('bua sang') ? 'Bữa sáng' : undefined;
    const work = /\bhop\b/.test(value) ? 'Cuộc họp' : value.match(/\b(?:doi|chuyen|lui|rui)\s+(?:lich\s+)?(lam them|lich hoc|lam viec)\b/)?.[1];
    return { tool: 'move', day, title: name ?? meal ?? work, category, start: fromTo ? timing.end : timing.start, from: fromTo ? timing.start : undefined };
  }
  if (/\b(?:gio trong|khoang trong|thoi gian ranh|ranh luc nao)\b/.test(value)) return { tool: 'read', day, topic: 'free' };
  if (/\b(?:an gi|mon gi|thuc don|bua an nhanh)\b/.test(value)) return { tool: 'read', day, topic: 'meal' };
  if (/\b(?:tdee|bmr|macro|kcal|luong calo|nang luong tieu hao)\b/.test(value)) return { tool: 'read', day, topic: 'energy' };
  if (/\b(?:tien do|hoan thanh bao nhieu)\b/.test(value)) return { tool: 'read', day, topic: 'progress' };
  if (/\b(?:ho so|muc tieu cua toi|muc tieu cua minh)\b/.test(value)) return { tool: 'read', day, topic: 'profile' };
  if (/\b(?:ghi nho|bo nho|nho gi ve)\b/.test(value)) return { tool: 'read', day, topic: 'memory' };
  if (/\b(?:thu gian|cang thang|qua met)\b/.test(value)) return { tool: 'read', day, topic: 'recovery' };
  if (/\b(?:giac ngu|gio ngu|khoang nghi|phuc hoi|met)\b/.test(value)) return { tool: 'schedule', day, topic: 'rest' };
  if (/\b(?:lich|ke hoach|tuan)\b/.test(value)) return { tool: 'schedule', day, topic: value.includes('tuan') ? 'week' : 'day' };
  return { tool: 'clarify', day };
}

export function isNegativeRequest(value: string) {
  return /\b(?:dung|khoan|khong|ko|k|chua|khoi|dung co)\s+(?:(?:con|muon|can|phai|duoc|nen|tu dong|tu|giup minh) ){0,2}(?:doi|chuyen|lui|sua|thay doi|xep|sap xep|rut ngan|them|hop|lam them|tap|ghi nho|luu)\b/.test(value) ||
    /\b(?:giu nguyen|huy|thoi khoi|khong thay doi)\b/.test(value);
}

function durationLimit(value: string) {
  return /\b(?:tap|di bo|van dong) (?:chi )?co \d{1,2}\s*(?:phut|p|ph|min) (?:thoi|duoc khong)\b/.test(value);
}

export function asksToShorten(value: string) {
  return durationLimit(value) || /\b(?:rut ngan|rut gon|tap (?:gon|nhanh|ngan)|chi co|chi con|con \d+ phut|gioi han)\b/.test(value);
}

export function matchingTargets(activities: Activity[], intent: Target) {
  if (!intent.activityId && !intent.title && !intent.category && intent.from === undefined) return [];
  const title = intent.title && plain(intent.title).trim();
  return activities.filter(item => (!intent.activityId || item.id === intent.activityId) &&
    (!title || plain(item.title) === title || plain(item.title).startsWith(`${title} `)) &&
    (!intent.category || item.category === intent.category) && (intent.from === undefined || item.start === intent.from));
}

function shortMovement(activity: Activity, duration: number | undefined, tired: boolean) {
  if (tired || activity.category !== 'movement' || duration === undefined || !Number.isInteger(duration) || duration < 3 || duration > 15 || duration >= activity.duration) return undefined;
  return { ...activity, duration, content: 'movement-short' as const, title: programContent['movement-short'].title };
}

export function executeProgramIntent(context: ProgramContext, intent: ProgramIntent): BanaResponse {
  const { today, minute } = context;
  const { day } = intent;
  if (!validDay(day) || day < shiftDay(today, -7) || day > shiftDay(today, 14)) return { text: 'Bạn muốn xem ngày nào trong kế hoạch gần đây?' };
  const member = intent.tool === 'meeting' ? stageProgramForDay(context.member, day, today, 0) : context.member;
  const plan = planFor(member, day, today);
  if (intent.tool === 'read') {
    const from = day === today ? minute : 0;
    if (intent.topic === 'meal') {
      const meal = plan.activities.find(item => item.category === 'nutrition' && !item.skipped && (day !== today || item.start >= minute));
      return { text: mealGuidance(member.life?.profile, member.profile?.meals, { preparationMinutes: meal?.duration }) };
    }
    if (intent.topic === 'energy') {
      const estimate = nutritionReference(member.life?.profile);
      if (!estimate) return { text: 'Bạn có thể bật ước tính trong Hồ sơ lối sống và điền tuổi, chiều cao, cân nặng, giới tính sinh học và mức vận động. Tính năng dành cho người trưởng thành khỏe mạnh.' };
      const { carbohydrate, protein, fat } = estimate.adultDistribution;
      return { text: [
        `Năng lượng lúc nghỉ ước tính khoảng ${estimate.rest} kcal/ngày.`,
        estimate.daily && `Khoảng duy trì ước tính theo mức vận động tự khai báo là ${estimate.daily.join('–')} kcal/ngày.`,
        `Khoảng tham khảo chung cho người trưởng thành theo tỷ lệ năng lượng là carbohydrate ${carbohydrate.join('–')}%, đạm ${protein.join('–')}% và chất béo ${fat.join('–')}%. Các khoảng này dùng để tham khảo khi xây bữa ăn.`,
      ].filter(Boolean).join('\n') };
    }
    if (intent.topic === 'profile') return { text: member.profile?.goal ? `Mục tiêu bạn đã lưu là “${member.profile.goal}”. Bạn có thể điều chỉnh trong Cài đặt.`
      : 'Bạn có thể lưu mục tiêu và hồ sơ lối sống trong Cài đặt.' };
    if (intent.topic === 'memory') {
      const memories = member.life?.memories?.filter(item => item.active && (!item.until || item.until >= today)).slice(-6);
      return { text: memories?.length ? memories.map(item => item.value).join('\n') : 'Bạn có thể lưu sở thích cần ghi nhớ trong Cài đặt.' };
    }
    if (intent.topic === 'progress') {
      const groups = progress(plan, dailyProgramBaseline(member, day));
      const lines = groups.filter(item => item.total).map(item => `${item.name} · ${item.done}/${item.total}`);
      return { text: lines.join('\n') || 'Ngày này chưa có mục tiêu để tính tiến độ.' };
    }
    const slots = freeSlots([...plan.activities, ...unavailableSlots(member, day, today)], from).filter(([open, end]) => end - open >= 5);
    if (intent.topic === 'free') return { text: slots.length ? slots.slice(0, 5).map(([open, close]) => `${clock(open)} – ${clock(close)}`).join('\n')
      : 'Ngày này không còn khoảng trống phù hợp. Bạn có thể dời việc linh hoạt sang ngày khác.' };
    const suggestion = relaxationSuggestion(member.life?.profile, slots[0]);
    return { text: slots.length ? `${suggestion.title}. Khung có thể dùng là ${suggestion.label}.`
      : 'Hãy giữ giờ nghỉ đã lên lịch và cân nhắc dời một việc ít ưu tiên nếu cần thêm thời gian.' };
  }
  if (intent.tool === 'schedule') {
    if (intent.topic === 'week') {
      const start = mondayOf(day);
      const summary = Array.from({ length: 7 }, (_, index) => shiftDay(start, index)).flatMap(date => {
        const daily = planFor(member, date, today);
        const items = [...daily.activities.filter(item => item.category && !item.skipped), ...daily.habits];
        return items.length ? [`${formatDay(date)} · ${items.map(item => item.title).join(', ')}`] : [];
      });
      const week = Object.values(member.weeks ?? {}).find(period => period.overview?.periodStart === start);
      const focus = week?.overview?.focus;
      return { text: [focus, ...summary].filter(Boolean).join('\n') || 'Tuần này chưa có kế hoạch. Bạn có thể duyệt tuần mới trong Chương trình cá nhân.' };
    }
    if (intent.topic === 'rest') {
      const sleep = plan.activities.find(isSleep);
      return { text: sleep ? `Khung ngủ của bạn là ${clock(sleep.start)}–${clock(sleep.start + sleep.duration)}${sleep.start + sleep.duration >= 1440 ? ' hôm sau' : ''}. Mình giữ nguyên khung giờ này.`
        : 'Ngày này chưa có khung ngủ đã xác nhận. Bạn có thể bổ sung giờ ngủ trong hồ sơ.' };
    }
    const next = ordered(plan.activities).filter(item => !item.skipped && (day !== today || item.start + item.duration > minute));
    return { text: next.length ? next.slice(0, 8).map(item => `${clock(item.start)} · ${item.title}`).join('\n') : 'Ngày này không còn hoạt động sắp tới.' };
  }
  if (intent.tool === 'clarify') return { text: 'Bạn muốn xem kế hoạch, dời một hoạt động hay thêm cuộc họp?' };
  if (day < today) return { text: 'Lịch đã qua được giữ lại. Bạn muốn điều chỉnh ngày nào sắp tới?' };
  if (intent.tool === 'work') {
    if (intent.start === undefined || intent.duration === undefined) return { text: 'Bạn muốn bắt đầu lúc mấy giờ và dành bao lâu cho việc này?' };
    if (day === today && intent.start < minute) return { text: 'Hãy chọn một giờ bắt đầu trong phần còn lại của ngày.' };
    const result = saveWorkBlock(member, day, today, minute, {
      title: intent.title ?? 'Công việc', start: intent.start, end: intent.start + intent.duration, kind: intent.kind,
    }, context.at ?? Date.now());
    if ('error' in result) return { text: result.error };
    return { text: `Mình đã tìm cách xếp “${intent.title ?? 'Công việc'}” vào ${clock(intent.start)} – ${clock(intent.start + intent.duration)}. Bạn có thể xem và duyệt bên dưới.`,
      proposal: result.draft };
  }

  const busy = unavailableSlots(member, day, today);
  const tired = recoveryStatus(member, day) === 'rest';
  const needsReview = tired || Boolean(member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim());
  const matches = intent.tool === 'meeting' ? [] : matchingTargets(plan.activities, intent);
  const before = matches.length === 1 ? matches[0] : undefined;
  if (before && day === today && before.start < minute) return { text: 'Mục này đã bắt đầu. Mình giữ nguyên và chỉ điều chỉnh các việc sắp tới.' };
  if (intent.tool !== 'meeting' && !before) return { text: 'Bạn muốn đổi mục nào? Cho mình tên hoạt động hoặc giờ bắt đầu hiện tại.' };
  if ((intent.tool === 'move' || intent.tool === 'shorten') && before && usesWorkBlock(before)) {
    const start = intent.tool === 'move' ? intent.start : before.start;
    const duration = intent.tool === 'move' ? before.duration : intent.duration;
    if (start === undefined) return { text: 'Bạn muốn dời công việc sang mấy giờ?' };
    if (!duration || intent.tool === 'shorten' && duration >= before.duration) return { text: 'Bạn muốn rút công việc còn bao nhiêu phút?' };
    const result = saveWorkBlock(member, day, today, minute, {
      title: before.title, start, end: start + duration, edit: before,
    }, context.at ?? Date.now());
    if ('error' in result) return { text: result.error };
    if (!result.draft) return { text: 'Công việc đã ở đúng khung giờ bạn chọn.' };
    return { text: `“${before.title}” · ${clock(start)}–${clock(start + duration)}. Bạn xem thay đổi bên dưới trước khi áp dụng.`, proposal: result.draft };
  }
  if (before && (before.locked || isProtected(before) || before.category === 'recovery' || !before.window || !isPending(before))) {
    return { text: 'Mục đó đang được bảo vệ, đã kết thúc hoặc thuộc khung cố định. Bạn muốn chọn một hoạt động linh hoạt khác?' };
  }
  let after: Activity;
  if (intent.tool === 'meeting') {
    if (intent.start === undefined) return { text: 'Cuộc họp bắt đầu lúc mấy giờ?' };
    if (intent.duration === undefined) return { text: 'Cuộc họp kết thúc lúc mấy giờ?' };
    after = { id: crypto.randomUUID(), title: intent.title?.trim().slice(0, 80) || 'Cuộc họp', kind: 'meeting', icon: 'meeting',
      start: intent.start, duration: intent.duration, completed: false, origin: 'member' };
  } else if (intent.tool === 'shorten') {
    if (tired) return { text: 'Bạn đã ghi nhận cần nghỉ. Mình giữ nguyên lịch để bạn quyết định có nghỉ thêm hay không.' };
    if (needsReview) return { text: 'Bạn đã ghi giới hạn vận động. Mình giữ nguyên nội dung cho đến khi có hướng dẫn phù hợp.' };
    const shorter = shortMovement(before!, intent.duration, needsReview);
    if (!shorter) return { text: 'Bạn còn bao nhiêu phút để vận động nhẹ? Mình có thể chuẩn bị phương án 3–15 phút nếu phù hợp.' };
    after = shorter;
  } else {
    if (intent.start === undefined) return { text: 'Bạn muốn dời hoạt động sang mấy giờ?' };
    after = { ...before!, start: intent.start };
  }
  const end = after.start + after.duration;
  if (!Number.isInteger(after.start) || !Number.isInteger(after.duration) || after.start < 0 || after.duration < 1 || end > 1440 ||
    (day === today && (after.start < minute || before && before.start + before.duration <= minute))) return { text: 'Bạn chọn giúp mình một khung giờ còn lại trong ngày nhé.' };
  if (after.window && (after.start < after.window[0] || end > after.window[1])) return { text: 'Giờ mới nằm ngoài khung linh hoạt đã xác nhận cho hoạt động này.' };
  if (busy.some(slot => overlaps(after, slot) || before && overlaps(before, slot))) return { text: 'Giờ mới trùng với thời gian nghỉ hoặc khung bạn đã bảo vệ. Bạn chọn mốc khác nhé.' };
  const others = plan.activities.filter(item => item.id !== after.id && !item.skipped);
  const conflicts = others.filter(item => overlaps(item, after));
  // The work planner can trim a flexible work frame. Fixed commitments
  // and locked frames remain unavailable to a meeting request.
  const frames = intent.tool === 'meeting' ? workFrames(member, day, conflicts) : [];
  if (frames.length && frames.every(frame => !frame.locked && !isProtected(frame))) {
    const result = saveWorkBlock(member, day, today, minute, {
      title: after.title, start: after.start, end, kind: 'meeting',
    }, context.at ?? Date.now());
    if ('error' in result) return { text: result.error };
    return { text: [formatDay(day), clock(after.start) + '–' + clock(end), after.title].join(' · ') +
      '. Mình sẽ điều chỉnh khung làm việc cho phần giờ trùng. Bạn muốn áp dụng không?', proposal: result.draft };
  }
  const fixed = conflicts.find(item => item.locked || isProtected(item) || !item.window || !isPending(item) || item.category === 'recovery' ||
    day === today && item.start < minute);
  if (fixed) return { text: `Giờ này trùng với “${fixed.title}” lúc ${clock(fixed.start)}. Mục đó được giữ nguyên. Bạn chọn mốc khác nhé.` };
  const occupied = [...others.filter(item => !conflicts.includes(item)), ...busy, after];
  const movable = conflicts.map(item => {
    const shorter = intent.tool === 'meeting' ? shortMovement(item, intent.movementMinutes, needsReview) : undefined;
    const candidate = shorter ?? item;
    return item.window && day === today ? { ...candidate, window: [Math.max(item.window[0], minute), item.window[1]] as const } : candidate;
  });
  let placements = placeFlexible(movable, occupied);
  if (!placements && intent.tool === 'meeting') {
    // These exceptions are proposed for this date only and require approval.
    const shiftedMeals = movable.map(item => item.category === 'nutrition' && item.window
      ? { ...item, window: [Math.max(item.window[0] - 30, day === today ? minute : 0), Math.min(1440, item.window[1] + 30)] as const }
      : item);
    placements = placeFlexible(shiftedMeals, occupied);
    if (!placements) {
      const shorter = shiftedMeals.map(item => shortMovement(item, intent.movementMinutes ?? 15, needsReview) ?? item);
      placements = placeFlexible(shorter, occupied);
    }
  }
  const moves = placements?.map(({ after }) => {
    const original = conflicts.find(item => item.id === after.id)!;
    const inside = original.window && after.start >= original.window[0] && after.start + after.duration <= original.window[1];
    return { before: original, after: { ...after, window: inside ? original.window : after.window } };
  });
  if (!moves) return { text: 'Chưa tìm được chỗ cho các mục bị trùng mà vẫn giữ giờ nghỉ và giờ ăn. Bạn muốn chọn giờ khác cho cuộc họp?' };
  if (before && before.start === after.start && before.duration === after.duration) return { text: 'Hoạt động đã ở đúng khung giờ bạn chọn.' };
  const changedContent = after.content === 'movement-short' || moves.some(change => change.after.content === 'movement-short');
  const label = formatDay(day);
  const note = changedContent ? ' Phương án ngắn giữ nhịp nhẹ, bạn có thể tập tại nhà.' : '';
  const shifted = moves.map(({ after }) => 'Dời “' + after.title + '” sang ' + clock(after.start) + '–' + clock(after.start + after.duration) + '.');
  return {
    text: [`${label} · ${clock(after.start)}–${clock(end)} · ${after.title} (${formatDuration(after.duration)}).${note}`, ...shifted, 'Bạn xem thay đổi bên dưới trước khi áp dụng.'].join(' '),
    proposal: proposal(day, plan, [{ before, after }, ...moves]),
  };
}
