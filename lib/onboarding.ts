import { planFor, programBaseline, type MemberProfile, type MemberState } from './member-data';
import { clock, isSleep, isWorkActivity, minutesOf, mondayOf, ordered, overlaps, progress, protectedSlots, shiftDay, weekdayOf, type Activity, type ContentId, type DayPlan } from './plan';
import { confirmedMovementWindow, movementWindow, recoveryStatus } from './wellness';
import { coachMode, hasLocksInWeek } from './coach';

export const blankProfile: MemberProfile = {
  goal: '', routine: '', workStart: '', workEnd: '', fixed: '', movement: '', meals: '', sleepStart: '', sleepEnd: '', limits: '',
  rhythm: 'variable', workDays: [1, 2, 3, 4, 5], breakfast: '', lunch: '', dinner: '',
  movementStyle: 'walk', movementDays: 2, equipment: 'none', goalFocus: 'balance', shareAiContext: false,
};

export interface WeeklyReview {
  worked: string;
  challenge: string;
  upcoming: string;
  focus: 'keep' | 'lighter' | 'rest';
}

export interface ProgramWeek {
  start: string;
  createdAt: number;
  days: Record<string, DayPlan>;
  review?: WeeklyReview;
  overview?: ProgramOverview;
}

export interface ProgramOverview {
  periodStart: string;
  focus: string;
  insight: string;
  changes?: string;
  mealPreference?: string;
  hydrationMl?: number;
  pace?: 'steady' | 'lighter' | 'restore';
}

export const programContent: Record<ContentId, { title: string; steps: string[]; alternative?: string }> = {
  walk: { title: 'Đi bộ theo nhịp dễ chịu', steps: ['Bắt đầu chậm, chọn đoạn đường bằng phẳng.', 'Giữ nhịp có thể trò chuyện. Dừng nếu thấy khó chịu.'], alternative: 'Đi lại nhẹ trong nhà nếu không tiện ra ngoài.' },
  mobility: { title: 'Vận động khớp nhẹ', steps: ['Thả lỏng vai và xoay cổ tay chậm.', 'Đứng hoặc ngồi vững, co duỗi cổ chân trong biên độ dễ chịu.'], alternative: 'Chọn một động tác thoải mái hoặc nghỉ nếu bạn cần.' },
  'strength-basic': { title: 'Vận động với ghế', steps: ['Đặt ghế chắc chắn sát tường. Khởi động bằng đi bộ chậm.', 'Nếu đã quen động tác, thử 1 hiệp 5 lần đứng lên – ngồi xuống có kiểm soát. Nghỉ khi cần.'], alternative: 'Đổi sang đi bộ nhẹ nếu không có ghế chắc chắn hoặc động tác chưa phù hợp.' },
  bodyweight: { title: 'Vận động với trọng lượng cơ thể', steps: ['Chọn một mặt tường chắc chắn và khoảng sàn bằng.', 'Nếu đã quen động tác, thử đứng lên – ngồi xuống từ ghế và chống đẩy vào tường. Giữ biên độ thoải mái.'], alternative: 'Thử đi bộ trên mặt phẳng hoặc vận động khớp nhẹ.' },
  dumbbells: { title: 'Tập với tạ nhẹ tại nhà', steps: ['Chọn động tác bạn đã tập đúng kỹ thuật, ví dụ gập khuỷu tay với tạ nhẹ.', 'Dùng mức tạ quen thuộc và giữ tư thế vững. Đặt tạ xuống khi tay hoặc vai mỏi.'], alternative: 'Giảm tải bằng bài tập trọng lượng cơ thể.' },
  'gym-basic': { title: 'Buổi tập nhẹ tại phòng gym', steps: ['Bắt đầu bằng đi bộ trên mặt phẳng hoặc máy đi bộ ở tốc độ dễ chịu.', 'Chọn thiết bị bạn biết cách dùng và mức kháng lực nhẹ đã quen. Hỏi nhân viên nếu cần chỉnh thiết bị.'], alternative: 'Đi dạo hoặc tập nhẹ tại nhà nếu lịch đi gym thay đổi.' },
  'cardio-easy': { title: 'Vận động tim mạch nhẹ', steps: ['Chọn đi bộ, đạp xe nhẹ hoặc hình thức vận động bạn đã quen.', 'Duy trì tốc độ vẫn có thể trò chuyện thoải mái.'], alternative: 'Đi bộ chậm hoặc nghỉ.' },
  stretch: { title: 'Giãn cơ nhẹ', steps: ['Tìm tư thế vững. Thả lỏng vai và bắp chân trong biên độ thoải mái.', 'Giữ vài nhịp thở tự nhiên ở mỗi tư thế và đổi bên.'], alternative: 'Thả lỏng vai khi ngồi.' },
  'active-recovery': { title: 'Phục hồi chủ động', steps: ['Bắt đầu bằng vài bước chậm trong nhà hoặc ngoài trời.', 'Thả lỏng tay, vai và cổ chân. Dành phần còn lại cho nghỉ nếu thấy mệt.'], alternative: 'Dành thời gian nghỉ yên tĩnh.' },
  'movement-short': { title: 'Vận động ngắn, nhịp nhẹ', steps: ['Dành đầu và cuối buổi để đi chậm.', 'Chọn đi bộ nhẹ hoặc thả lỏng vai tại chỗ, tùy nơi bạn đang ở.'], alternative: 'Nếu đang mệt, hãy nghỉ và ghi nhận cảm nhận của bạn.' },
  meal: { title: 'Giữ giờ ăn quen thuộc', steps: ['Chừa thời gian chuẩn bị hoặc lấy bữa ăn đã chọn.', 'Ưu tiên món quen thuộc phù hợp sở thích và các giới hạn bạn đã xác nhận.'], alternative: 'Nếu lịch thay đổi, chọn một khung gần đó và giữ bữa ăn.' },
  rest: { title: 'Khung ngủ được bảo vệ', steps: ['Giữ khoảng thời gian bạn đã chọn.', 'Nếu nhịp ngủ thay đổi, cập nhật hồ sơ để duyệt kế hoạch tuần sau.'] },
  'wind-down': { title: 'Khoảng nghỉ chủ động', steps: ['Tạm dừng công việc và chọn một chỗ yên tĩnh.', 'Thả lỏng vai hoặc dành vài phút chuyển từ công việc sang nghỉ ngơi.'] },
};

