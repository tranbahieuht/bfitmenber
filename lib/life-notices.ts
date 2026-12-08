import { type LifeNotice, type NoticePreferences } from './life-data';
import { planFor, type MemberState } from './member-data';
import { isPending, isWorkActivity, shiftDay } from './plan';
import { freeSlots, optimizeTasks, unavailableSlots } from './timelife';
import { recoveryStatus, relaxationSuggestion } from './wellness';

export const noticeGroups = ['workload', 'recovery', 'movement', 'schedule', 'weekly'] as const;
export const defaultNoticePreferences: NoticePreferences = { enabled: false, groups: [...noticeGroups], quietStart: 22 * 60, quietEnd: 7 * 60 };

function inQuietHours(preferences: NoticePreferences, minute: number) {
  const { quietStart: from, quietEnd: to } = preferences;
  return from < to ? minute >= from && minute < to : from !== to && (minute >= from || minute < to);
}

export function addNotices(member: MemberState, today: string, minute: number, at: number, scheduleChanged = false) {
  const preferences = member.life?.noticePreferences ?? defaultNoticePreferences;
  if (!preferences.enabled || inQuietHours(preferences, minute)) return member;
  const past = member.life?.notices ?? [];
  const hoursBetween = 20 * 60 * 60 * 1000;
  const allowed = preferences.groups.filter(group => !past.some(notice =>
    notice.kind === group && (notice.day === today || at - notice.at < hoursBetween)));
  if (!allowed.length) return member;
  const plan = planFor(member, today, today);
  const candidates: Pick<LifeNotice, 'kind' | 'text' | 'href'>[] = [];
  const recentRest = recoveryStatus(member, today);
  if (scheduleChanged) candidates.push({ kind: 'schedule', text: 'Lịch đã được cập nhật. Xem các hoạt động trong ngày.', href: '#lich-trinh' });
  if (recentRest === 'rest' || [0, 1, 2].filter(offset => recoveryStatus(member, shiftDay(today, -offset)) === 'rest').length >= 2) {
    candidates.push({ kind: 'recovery', text: 'Ghi nhận gần đây cho thấy bạn cần nghỉ thêm. Dành chỗ cho phục hồi trong lịch hôm nay.', href: '#suc-khoe' });
  }
  if (allowed.includes('workload') && (member.life?.tasks?.length ?? 0) > 0) {
    const result = optimizeTasks(member, today, today, minute);
    if (result.unscheduled.some(task => task.reason === 'capacity')) {
      candidates.push({ kind: 'workload', text: 'Một số việc chưa có khung giờ phù hợp. Xem các việc có thể dời hoặc chia nhỏ.', href: '#lich-trinh' });
    }
  }
  const busy = [...plan.activities, ...unavailableSlots(member, today, today)];
  const slot = freeSlots(busy, minute, Math.min(1260, minute + 60)).find(([start, end]) => end - start >= 10);
  const remainingWork = plan.activities.some(item => !item.skipped && isWorkActivity(item) && item.start < minute + 90 && item.start + item.duration > minute);
  const nearMeal = plan.activities.some(item => item.category === 'nutrition' && isPending(item) && item.start >= minute && item.start - minute < 45);
  if (nearMeal && remainingWork) candidates.push({ kind: 'workload', text: 'Sắp đến bữa ăn trong lịch. Bạn có thể kiểm tra lại thời gian dành cho bữa này.', href: '#lich-trinh' });
  else if (slot && remainingWork && recentRest !== 'rest') {
    candidates.push({ kind: 'movement', text: relaxationSuggestion(member.life?.profile, slot).title, href: '#suc-khoe' });
  }
  const approved = Object.values(member.weeks ?? {});
  if (approved.length && !approved.some(week => week.start > today || week.days[shiftDay(today, 2)])) {
    candidates.push({ kind: 'weekly', text: 'Bạn có thể xem lại tuần này và duyệt kế hoạch tiếp theo.', href: '#suc-khoe' });
  }
  const candidate = candidates.find(item => allowed.includes(item.kind));
  if (!candidate) return member;
  const notice: LifeNotice = { ...candidate, id: `${today}-${candidate.kind}`, day: today, at };
  return { ...member, life: { ...member.life, notices: [notice, ...past].slice(0, 60) } };
}
