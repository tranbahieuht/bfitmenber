import { dailyProgramBaseline, planFor, type MemberState } from './member-data';
import { nextProgramStart, programContent, type ProgramOverview } from './onboarding';
import { categories, detailSummary, formatDuration, isSleep, mondayOf, progress, weekdayOf, type Category, type DayPlan } from './plan';
import { dailyEnergyRange, energyEstimate, mealGuidance, recoveryStatus, relaxationSuggestion, workoutStructure } from './wellness';

const weekdays = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const localizedNumber = new Intl.NumberFormat('vi-VN');
export const programWeekday = (day: string) => weekdays[weekdayOf(day)];
export const shortProgramDate = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`;

export interface ProgramPeriod {
  start: string;
  number: number;
  kind: 'saved' | 'draft';
  overview: ProgramOverview;
  days: Record<string, DayPlan>;
}

export function programPeriods(member: MemberState, today: string): ProgramPeriod[] {
  const periods = new Map<string, Omit<ProgramPeriod, 'number'>>();
  const weeks = Object.values(member.weeks ?? {}).sort((a, b) => a.start.localeCompare(b.start));
  for (const week of weeks) {
    for (const [date, plan] of Object.entries(week.days)) {
      const start = mondayOf(date);
      let period = periods.get(start);
      if (!period) {
        period = { start, kind: 'saved', days: {}, overview: week.overview ?? {
          periodStart: start, focus: 'Duy trì nhịp chăm sóc cá nhân',
          insight: 'Lộ trình này dựa trên các hoạt động bạn đã duyệt cho tuần.',
        } };
        periods.set(start, period);
      }
      period.days[date] = plan;
    }
  }
  if (weeks.length && !weeks.some(week => week.start > today)) {
    const start = mondayOf(nextProgramStart(member, today));
    if (!periods.has(start)) periods.set(start, { start, kind: 'draft', days: {},
      overview: { periodStart: start, focus: 'Chuẩn bị tuần tiếp theo',
        insight: 'BANA sẽ dùng tiến độ, phản hồi và lịch sắp tới để đề xuất nhịp tuần phù hợp.' } });
  }
  return [...periods.values()].sort((a, b) => a.start.localeCompare(b.start)).map((period, index) => ({ ...period, number: index + 1 }));
}

export function periodProgress(member: MemberState, period: ProgramPeriod, today: string) {
  let done = 0;
  let total = 0;
  for (const [date, baseline] of Object.entries(period.days)) {
    const current = planFor(member, date, today);
    for (const group of progress(current, baseline)) {
      done += group.done;
      total += group.total;
    }
  }
  for (const move of member.life?.deferred ?? []) {
    if (!move.undone && period.days[move.sourceDay] && period.days[move.targetDay] &&
      planFor(member, move.targetDay, today).activities.some(item => item.id === move.target.id && item.completed)) done++;
  }
  return { done, total, percent: total ? Math.round(done * 100 / total) : null };
}

interface Guidance {
  title: string;
  metric: string;
  steps: readonly string[];
  alternative?: string;
}

const pausePractices: Guidance[] = [
  { title: 'Khoảng lặng cuối ngày', metric: '5 phút · Thư giãn', steps: ['Ngồi thoải mái và để hơi thở trở lại nhịp tự nhiên.', 'Chú ý cảm giác cơ thể khi tựa lưng hoặc đặt chân xuống sàn.'] },
  { title: 'Thở chậm', metric: '4 phút · Thả lỏng', steps: ['Chọn một chỗ yên tĩnh và thả lỏng vai.', 'Hít vào tự nhiên rồi thở ra chậm, trong nhịp bạn thấy dễ chịu.'] },
  { title: 'Tập trung vào hiện tại', metric: '5 phút · Tập trung', steps: ['Tạm rời màn hình và chú ý những âm thanh xung quanh.', 'Khi tâm trí đi xa, nhẹ nhàng đưa sự chú ý về hơi thở.'] },
  { title: 'Ghi nhận cảm xúc', metric: '5 phút · Cân bằng', steps: ['Gọi tên một cảm xúc bạn đang có.', 'Viết ngắn điều đã tác động đến bạn và điều bạn đang cần.'] },
  { title: 'Thư giãn có chủ đích', metric: '5 phút · Giảm căng thẳng', steps: ['Đặt hai chân xuống sàn, thả lỏng bàn tay và vai.', 'Dành vài nhịp thở để quan sát sự căng thẳng đang thay đổi.'] },
];

const emptyPlan: DayPlan = { activities: [], habits: [] };

export function programDay(member: MemberState, period: ProgramPeriod, day: string, today: string, preview?: DayPlan) {
  const baseline = period.days[day] ?? preview;
  const available = Boolean(baseline);
  const current = preview ?? (available ? planFor(member, day, today) : emptyPlan);
  const stats = progress(current, dailyProgramBaseline(member, day) ?? baseline);
  const life = member.life?.profile;
  const resting = energyEstimate(life);
  const daily = dailyEnergyRange(life);
  const rest = recoveryStatus(member, day);
  const holdMovement = rest === 'rest' || Boolean(life?.movementLimits || member.profile?.limits);
  const water = period.overview.hydrationMl ? `${localizedNumber.format(period.overview.hydrationMl)} ml nước/ngày` : undefined;
  const groups = categories.map(group => {
    // Use stable task ids to bring schedule changes and completion into the weekly view.
    const carried = group.id === 'movement' ? member.life?.deferred?.filter(move => !move.undone && move.targetDay === day)
      .map(move => move.target) ?? [] : [];
    const deferredOn = group.id === 'movement' ? member.life?.deferred?.filter(move => !move.undone && move.sourceDay === day) ?? [] : [];
    const breaks = current.activities.filter(item => item.category === group.id && item.id.startsWith('care-') &&
      !baseline?.activities.some(base => base.id === item.id));
    const tasks = [...(baseline?.activities ?? []), ...(baseline?.habits ?? []), ...carried, ...breaks].filter(task => task.category === group.id)
      .map(task => current.activities.find(item => item.id === task.id) ?? current.habits.find(item => item.id === task.id) ?? task);
    const activities = current.activities.filter(item => item.category === group.id && !item.skipped);
    const session = activities.reduce<typeof activities[number] | undefined>((longest, item) =>
      !isSleep(item) && (!longest || item.duration > longest.duration) ? item : longest, undefined);
    const sleep = activities.find(isSleep);
    const practice = period.overview.pace === 'restore' ? pausePractices[0] : pausePractices[weekdayOf(day) % pausePractices.length];
    const guidance: Record<Category, Guidance> = {
      nutrition: { title: 'Bữa ăn cân bằng', metric: water ?? 'Ăn đều · Bổ sung nước', steps: [
        'Kết hợp rau, thực phẩm giàu đạm và một phần tinh bột phù hợp với thói quen của bạn.',
        ...(activities.some(item => item.detail?.menu)
          ? activities.filter(item => item.detail?.menu).map(item => `${item.title} · ${detailSummary(item.detail)}`)
          : [mealGuidance(life, member.profile?.meals, { rotation: weekdayOf(day), preparationMinutes: session?.duration })]),
        ...(resting === undefined ? [] : [`Năng lượng lúc nghỉ ước tính khoảng ${localizedNumber.format(resting)} kcal mỗi ngày. Mức này dùng để tham khảo, còn nhu cầu cả ngày phụ thuộc hoạt động thực tế.`]),
        ...(daily ? [`Với mức vận động tự khai báo, nhu cầu duy trì ước tính vào khoảng ${localizedNumber.format(daily[0])}–${localizedNumber.format(daily[1])} kcal mỗi ngày.`] : []),
        water ? `Phân bổ mục tiêu ${water} trong các bữa và khoảng nghỉ theo hướng dẫn riêng của bạn.`
          : 'Chia lượng nước theo các bữa và khoảng nghỉ. Bạn có thể lưu mục tiêu nước cá nhân trong hồ sơ.',
        ...(period.overview.mealPreference ? [`Ghi chú dinh dưỡng của bạn · ${period.overview.mealPreference}`] : []),
      ] },
      movement: holdMovement ? {
        title: 'Ưu tiên nghỉ và phục hồi', metric: 'Dựa trên ghi nhận của bạn',
        steps: ['Giữ thời gian nghỉ đã lên lịch. Bạn có thể cập nhật cảm nhận hoặc giới hạn vận động trong hồ sơ.'],
      } : session ? {
        title: session.detail?.exercise ?? (session.content ? programContent[session.content].title : session.title),
        metric: `${formatDuration(session.duration)} · ${session.content === 'strength-basic' ? 'Có kiểm soát' : session.id === 'strength' ? 'Vừa sức' : 'Nhịp nhẹ'}`,
        steps: session.detail?.exercise ? [detailSummary(session.detail), ...(session.detail.note ? [session.detail.note] : [])]
          : [...(session.content ? programContent[session.content].steps : []), ...workoutStructure(session.duration,
            session.content === 'strength-basic' || session.content === 'bodyweight' || session.content === 'dumbbells' || session.content === 'gym-basic', life?.experience)],
        alternative: (session.content && programContent[session.content].alternative) || 'Chọn đi bộ nhẹ hoặc nghỉ nếu lịch thay đổi hoặc bạn cần phục hồi.',
      } : {
        title: tasks.length ? 'Khung vận động linh hoạt' : 'Nghỉ chủ động',
        metric: 'Tùy thể trạng',
        steps: ['Dành thời gian nghỉ nếu thấy mệt.', 'Khi thấy thoải mái, đi lại nhẹ hoặc thả lỏng vai trong một khoảng nghỉ tự nhiên.'],
        alternative: 'Nếu một hoạt động cần đổi giờ, mở Lịch trình hoặc hỏi BANA để xem khung phù hợp.',
      },
      wellbeing: breaks[0] ? {
        title: breaks[0].title, metric: `${formatDuration(breaks[0].duration)} · Khoảng nghỉ trong ngày`,
        steps: ['Dùng khoảng nghỉ đã xếp để lấy lại sự tập trung hoặc thư giãn sau khi làm việc.'],
        alternative: 'Dành vài nhịp thở hoặc tạm rời màn hình nếu không tiện thực hiện gợi ý.',
      } : { ...practice, alternative: life?.relaxation ? relaxationSuggestion(life).title : 'Nếu lịch dày, dành vài nhịp thở chậm giữa hai công việc.' },
      recovery: { title: sleep ? 'Giấc ngủ được bảo vệ' : 'Dành thời gian hồi phục',
        metric: sleep ? `${formatDuration(sleep.duration)} · Mục tiêu ngủ` : 'Nghỉ ngơi · Giãn cơ nhẹ',
        steps: [rest === 'rest' ? 'Dựa trên ghi nhận của bạn hôm nay, hãy ưu tiên thời gian nghỉ và phục hồi.' : 'Giữ khung ngủ phù hợp với hồ sơ và dành một khoảng yên tĩnh trước khi ngủ.',
          'Thả lỏng vai, cổ và chân trong biên độ dễ chịu. Tạm rời màn hình nếu thấy cần một khoảng nghỉ.',
          ...(session?.content === 'wind-down' ? programContent[session.content].steps : [])],
        alternative: 'Khi lịch thay đổi, ưu tiên dời hoạt động linh hoạt để giữ khoảng nghỉ và giờ ngủ.',
      },
    };
    return { ...group, ...guidance[group.id], tasks, deferredOn, stats: stats.find(item => item.id === group.id)! };
  });
  return { day, available, groups };
}

export type ProgramDay = ReturnType<typeof programDay>;
export type ProgramGroup = ProgramDay['groups'][number];
