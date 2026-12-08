import { dailyProgramBaseline, planFor, type MemberState } from './member-data';
import { categories, isSleep, shiftDay, type Category } from './plan';
import { recoveryStatus } from './wellness';

export function journeyPoint(member: MemberState, day: string) {
  const current = planFor(member, day);
  const baseline = dailyProgramBaseline(member, day) ?? current;
  const actual = new Map([...current.activities, ...current.habits].map(item => [item.id, item]));
  const goals = new Map([...baseline.activities, ...baseline.habits,
    ...current.activities.filter(item => item.id.startsWith('care-'))].map(item => [item.id, item]));
  const adapted = recoveryStatus(member, day) === 'rest' ||
    Boolean(member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim());
  const groups = categories.map(({ id }) => {
    const items = [...goals.values()].filter(item => item.category === id).flatMap(item => {
      const entry = actual.get(item.id);
      const held = member.life?.movementHolds?.[day]?.includes(item.id) ?? adapted;
      if (!entry || held && id === 'movement' && 'skipped' in entry && entry.skipped) return [];
      return [entry];
    });
    const done = items.filter(item => item.completed).length;
    const observed = done > 0 || Boolean(current.observed?.includes(id));
    return { id, done, total: observed ? items.length : 0, items };
  });
  const done = groups.reduce((sum, group) => sum + group.done, 0);
  const total = groups.reduce((sum, group) => sum + group.total, 0);
  return { day, groups, done, total, percent: total ? Math.round(done * 100 / total) : null };
}

export function journeySummary(member: MemberState, today: string, range: 7 | 30) {
  const points = Array.from({ length: range }, (_, i) => journeyPoint(member, shiftDay(today, i - range + 1)));
  const recent = points.slice(-7);
  const previous = Array.from({ length: 7 }, (_, i) => journeyPoint(member, shiftDay(today, i - 13)));
  const aggregate = (days: typeof points) => {
    const done = days.reduce((sum, day) => sum + day.done, 0);
    const total = days.reduce((sum, day) => sum + day.total, 0);
    return { done, total, recorded: days.filter(day => day.total > 0).length, percent: total ? Math.round(done * 100 / total) : null };
  };
  const current = aggregate(recent);
  const prior = aggregate(previous);
  const latest = recent.findLast(point => point.total > 0);
  const groups = categories.map(category => {
    const data = points.flatMap(point => point.groups.filter(group => group.id === category.id));
    const done = data.reduce((sum, group) => sum + group.done, 0);
    const total = data.reduce((sum, group) => sum + group.total, 0);
    return { ...category, done, total, percent: total ? Math.round(done * 100 / total) : null };
  });
  const recentChecks = recent.flatMap(point => {
    const check = member.life?.checkIns?.[point.day];
    return check ? [check] : [];
  });
  const lowFit = recentChecks.filter(check => check.programFit !== undefined && check.programFit <= 2).length;
  const lowEnergy = recentChecks.filter(check => (check.energy ?? 3) <= 2 || (check.fatigue ?? 3) >= 4).length;
  const insight = lowEnergy >= 2 ? 'Bạn đã ghi nhận mệt hoặc ít năng lượng nhiều ngày. Hãy ưu tiên phục hồi cho lần xếp lịch tiếp theo.'
    : lowFit >= 2 ? 'Bạn đã ghi nhận chương trình khó duy trì. Có thể giảm nhịp hoặc đổi khung giờ khi lập tuần tiếp theo.'
    : current.recorded >= 3 && prior.recorded >= 3 && current.percent !== null && prior.percent !== null && current.percent > prior.percent
      ? 'Trong các ngày có ghi nhận, bạn thực hiện được nhiều hơn so với tuần trước.'
      : current.recorded >= 3 ? `Bạn đã ghi nhận hoạt động trong ${current.recorded} ngày gần đây. Tiếp tục với những khung giờ phù hợp với bạn.`
        : latest ? 'Cần thêm vài ngày ghi nhận để BANA nhận ra xu hướng của bạn.'
          : 'Khi bạn ghi nhận hoạt động, BANA có thể giúp bạn xem nhịp thực hiện kế hoạch.';
  return { points, current, groups, insight };
}

export function journeyDetail(member: MemberState, day: string, category: Category) {
  const group = journeyPoint(member, day).groups.find(item => item.id === category);
  return group?.items.map(item => ({
    id: item.id, title: item.title, completed: item.completed, skipped: 'skipped' in item && Boolean(item.skipped),
    sleep: 'start' in item && isSleep(item),
  })) ?? [];
}
