import { z } from 'zod';
import { localIntent, programTools, requestedDay, type ProgramContext, type ProgramIntent } from '../bana-program';
import { plain, proposal, requestedTiming, type ChatEntry } from '../bana';
import { answerIntent, pendingTurn, resumeTurn, type ConversationReply } from '../bana-conversation';
import { lockFor } from '../coach';
import { explicitSleep, requestsOverride, safetyResponse } from '../bana-safety';
import { lifeTimeZone, type LifeTaskInput } from '../life-data';
import { planFor } from '../member-data';
import { clock, isProtected, minutesOf, shiftDay, validDay, type Activity } from '../plan';
import { freeSlots, unavailableSlots } from '../timelife';
import { recoveryStatus, relaxationSuggestion } from '../wellness';
import { configuredIntentProvider } from './bana-provider';
import { lifeTaskSchema, type LifeAction } from './life-schema';
import { intakeTasks } from '../task-intake';

const day = z.string().refine(validDay);
const time = z.number().int().min(0).max(1439);
const duration = z.number().int().min(1).max(720);
const title = z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/);
const target = { activityId: z.string().max(80).optional(), title: title.optional(),
  category: z.enum(['movement', 'nutrition']).optional(), from: time.optional() };

const intentSchema: z.ZodType<ProgramIntent> = z.discriminatedUnion('tool', [
  z.strictObject({ tool: z.literal('schedule'), day, topic: z.enum(['day', 'week', 'rest']) }),
  z.strictObject({ tool: z.literal('meeting'), day, start: time.optional(), duration: duration.optional(),
    title: title.optional(), movementMinutes: z.number().int().min(3).max(15).optional() }),
  z.strictObject({ tool: z.literal('work'), day, start: time.optional(), duration: duration.optional(),
    title: title.optional(), kind: z.enum(['work', 'focus']).optional() }),
  z.strictObject({ tool: z.literal('read'), day, topic: z.enum(['free', 'meal', 'energy', 'recovery', 'progress', 'profile', 'memory']) }),
  z.strictObject({ tool: z.literal('move'), day, start: time.optional(), ...target }),
  z.strictObject({ tool: z.literal('shorten'), day, duration: duration.optional(), ...target }),
  z.strictObject({ tool: z.literal('clarify'), day }),
]);

function adapterContext(context: ProgramContext, history: ChatEntry[]) {
  const { member, today, message } = context;
  const day = requestedDay(message, context.day, today);
  const profile = member.profile;
  return {
    message: redactIdentifiers(message), day, today, minute: context.minute, timezone: lifeTimeZone(member.life), tools: programTools,
    history: history.slice(-6).map(entry => ({ role: entry.role, text: redactIdentifiers(entry.text.slice(0, 300)) })),
    program: { focus: profile?.goalFocus, rhythm: profile?.rhythm, movement: profile?.movementStyle,
      hasConstraints: Boolean(profile?.limits.trim() || member.life?.profile?.movementLimits?.trim()), protectedTime: member.protectedTime },
    days: Array.from({ length: 7 }, (_, index) => {
      const date = shiftDay(day, index);
      return { day: date, checkIn: member.checkIns?.[date],
        activities: planFor(member, date, today).activities.filter(item => !item.skipped).slice(0, index ? 10 : 24).map(item => ({
          id: item.id, start: item.start, duration: item.duration, content: item.content, category: item.category, kind: item.kind,
          flexible: Boolean(item.window && !item.locked && !isProtected(item)), completed: item.completed, skipped: item.skipped,
        })),
      };
    }),
  };
}

function redactIdentifiers(text: string) {
  return text.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[email]').replace(/(?:\+?\d[ .-]?){9,15}/g, '[số liên hệ]');
}

async function understand(context: ProgramContext, history: ChatEntry[], signal: AbortSignal): Promise<ProgramIntent> {
  const local = localIntent(context);
  if (local.tool !== 'clarify' || !context.member.profile?.shareAiContext) return local;
  const provider = configuredIntentProvider();
  if (!provider) return local;
  const payload = adapterContext(context, history);
  const intent = intentSchema.parse(await provider.understand(payload, AbortSignal.any([signal, AbortSignal.timeout(9000)])));
  // External interpretations may offer previews only for the requested civil date.
  if (intent.day !== payload.day) return local;
  if (intent.tool === 'meeting' || intent.tool === 'work') {
    const timing = requestedTiming(plain(context.message));
    if (timing.invalid) return local;
    const duration = timing.start !== undefined && timing.end !== undefined && timing.end > timing.start
      ? timing.end - timing.start : timing.duration;
    return { ...intent, start: timing.start, duration };
  }
  return intent;
}

type ExplicitRecord = Extract<LifeAction, { type: 'check-in' | 'memory.save' | 'memory.delete' }>;