function timing(start?: string, end?: string) {
  const from = minutesOf(start ?? '');
  const to = minutesOf(end ?? '');
  return from !== undefined && to !== undefined && from !== to ? [from, to] as const : undefined;
}

export function fixedSlots(value: string) {
  const lines = value.trim().split(/\r?\n/).filter(line => line.trim());
  const slots: Activity[] = [];
  for (const [index, line] of lines.entries()) {
    const match = line.match(/^\s*(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})\s+(.+?)\s*$/);
    const times = match && timing(match[1], match[2]);
    if (!times || times[0] > times[1] || match[3].length > 80) return undefined;
    const slot: Activity = {
      id: `fixed-${index}`, title: match[3], icon: 'event', start: times[0], duration: times[1] - times[0],
      completed: false, locked: true, protection: 'fixed',
    };
    if (slots.some(other => overlaps(slot, other))) return undefined;
    slots.push(slot);
  }
  return slots;
}

export function profileIssue(profile: MemberProfile, age?: number) {
  if (profile.hydrationMl !== undefined && (!Number.isInteger(profile.hydrationMl) || profile.hydrationMl < 1 || profile.hydrationMl > 10000)) {
    return 'Nhập số mililít nguyên từ 1 đến 10.000 (ví dụ: 1,5 lít thì nhập 1500), hoặc để trống.';
  }
  const works = timing(profile.workStart, profile.workEnd);
  const sleep = timing(profile.sleepStart, profile.sleepEnd);
  if ((profile.workStart || profile.workEnd) && (!works || works[0] >= works[1])) return 'Nhập hai mốc giờ làm việc theo thứ tự hoặc để trống.';
  if (profile.rhythm === 'fixed' && (!works || !profile.workDays?.length)) return 'Chọn ngày làm việc và khung giờ cố định.';
  if ((profile.sleepStart || profile.sleepEnd) && !sleep) return 'Nhập hai mốc giờ ngủ khác nhau hoặc để trống.';
  const minimumSleep = age !== undefined && age < 18 ? 8 : 7;
  if (sleep && (sleep[1] - sleep[0] + 1440) % 1440 < minimumSleep * 60) {
    return `Chọn một khung dành ít nhất ${minimumSleep} giờ cho mục tiêu ngủ. Bạn vẫn có thể ghi thời lượng ngủ thực tế khi check-in.`;
  }
  const fixed = fixedSlots(profile.fixed);
  if (!fixed) return 'Nhập mỗi lịch cố định trên một dòng, ví dụ 16:00–17:00 Đón con. Các mục cần có giờ khác nhau.';
  if (sleep && fixed.some(item => protectedSlots(sleep).some(block => overlaps(item, block)))) return 'Lịch cố định đang trùng giờ ngủ. Hãy xác nhận lại khung giờ.';
}

