import { type FoodRestriction, type LifeProfile } from './life-data';
import { type MemberState } from './member-data';
import { clock, isWorkActivity, ordered, overlaps, shiftDay, type Activity } from './plan';

const meals: { name: string; ingredients: FoodRestriction[]; plant: boolean; minutes: number; budget: number; source: 'prepare' | 'buy' }[] = [
  { name: 'Cơm đậu xanh và rau luộc', ingredients: [], plant: true, minutes: 20, budget: 35000, source: 'prepare' },
  { name: 'Khoai lang, đậu đen và rau luộc', ingredients: [], plant: true, minutes: 10, budget: 30000, source: 'prepare' },
  { name: 'Cơm đậu phụ hấp và rau', ingredients: ['soy'], plant: true, minutes: 15, budget: 35000, source: 'prepare' },
  { name: 'Cơm trứng luộc và rau', ingredients: ['egg'], plant: false, minutes: 15, budget: 35000, source: 'prepare' },
  { name: 'Cơm cá hấp và rau', ingredients: ['fish'], plant: false, minutes: 25, budget: 60000, source: 'prepare' },
  { name: 'Cơm gà luộc và rau, nước chấm để riêng', ingredients: ['chicken'], plant: false, minutes: 5, budget: 60000, source: 'buy' },
  { name: 'Cơm, rau luộc và đậu xanh, nước chấm để riêng', ingredients: [], plant: true, minutes: 5, budget: 45000, source: 'buy' },
];

export function mealGuidance(profile?: LifeProfile, legacyLimits?: string, context?: { preparationMinutes?: number; rotation?: number }) {
  const restricted = new Set([...(profile?.allergies ?? []), ...(profile?.excludes ?? [])]);
  if (profile?.otherFoodLimits?.trim() || legacyLimits?.trim()) {
    return 'Chọn bữa đã được bạn xác nhận an toàn theo các lưu ý ăn uống đã lưu. Kiểm tra thành phần và nguy cơ tiếp xúc chéo trước khi ăn.';
  }
  const matches = meals.filter(meal => meal.ingredients.every(ingredient => !restricted.has(ingredient)) &&
    (profile?.diet === 'vegetarian' ? meal.plant || meal.ingredients.every(ingredient => ingredient === 'egg') : profile?.diet !== 'vegan' || meal.plant) &&
    (profile?.cooking === undefined || profile.cooking === 'either' || meal.source === profile.cooking) &&
    (context?.preparationMinutes === undefined || meal.minutes <= context.preparationMinutes) &&
    (profile?.preparationMinutes === undefined || meal.minutes <= profile.preparationMinutes) &&
    (profile?.mealBudgetVnd === undefined || meal.budget <= profile.mealBudgetVnd));
  if (!matches.length) return 'Dùng một bữa quen thuộc trong giới hạn ăn uống, ngân sách và thời gian bạn đã xác nhận.';
  const preferred = profile?.favoriteFoods?.toLocaleLowerCase('vi').split(/[,;]/).map(value => value.trim()).filter(Boolean);
  const first = matches.find(meal => preferred?.some(value => meal.name.toLocaleLowerCase('vi').includes(value))) ??
    matches[(context?.rotation ?? 0) % matches.length];
  return `${first.name}. Bạn có thể thêm một phần rau và điều chỉnh khẩu phần theo nhịp ăn quen thuộc.${profile?.allergies?.length ? ' Kiểm tra nguyên liệu, nước chấm và nguy cơ tiếp xúc chéo với người chế biến.' : ''}`;
}

export function energyEstimate(profile?: LifeProfile) {
  if (!profile?.energyEstimate || !profile.age || !profile.heightCm || !profile.weightKg || !profile.energyEquationSex ||
      profile.age < 19 || profile.age > 78) return undefined;
  // Resting energy expenditure in healthy adults, estimated via Mifflin–St Jeor (PMID 2305711).
  const ree = 10 * profile.weightKg + 6.25 * profile.heightCm - 5 * profile.age + (profile.energyEquationSex === 'female' ? -161 : 5);
  if (ree <= 0) return undefined;
  return Math.round(ree / 50) * 50;
}

export function recoveryStatus(member: MemberState, day: string) {
  const check = member.life?.checkIns?.[day];
  if (member.coach?.guidance === 'rest') return 'rest';
  const lowSleep = check?.sleepMinutes !== undefined && check.sleepMinutes < 360;
  if (lowSleep || (check?.energy ?? 3) <= 2 || (check?.sleepQuality ?? 3) <= 2 || check?.fatigue === 5 || member.checkIns?.[day] === 'tired') return 'rest';
  if (member.coach?.guidance === 'lighter' || (check?.stress ?? 3) >= 4 || check?.fatigue === 4 ||
    (check?.programFit ?? 3) <= 2 || member.checkIns?.[day] === 'busy') return 'lighter';
  return check || member.checkIns?.[day] ? 'steady' : 'unknown';
}

export function dailyEnergyRange(profile?: LifeProfile) {
  const resting = energyEstimate(profile);
  if (!resting || !profile?.activity) return undefined;
  // Broad activity bands from FAO/WHO/UNU, applied to estimated resting energy.
  const [min, max] = { low: [1.40, 1.69], moderate: [1.70, 1.99], high: [2, 2.4] }[profile.activity];
  return [Math.floor(resting * min / 100) * 100, Math.ceil(resting * max / 100) * 100] as const;
}