function recoveryOffer(context: ProgramContext, value: string) {
  const minutes = Number(value.match(/\b(?:co|con)\s+(\d{1,2})\s+phut\s+(?:ranh|nghi|thu gian)\b/)?.[1]);
  if (!minutes || minutes < 3 || minutes > 60 || !/\b(?:met|nghi|thu gian|phuc hoi)\b/.test(value) ||
    /\bkhong (?:muon|can) nghi\b/.test(value)) return undefined;
  const { member, today, minute } = context;
  const plan = planFor(member, today);
  const slots = freeSlots([...plan.activities, ...unavailableSlots(member, today, today)], minute, Math.min(1440, minute + minutes));
  const free = slots.find(([start, end]) => end - start >= 3);
  if (!free) return { text: 'Lịch hiện chưa có khoảng nghỉ phù hợp trong khung bạn vừa nêu. Bạn có thể nghỉ mắt hoặc thả lỏng ngay khi có khoảng trống.' };
  const profile = member.life?.profile;
  const avoidWalking = recoveryStatus(member, today) === 'rest' || Boolean(member.profile?.limits || profile?.movementLimits) || /\b(?:met|kiet suc)\b/.test(value);
  const suggestion = relaxationSuggestion(avoidWalking && profile?.relaxation === 'walk' ? { ...profile, relaxation: 'screen-break' } : profile, free);
  const after: Activity = { id: `care-${free[0]}`, title: suggestion.title, start: free[0], duration: suggestion.minutes,
    completed: false, category: 'recovery', icon: 'moon' };
  return { text: `${suggestion.title} trong ${suggestion.minutes} phút lúc ${clock(free[0])}. Phần thời gian còn lại để bạn tự chọn cách nghỉ.`,
    proposal: proposal(today, plan, [{ after }]), requireApproval: true };
}