export function nextProgramStart(member: MemberState, today: string) {
  const last = Object.values(member.weeks ?? {}).sort((a, b) => a.start.localeCompare(b.start)).at(-1);
  const following = last ? shiftDay(mondayOf(last.overview?.periodStart ?? shiftDay(last.start, 6)), 7) : today;
  return following > today ? following : today;
}

export function hasUpcomingProgram(member: MemberState, today: string) {
  return Object.keys(member.weeks ?? {}).some(start => start > today);
}

export function attachProgram(member: MemberState, profile: MemberProfile, start: string, today: string, at: number, review?: WeeklyReview) {
  const { days, overview } = buildProgram(member, profile, start, review, today);
  return {
    ...member,
    weeks: { ...member.weeks, [start]: { start, createdAt: at, days, overview, review } },
    days: Object.fromEntries(Object.entries(member.days).map(([date, plan]) => [date, days[date] ?? plan])),
  };
}

export function stageProgramForDay(member: MemberState, day: string, today: string, at: number) {
  if (!member.profile || day < today || programBaseline(member, day) || hasUpcomingProgram(member, today)) return member;
  // Weeks under human control are proposed for review instead of being staged implicitly.
  if (coachMode(member) === 'MANUAL' || hasLocksInWeek(member, day, at)) return member;
  const start = nextProgramStart(member, today);
  return day >= start && mondayOf(day) === mondayOf(start) ? attachProgram(member, member.profile, start, today, at) : member;
}

function morningRest(time?: readonly [number, number]) {
  return time && time[0] > time[1] ? protectedSlots(time).filter(slot => slot.start === 0) : [];
}

function insert(activities: Activity[], event: Activity, busy: Activity[], window: readonly [number, number]) {
  const first = Math.max(window[0], 0);
  const last = Math.min(window[1], 1440) - event.duration;
  if (last < first) return false;
  const starts = [...new Set([event.start, first, last, ...busy.map(block => block.start + block.duration), ...busy.map(block => block.start - event.duration)])];
  const start = starts.filter(candidate => candidate >= first && candidate <= last && busy.every(block => !overlaps({ ...event, start: candidate }, block)))
    .sort((left, right) => Math.abs(left - event.start) - Math.abs(right - event.start))[0];
  if (start === undefined) return false;
  activities.push({ ...event, start, window });
  return true;
}

const goalTitles = {
  balance: 'Ổn định nhịp sống',
  move: 'Duy trì vận động đều đặn',
  recover: 'Xây nền phục hồi',
} as const;

