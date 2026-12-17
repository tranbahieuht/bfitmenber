import { categories, clock, detailSummary, ordered, type Activity, type DayPlan } from '../../lib/plan';

const group = (id: Activity['category']) => categories.find(item => item.id === id)?.name ?? 'Lịch cá nhân';
const time = (item: Activity) => `${clock(item.start)}–${clock(item.start + item.duration)}${item.start + item.duration > 1440 ? ' hôm sau' : ''}`;

export function describeChanges(before: DayPlan, after: DayPlan) {
  const lines: string[] = [];
  const old = new Map(before.activities.map(item => [item.id, item]));
  for (const item of ordered(after.activities)) {
    const prior = old.get(item.id);
    if (!prior) lines.push(`Thêm “${item.title}” · ${time(item)}`);
    else {
      const parts: string[] = [];
      if (prior.title !== item.title) parts.push(`đổi tên thành “${item.title}”`);
      if (prior.start !== item.start || prior.duration !== item.duration) parts.push(`${time(prior)} → ${time(item)}`);
      if (prior.category !== item.category) parts.push(`${group(prior.category)} → ${group(item.category)}`);
      if (Boolean(prior.skipped) !== Boolean(item.skipped)) parts.push(item.skipped ? 'tạm dừng' : 'xếp lại');
      const guidance = (activity: Activity) => [detailSummary(activity.detail), activity.detail?.note].filter(Boolean).join(' · ') || 'Chưa có hướng dẫn';
      if (guidance(prior) !== guidance(item)) parts.push(`${guidance(prior)} → ${guidance(item)}`);
      if (parts.length) lines.push(`“${prior.title}” · ${parts.join(', ')}`);
    }
    old.delete(item.id);
  }
  for (const item of old.values()) lines.push(`Bỏ “${item.title}” · ${time(item)}`);
  const habits = new Map(before.habits.map(item => [item.id, item]));
  for (const habit of after.habits) {
    const prior = habits.get(habit.id);
    if (!prior) lines.push(`Thêm thói quen “${habit.title}”`);
    else if (prior.title !== habit.title || prior.category !== habit.category) {
      lines.push(`Thói quen “${prior.title}” (${group(prior.category)}) → “${habit.title}” (${group(habit.category)})`);
    }
    habits.delete(habit.id);
  }
  for (const habit of habits.values()) lines.push(`Bỏ thói quen “${habit.title}”`);
  return lines;
}