export async function replyToMember(context: ProgramContext, history: ChatEntry[], signal: AbortSignal):
  Promise<ConversationReply & { record?: ExplicitRecord; tasks?: LifeTaskInput[]; fallback?: boolean }> {
  signal.throwIfAborted();
  const safety = safetyResponse(context.message);
  if (safety) return { text: safety };
  if (requestsOverride(context.message)) return { text: 'Bạn có thể yêu cầu BANA xem lịch hoặc đề xuất thay đổi trong tài khoản của mình.' };
  const sleep = explicitSleep(context.message);
  if (sleep) return { text: sleep.sleepMinutes! < 360
    ? 'Mình đã ghi nhận thời lượng ngủ bạn chia sẻ. Hôm nay ưu tiên nghỉ và xem lại các buổi tập chưa bắt đầu.'
    : 'Mình đã ghi nhận thời lượng ngủ bạn chia sẻ.',
    record: { type: 'check-in', day: context.today, values: sleep } };
  const normalized = plain(context.message).trim();
  const memory = context.member.life?.memories?.findLast(item => item.kind === 'movement' && item.active &&
    item.scope === 'planning' && (!item.until || item.until >= context.today) &&
    ['buổi sáng', 'buổi chiều', 'buổi tối', 'tránh buổi sáng'].includes(item.value));
  if (/\b(?:xoa|quen|bo)\b.*\b(?:ghi nho|so thich)\b.*\b(?:tap|van dong)\b/.test(normalized) &&
    !/\b(?:dung|khong)\b/.test(normalized)) {
    return memory ? { text: 'Mình đã xóa ghi nhớ về giờ tập.', record: { type: 'memory.delete', id: memory.id } }
      : { text: 'Bạn chưa có ghi nhớ về giờ tập đang được dùng.' };
  }
  const remember = /\b(?:tu gio|tu nay|hay nho|ghi nho)\b/.test(normalized) && !/\b(?:dung|khong|khoan) (?:ghi nho|luu)\b/.test(normalized);
  const preferred = normalized.match(/\b(?:thich|muon|uu tien)\b.*\b(?:tap|van dong)\b.*?\b(?:buoi\s+)?(sang|chieu|toi)\b/)?.[1];
  if (remember && preferred && !/\b(?:khong thich|khong muon|tranh|dung|khong xep)\b/.test(normalized)) {
    const preference = { sang: 'buổi sáng', chieu: 'buổi chiều', toi: 'buổi tối' }[preferred]!;
    return { text: `Mình đã ghi nhớ bạn thích tập vào ${preference}.`,
      record: { type: 'memory.save', id: memory?.id, kind: 'movement', value: preference, scope: 'planning', active: true } };
  }
  if (remember && /\b(?:khong thich|tranh|khong muon|dung xep|dung sap xep|khong xep)\b.*\b(?:tap|van dong)\b.*\bsang\b/.test(normalized)) {
    return { text: 'Mình đã ghi nhớ ưu tiên tránh tập buổi sáng. Bạn có thể sửa hoặc xóa trong Cài đặt.',
      record: { type: 'memory.save', id: memory?.id, kind: 'movement', value: 'tránh buổi sáng', scope: 'planning', active: true } };
  }
  const continuation = resumeTurn(context, history);
  if (continuation && 'text' in continuation) return continuation;
  if (continuation && 'intent' in continuation) {
    return { ...answerIntent(context, continuation.intent), supersedes: continuation.supersedes, requireApproval: true };
  }
  if (/\b(?:ban qua|qua ban|ban ca ngay|hom nay ban|hn ban)\b/.test(normalized) && !/\d/.test(normalized)) {
    return { text: 'Mình giữ nguyên lịch trước nhé. Bạn muốn dời việc nào hay tìm một khoảng nghỉ?' };
  }
  const rest = recoveryOffer(context, normalized);
  if (rest) return rest;
  if (/\b(?:hai|ba|bon|nam|[2-9])\s+deadline\b/.test(plain(context.message))) {
    return { text: 'Bạn cho mình tên và thời lượng dự kiến của từng việc nhé. Mình sẽ kiểm tra khoảng trống trước hạn.' };
  }
  const intake = continuation ?? intakeTasks(context);
  if ('issue' in intake && intake.issue) return { text: intake.issue };
  const tasks = intake.tasks;
  for (const task of tasks) {
    if (task.kind !== 'personal' || task.title !== 'Tập luyện') continue;
    const { member } = context;
    const now = context.at ?? Date.now();
    const locked = lockFor(member, task.day, { id: '', category: 'movement' }, now) ||
      planFor(member, task.day).activities.some(item => item.category === 'movement' && (item.locked || lockFor(member, task.day, item, now)));
    if (locked || member.coach?.guidance === 'rest' || recoveryStatus(member, task.day) === 'rest' || member.profile?.limits.trim() || member.life?.profile?.movementLimits?.trim()) {
      return { text: 'Mình chưa xếp thêm buổi tập vì lịch vận động đang được giữ hoặc có giới hạn cần tôn trọng. Bạn muốn mình chỉ xếp các việc còn lại không?' };
    }
  }
  const bed = minutesOf(context.member.profile?.sleepStart ?? '');
  const wake = minutesOf(context.member.profile?.sleepEnd ?? '');
  const awake = bed === undefined || wake === undefined ? 1440 : 1440 - (wake - bed + 1440) % 1440;
  const totals = new Map<string, number>();
  for (const task of tasks) totals.set(task.day, (totals.get(task.day) ?? 0) + (task.duration ?? 0) + task.travel);
  if ([...totals.values()].some(total => total >= awake)) {
    return { text: 'Danh sách vượt quá thời gian còn lại sau khi giữ giờ ngủ. Bạn có thể chọn việc ưu tiên, chia phần hoặc chuyển việc sang ngày khác. Mình chưa áp dụng thay đổi nào.' };
  }
  if (tasks.some(task => (task.duration ?? 0) > 720)) return { text: 'Bạn có thể chia việc kéo dài hơn 12 giờ thành các phần để mình tìm khung phù hợp và giữ thời gian ăn, nghỉ.' };
  if (tasks.length) {
    if (tasks.some(task => !lifeTaskSchema.safeParse(task).success || task.day < context.today)) {
      return { text: 'Bạn kiểm tra lại ngày, thời gian di chuyển và hạn chót nhé. Mình chưa xếp việc nào.' };
    }
    const index = tasks.findIndex(task => task.duration === undefined);
    if (index !== -1) return { text: 'Bạn cần bao nhiêu phút cho “' + tasks[index].title + '”?',
      pending: pendingTurn(context, { tool: 'tasks', index }), tasks, supersedes: continuation?.supersedes };
    return { text: totals.size === 1
      ? 'Mình đã tách các việc. Bạn có thể xem lịch đề xuất tại đây trước khi áp dụng.'
      : 'Mình đã tách các việc. Bạn có thể lưu vào TimeLife và xem lại theo từng ngày.', tasks, supersedes: continuation?.supersedes };
  }
  let intent: ProgramIntent;
  let fallback = false;
  try {
    intent = await understand(context, history, signal);
  } catch {
    signal.throwIfAborted();
    intent = localIntent(context);
    fallback = true;
  }
  signal.throwIfAborted();
  const reply = answerIntent(context, intent);
  if (context.member.life?.communicationStyle === 'concise' && reply.proposal) {
    reply.text = reply.text.replace(/ (?:Bạn có thể xem và duyệt bên dưới|Bạn xem thay đổi bên dưới trước khi áp dụng)\.$/u, '');
  }
  return fallback && intent.tool === 'clarify'
    ? { ...reply, text: 'BANA chưa phân tích được câu này. Bạn có thể thử lại hoặc nhập giờ trực tiếp trong Lịch trình.', fallback }
    : { ...reply, fallback, requireApproval: localIntent(context).tool === 'clarify' };
}