export function buildProgram(member: MemberState, profile: MemberProfile, start: string, review?: WeeklyReview, asOf = shiftDay(start, -1)) {
  const days: Record<string, DayPlan> = {};
  const warnings = new Set<string>();
  const periodStart = mondayOf(start);
  const recent = previousWeekSummary(member, start, shiftDay(asOf, 1));
  // The latest weekly check-in review (within two weeks) guides the next week when the
  // member has not chosen a focus explicitly.
  const checkIn = Object.entries(member.body?.weeks ?? {}).filter(([week, entry]) => week <= mondayOf(asOf) && entry.review &&
    week >= shiftDay(periodStart, -14)).sort(([a], [b]) => a.localeCompare(b)).at(-1)?.[1].review;
  const focus = review?.focus ?? checkIn?.focus;
  const tired = recent.checkIns.filter(value => value === 'tired').length;
  const busy = recent.checkIns.filter(value => value === 'busy').length;
  const feedback = [review?.challenge, review?.upcoming, ...recent.notes].filter(Boolean).join(' ').toLocaleLowerCase('vi');
  const changingSchedule = /\bdeadline\b|bận|tăng ca|công tác|ca đêm|đổi ca|thiếu thời gian|lịch dày/u.test(feedback);
  const recovery = recoveryStatus(member, asOf);
  const needsRest = focus === 'rest' || tired >= 2 || recovery === 'rest' || /thiếu ngủ|mất ngủ|kiệt sức|quá mệt/u.test(feedback);
  const harderThanPlanned = Object.entries(member.life?.feedback ?? {}).filter(([day]) => day <= asOf && day >= shiftDay(asOf, -6))
    .flatMap(([, values]) => Object.values(values)).filter(item => item.status === 'hard' || item.status === 'no-time' || item.status === 'tired').length;
  const lighter = !needsRest && (focus === 'lighter' || tired === 1 || busy >= 2 || harderThanPlanned >= 2 ||
    changingSchedule || recovery === 'lighter' || (recent.total > 0 && recent.completed / recent.total < 0.5));
  const fixed = fixedSlots(profile.fixed) ?? [];
  const sleep = timing(profile.sleepStart, profile.sleepEnd);
  const work = timing(profile.workStart, profile.workEnd);
  const style = profile.movementStyle ?? 'rest';
  const hasConstraints = Boolean(profile.limits.trim() || member.life?.profile?.movementLimits?.trim());
  const dayCount = 7 - ((weekdayOf(start) + 6) % 7);
  const physicalProfile = member.life?.profile;
  // Members who move little day to day and are new to training start with at most three sessions.
  const ceiling = physicalProfile?.activity === 'low' && physicalProfile.experience !== 'experienced' ? 3 : 5;
  const frequency = style === 'rest' || needsRest || hasConstraints ? 0
    : Math.max(0, Math.min(dayCount, ceiling, (profile.movementDays ?? 0) - (lighter ? 1 : 0)));
  const movementDays = new Set(Array.from({ length: frequency }, (_, index) => Math.floor(index * dayCount / frequency)));
  const meals = [['breakfast', 'Bữa sáng', profile.breakfast], ['lunch', 'Bữa trưa', profile.lunch], ['dinner', 'Bữa tối', profile.dinner]] as const;
  if (hasConstraints && style !== 'rest') warnings.add('Buổi vận động đang chờ xác nhận các giới hạn bạn đã ghi.');

  for (let offset = 0; offset < dayCount; offset++) {
    const day = shiftDay(start, offset);
    const existing = member.days[day];
    const previousDay = shiftDay(day, -1);
    const previous = days[previousDay] ?? member.days[previousDay] ?? programBaseline(member, previousDay);
    const priorActivities = previous?.activities ?? [];
    const overflow = priorActivities
      .filter(item => !item.skipped && item.start + item.duration > 1440)
      .map(item => ({ ...item, start: 0, duration: item.start + item.duration - 1440 }));
    const carry = priorActivities.some(isSleep) ? overflow : [...overflow, ...morningRest(sleep)];
    const workOnly = existing?.activities.length && !existing.habits.length &&
      existing.activities.every(item => item.origin === 'member' && isWorkActivity(item));
    if (existing && !workOnly) {
      days[day] = existing;
      warnings.add('Các ngày đã có lịch được giữ nguyên.');
      continue;
    }

    const protectedBlocks = protectedSlots(member.protectedTime);
    const activities: Activity[] = [...(existing?.activities ?? [])];
    if (sleep) {
      const usualDuration = (sleep[1] - sleep[0] + 1440) % 1440;
      const following = member.days[shiftDay(day, 1)]?.activities ?? [];
      const evening: Activity = { id: 'night-rest', title: 'Ngủ & phục hồi', icon: 'moon', category: 'recovery',
        content: 'rest', protection: 'sleep', locked: true, completed: false, start: sleep[0], duration: usualDuration };
      if ([...carry, ...activities].some(item => !item.skipped && overlaps(item, evening)) ||
        following.some(item => !item.skipped && item.start < evening.start + evening.duration - 1440)) {
        warnings.add('Một khung ngủ mới trùng lịch đã lưu. Hãy xem lại các ngày liền kề.');
      } else {
        activities.push(evening);
      }
    } else {
      warnings.add('Thêm giờ ngủ để đưa khung nghỉ vào kế hoạch tuần.');
    }
    for (const item of fixed) {
      if ([...carry, ...activities].some(block => !block.skipped && overlaps(item, block))) warnings.add('Một lịch cố định trùng lịch đã lưu hoặc thời gian nghỉ.');
      else activities.push(item);
    }
    const occupied = () => [...activities.filter(item => !item.skipped), ...carry, ...protectedBlocks];
    for (const [key, title, value] of meals) {
      const start = minutesOf(value ?? '');
      if (start === undefined) continue;
      const event: Activity = { id: `meal-${key}`, title, icon: key === 'dinner' ? 'dinner' : 'lunch',
        start, duration: 25, category: 'nutrition', content: 'meal', completed: false };
      if (!insert(activities, event, occupied(), [start - 30, start + event.duration + 30])) {
        warnings.add(`${title} chưa có khung phù hợp trên một số ngày. Bạn có thể chỉnh giờ ăn trước khi duyệt.`);
      }
    }

    const weekday = weekdayOf(day);
    if (work && profile.workDays?.includes(weekday)) {
      const commute = member.life?.profile?.commuteMinutes ?? 0;
      if (commute > 0) {
        for (const [index, start] of [work[0] - commute, work[1]].entries()) {
          const travel: Activity = { id: `commute-${index}`, title: 'Di chuyển', start, duration: commute, icon: 'event',
            completed: false, locked: true, protection: 'fixed' };
          if (start >= 0 && start + commute <= 1440 && occupied().every(item => !overlaps(travel, item))) activities.push(travel);
          else warnings.add('Một khung di chuyển đang trùng lịch. Hãy xem lại giờ làm hoặc thời lượng đi đường.');
        }
      }
      let open = work[0];
      let index = 0;
      const blocks = ordered(occupied().filter(item => item.start < work[1] && item.start + item.duration > work[0]));
      for (const close of [...blocks, { start: work[1], duration: 0 }]) {
        if (open < close.start) {
          const locked = profile.rhythm === 'fixed';
          activities.push({ id: `work-${index++}`, title: locked ? 'Làm việc theo lịch' : 'Khung làm việc dự kiến',
            icon: 'work', kind: 'work', start: open, duration: close.start - open, completed: false,
            ...(locked ? { locked, protection: 'fixed' } : { window: work }) });
        }
        open = Math.max(open, close.start + close.duration);
      }
    }

    if (style !== 'rest' && movementDays.has(offset)) {
      const physical = member.life?.profile;
      const content = lighter || style === 'strength-basic' && profile.equipment !== 'chair' ? 'mobility'
        : style === 'dumbbells' && (physical?.equipment !== 'home-weights' || physical.experience !== 'experienced') ? 'bodyweight'
          : style === 'gym-basic' && (physical?.equipment !== 'gym' || !physical.experience || physical.experience === 'starting') ? 'walk' : style;
      const recoveryStyle = content === 'mobility' || content === 'stretch' || content === 'active-recovery';
      const ideal = recoveryStyle || profile.goalFocus === 'recover' ? 10
        : (content === 'gym-basic' || content === 'dumbbells') && physical?.experience === 'experienced'
          ? Math.min(60, physical.exerciseMinutes ?? 30)
          : profile.goalFocus === 'move' || physical?.goal === 'fitness' || physical?.goal === 'strength' ? 20 : 15;
      const duration = Math.min(ideal, physical?.exerciseMinutes ?? ideal);
      const preferred = confirmedMovementWindow(member, day);
      const goalTime = preferred ? preferred[0] : work?.[1] ?? (sleep ? Math.max(420, sleep[0] - 180) : 17 * 60);
      const event: Activity = { id: 'movement-session', title: programContent[content].title, icon: 'movement',
        category: 'movement', start: goalTime, duration, completed: false, content };
      if (!insert(activities, event, occupied(), movementWindow(member, day))) warnings.add('Một buổi vận động sẽ chờ đến khi có khoảng trống.');
    }
    if (sleep && (profile.goalFocus === 'recover' || needsRest)) {
      const start = Math.max(0, sleep[0] - 25);
      insert(activities, { id: 'evening-break', title: 'Khoảng nghỉ trước giờ ngủ', icon: 'moon',
        start, duration: 10, category: 'recovery', content: 'wind-down', completed: false }, occupied(), [Math.max(0, start - 35), sleep[0]]);
    }
    days[day] = { activities: ordered(activities), habits: [
      { id: 'program-hydration', title: 'Bổ sung nước đều trong ngày', category: 'nutrition', completed: false },
      { id: 'program-pause', title: 'Khoảng lặng để thở chậm', category: 'wellbeing', completed: false },
      ...(member.body?.profile?.workNature === 'desk' && work && profile.workDays?.includes(weekday)
        ? [{ id: 'program-stand', title: 'Đứng dậy đi lại nhẹ sau mỗi giờ ngồi', category: 'movement' as const, completed: false }] : []),
    ] };
  }

  const prior = Object.values(member.weeks ?? {}).filter(week => week.start < start).sort((a, b) => b.start.localeCompare(a.start))[0];
  const countMovement = (plans: Record<string, DayPlan>) => Object.values(plans)
    .reduce((total, plan) => total + plan.activities.filter(item => item.category === 'movement' && !item.skipped).length, 0);
  const priorMovement = prior && countMovement(prior.days);
  const plannedMovement = countMovement(days);
  const changes = !prior ? undefined : needsRest ? 'Tuần này dành thêm khoảng nghỉ và tạm dừng các buổi tập mới.'
    : plannedMovement !== priorMovement ? `Buổi vận động theo kế hoạch · ${priorMovement} → ${plannedMovement}.`
      : lighter ? 'Các buổi vận động chuyển sang nhịp nhẹ để dễ sắp xếp hơn trong ngày.'
        : 'Giữ số buổi vận động và sắp xếp theo khung sinh hoạt trong hồ sơ hiện tại.';
  const insight = needsRest
    ? 'BANA ưu tiên thời gian nghỉ dựa trên phản hồi và mức hồi phục gần đây.'
    : lighter ? 'BANA giảm nhịp vận động để phù hợp với tiến độ, phản hồi và quỹ thời gian gần đây.'
      : 'BANA xây tuần quanh mục tiêu, khung làm việc, giờ ăn và nhịp ngủ trong hồ sơ của bạn.';
  const overview: ProgramOverview = {
    periodStart,
    focus: needsRest ? 'Ưu tiên ngủ và phục hồi' : lighter ? 'Giữ nhịp với mục tiêu nhẹ hơn' : profile.goal.trim() || goalTitles[profile.goalFocus ?? 'balance'],
    insight: [
      insight,
      (needsRest || lighter) && profile.goal.trim() && `Mục tiêu dài hạn của bạn · ${profile.goal.trim()}`,
      review?.worked.trim() && `Bạn muốn giữ · ${review.worked.trim()}`,
      !review && checkIn && checkIn.focus !== 'keep' && checkIn.findings[0],
      hasConstraints && 'Buổi tập sẽ chờ xác nhận các giới hạn đã ghi.',
    ].filter(Boolean).join(' '),
    changes,
    mealPreference: profile.meals.trim() || undefined,
    hydrationMl: profile.hydrationMl,
    pace: needsRest ? 'restore' : lighter ? 'lighter' : 'steady',
  };
  return { days, overview, warnings: [...warnings] };
}