export function nutritionReference(profile?: LifeProfile) {
  const rest = energyEstimate(profile);
  if (!rest) return undefined;
  return { rest, daily: dailyEnergyRange(profile), adultDistribution: {
    carbohydrate: [45, 65] as const, protein: [10, 35] as const, fat: [20, 35] as const,
  } };
}

export function workoutStructure(duration: number, strength: boolean, experience?: LifeProfile['experience']) {
  const transition = duration >= 20 ? 3 : duration >= 10 ? 2 : 1;
  const working = Math.max(1, duration - 2 * transition);
  return [
    `Khởi động ${transition} phút với nhịp nhẹ.`,
    strength && duration >= 10 ? `Thực hiện ${experience === 'experienced' ? '1–2' : '1'} hiệp, mỗi hiệp 5–8 lần với động tác đã quen. Nghỉ theo nhu cầu, thường khoảng một phút trước khi tiếp tục.`
      : `Dành khoảng ${working} phút cho phần chính ở mức bạn vẫn có thể trò chuyện. Có thể dừng sớm để nghỉ.`,
    `Thả lỏng trong ${transition} phút cuối. Dừng tập nếu thấy đau, chóng mặt hoặc khó thở bất thường.`,
  ];
}

export function confirmedMovementWindow(member: MemberState, day: string): readonly [number, number] | undefined {
  const memories = (member.life?.memories ?? []).filter(item => item.active && item.confidence === 'confirmed' &&
    item.kind === 'movement' && item.scope === 'planning' && (!item.until || item.until >= day));
  const value = memories.sort((a, b) => b.at - a.at)[0]?.value.trim();
  const preference = value ?? member.life?.profile?.movementPreference;
  if (preference === 'morning' || preference === 'buổi sáng') return [420, 720];
  if (preference === 'afternoon' || preference === 'buổi chiều') return [720, 1080];
  if (preference === 'evening' || preference === 'buổi tối') return [1080, 1260];
  if (preference === 'avoid-morning' || preference === 'tránh buổi sáng') return [720, 1260];
  return undefined;
}

export function movementWindow(member: MemberState, day: string): readonly [number, number] {
  const confirmed = confirmedMovementWindow(member, day);
  if (confirmed) return confirmed;
  if (!member.life?.learnFromActivity) return [420, 1260];
  const samples = Object.entries(member.days).filter(([date]) => date < day && date >= shiftDay(day, -28))
    .flatMap(([, plan]) => plan.activities.filter(item => item.category === 'movement' && (item.completed || item.skipped)));
  const skippedMorning = samples.filter(item => item.start < 720 && item.skipped).length;
  const finishedLater = samples.filter(item => item.start >= 720 && item.completed).length;
  return skippedMorning >= 3 && finishedLater >= 2 ? [720, 1260] : [420, 1260];
}

export function relaxationSuggestion(profile: LifeProfile | undefined, slot?: readonly [number, number]) {
  const length = slot ? slot[1] - slot[0] : 5;
  const what = profile?.relaxation;
  const [title, minutes] = length < 5 ? ['Thả lỏng và nghỉ mắt', 2] :
    what === 'music' ? ['Nghe một bài nhạc bạn thích', 5] :
    what === 'journal' ? ['Ghi vài dòng về ngày hôm nay', 5] :
    what === 'social' && length >= 10 ? ['Nhắn tin hoặc gọi cho người thân', 10] :
    what === 'walk' && length >= 10 && !profile?.movementLimits ? ['Đi dạo chậm nếu bạn thấy thoải mái', 10] :
    what === 'breath' ? ['Thở tự nhiên, chậm và thoải mái', 5] :
    length >= 25 ? ['Đọc vài trang sách hoặc dành ít phút yên tĩnh', 15] :
    length >= 15 ? ['Nghỉ ở chỗ yên tĩnh và rời màn hình', 10] :
    ['Tạm rời màn hình và thả lỏng', 5];
  return { title, minutes, label: slot ? `${clock(slot[0])} · ${minutes} phút` : `${minutes} phút` };
}

export function plannedBreaks(member: MemberState, day: string, activities: Activity[], reserved: Activity[], earliest: number) {
  const rest = recoveryStatus(member, day);
  const profile = member.life?.profile;
  const current = ordered(activities.filter(item => !item.skipped));
  const open = ordered([...current, ...reserved.filter(item => !item.skipped)]);
  const breaks: Activity[] = [];
  const limit = Math.max(0, 2 - current.filter(item => item.id.startsWith('care-')).length);
  for (const job of current) {
    const start = job.start + job.duration;
    if (breaks.length >= limit) break;
    if (job.origin !== 'member' || !isWorkActivity(job) || job.duration < 60 || start < earliest || start > 1435) continue;
    const next = open.find(item => item.start >= start);
    const end = Math.min(next?.start ?? 1440, start + 15);
    if (end - start < 3 || open.some(item => overlaps(item, { start, duration: end - start }))) continue;
    const avoidWalking = rest === 'rest' || profile?.movementLimits?.trim() || member.profile?.limits.trim();
    const suggestion = relaxationSuggestion(avoidWalking && profile?.relaxation === 'walk'
      ? { ...profile, relaxation: 'screen-break' } : profile, [start, end]);
    const recovery = rest === 'rest' || rest === 'lighter';
    breaks.push({
      id: `care-${start}`, title: suggestion.title, start, duration: suggestion.minutes, completed: false,
      category: recovery ? 'recovery' : 'wellbeing', icon: recovery ? 'moon' : 'event',
    });
  }
  return breaks;
}
