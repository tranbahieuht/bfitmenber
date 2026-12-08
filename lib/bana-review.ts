import { plain } from './bana';
import { type WeeklyReviewResult, weightHistory } from './body';
import { journeyPoint } from './journey';
import type { MemberState } from './member-data';
import { shiftDay } from './plan';

export interface ReviewSignals {
  lowEnergy: boolean;
  poorSleep: boolean;
  poorFit: boolean;
  pain: boolean;
  busy: boolean;
  tired: boolean;
  completion?: number;
  sustainedLow: boolean;
  rapidWeight?: 'down' | 'up';
  towardTarget?: boolean;
}

function weekCompletion(member: MemberState, week: string, today: string) {
  const points = Array.from({ length: 7 }, (_, index) => shiftDay(week, index)).filter(day => day <= today)
    .map(day => journeyPoint(member, day)).filter(point => point.total > 0);
  if (points.length < 3) return undefined;
  const done = points.reduce((sum, point) => sum + point.done, 0);
  const total = points.reduce((sum, point) => sum + point.total, 0);
  return total ? done / total : undefined;
}

export function reviewSignals(member: MemberState, week: string, today: string): ReviewSignals {
  const weeks = member.body?.weeks ?? {};
  const current = weeks[week];
  const previous = weeks[shiftDay(week, -7)];
  const text = plain(`${current?.difficulty ?? ''} ${current?.note ?? ''}`);
  const low = (entry: typeof current) => Boolean(entry) && ((entry?.energy ?? 3) <= 2 || (entry?.sleepQuality ?? 3) <= 2);
  const weights = weightHistory(member);
  const recent = weights.slice(-3);
  let rapidWeight: ReviewSignals['rapidWeight'];
  // A single weigh-in never changes the plan. Three readings in the same direction,
  // more than 2% over the span, are surfaced to a coach and nothing else.
  if (recent.length === 3 && recent[2].at - recent[0].at <= 21 * 86_400_000) {
    const [a, b, c] = recent.map(item => item.kg);
    const span = Math.abs(c - a) / a;
    if (span > 0.02 && Math.sign(b - a) === Math.sign(c - b) && b !== a) rapidWeight = c < a ? 'down' : 'up';
  }
  const target = member.body?.profile?.targetKg;
  const first = weights[0]?.kg;
  const last = weights.at(-1)?.kg;
  const towardTarget = target !== undefined && first !== undefined && last !== undefined && first !== target
    ? Math.abs(last - target) < Math.abs(first - target) : undefined;
  return {
    lowEnergy: (current?.energy ?? 3) <= 2,
    poorSleep: (current?.sleepQuality ?? 3) <= 2,
    poorFit: (current?.programFit ?? 3) <= 2,
    pain: /\b(?:dau|chan thuong|nhuc|sung|te bi|chong mat)\b/.test(text),
    busy: /\b(?:ban|tang ca|deadline|thieu thoi gian|cong tac|doi ca)\b/.test(text),
    tired: /\b(?:met|kiet suc|thieu ngu|mat ngu|ue oai)\b/.test(text),
    completion: weekCompletion(member, week, today),
    sustainedLow: low(current) && low(previous),
    rapidWeight,
    towardTarget,
  };
}

// Rule-based weekly assessment. It reads the new check-in, compares it with history,
// chooses a conservative focus for the next week and explains the decision briefly.
export function weeklyReview(member: MemberState, week: string, today: string, at: number): Omit<WeeklyReviewResult, 'action'> {
  const signals = reviewSignals(member, week, today);
  const findings: string[] = [];
  let focus: WeeklyReviewResult['focus'] = 'keep';
  let status: WeeklyReviewResult['status'] = 'steady';
  if (signals.pain) {
    focus = 'rest';
    status = 'support';
    findings.push('Bạn có nhắc đến đau hoặc khó chịu. BANA tạm dừng buổi tập mới và đề nghị người phụ trách xem lại.');
  } else if (signals.sustainedLow) {
    focus = 'rest';
    status = 'support';
    findings.push('Năng lượng hoặc giấc ngủ thấp hai tuần liền. Tuần tới ưu tiên nghỉ và phục hồi.');
  } else if ((signals.lowEnergy || signals.poorSleep) && (signals.poorFit || signals.tired || signals.busy)) {
    focus = 'lighter';
    status = 'watch';
    findings.push('Tuần này năng lượng hoặc giấc ngủ thấp kèm khó khăn. Tuần tới giảm nhịp vận động.');
  } else if (signals.poorFit || (signals.completion !== undefined && signals.completion < 0.4)) {
    focus = 'lighter';
    status = 'watch';
    findings.push('Chương trình chưa vừa với tuần vừa qua. Tuần tới nhẹ hơn để dễ duy trì.');
  } else if (signals.busy) {
    focus = 'lighter';
    findings.push('Lịch tuần này bận. BANA giữ buổi tập ngắn và linh hoạt hơn.');
  } else if (signals.lowEnergy || signals.poorSleep) {
    status = 'watch';
    findings.push('Một tuần năng lượng hoặc giấc ngủ thấp. BANA theo dõi thêm trước khi đổi chương trình.');
  } else {
    findings.push('Tuần này ổn định. BANA giữ nhịp chương trình hiện tại.');
  }
  if (signals.completion !== undefined) findings.push(`Đã thực hiện ${Math.round(signals.completion * 100)}% hoạt động đã ghi nhận trong tuần.`);
  if (signals.rapidWeight) {
    status = 'support';
    findings.push(`Cân nặng ${signals.rapidWeight === 'down' ? 'giảm' : 'tăng'} nhanh qua ba lần cân. Người phụ trách sẽ xem lại, chương trình không thay đổi chỉ vì số cân.`);
  } else if (signals.towardTarget) {
    findings.push('Cân nặng đang tiến gần mục tiêu bạn đã đặt.');
  }
  if (member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim()) {
    findings.push('Các buổi tập mới vẫn chờ xác nhận giới hạn vận động bạn đã ghi.');
  }
  return { at, focus, status, findings };
}