export function previousWeekSummary(member: MemberState, start: string, endExclusive = start) {
  const days = Array.from({ length: 7 }, (_, offset) => shiftDay(start, offset - 7)).filter(day => day < endExclusive);
  const checkIns = days.flatMap(day => member.checkIns?.[day] ? [member.checkIns[day]] : []);
  const notes = days.flatMap(day => member.reflections?.[day] ? [member.reflections[day]] : []);
  const recorded = days.flatMap(day => {
    const baseline = programBaseline(member, day);
    const plan = planFor(member, day, start);
    return progress(plan, baseline).filter(group => group.done || group.adjusted || plan.observed?.includes(group.id));
  });
  const completed = recorded.reduce((total, group) => total + group.done, 0);
  const total = recorded.reduce((count, group) => count + group.total, 0);
  return { checkIns, notes, completed, total };
}

export function nextDayRestCarry(member: MemberState, day: string) {
  const previous = shiftDay(day, -1);
  const plan = member.days[previous] ?? Object.values(member.weeks ?? {}).find(week => week.days[previous])?.days[previous];
  const carry = plan?.activities.filter(item => !item.skipped && item.start + item.duration > 1440).map(item => ({
    ...item, title: isSleep(item) ? `Giờ ngủ đến ${clock(item.start + item.duration)}` : item.title,
    start: 0, duration: item.start + item.duration - 1440,
  })) ?? [];
  if (plan?.activities.some(isSleep)) return carry;
  const current = member.days[day] ?? Object.values(member.weeks ?? {}).find(week => week.days[day])?.days[day];
  const sleep = current?.activities.find(isSleep);
  const hours = sleep ? [sleep.start, (sleep.start + sleep.duration) % 1440] as const
    : timing(member.profile?.sleepStart, member.profile?.sleepEnd);
  return [...carry, ...morningRest(hours).map(slot => ({ ...slot, title: `Giờ ngủ đến ${clock(slot.duration)}` }))];
}
