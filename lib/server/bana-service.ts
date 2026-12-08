import { z } from 'zod';
import { executeProgramIntent, localIntent, programTools, requestedDay, type ProgramContext, type ProgramIntent } from '../bana-program';
import { plain, requestedTiming, type BanaResponse, type ChatEntry } from '../bana';
import { explicitSleep, requestsOverride, safetyResponse } from '../bana-safety';
import { lifeTimeZone, type LifeTaskInput } from '../life-data';
import { planFor } from '../member-data';
import { isProtected, shiftDay, validDay } from '../plan';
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
    const input = [context.previousMessage, context.message].filter(Boolean).join(' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, '');
    const timing = requestedTiming(plain(input));
    if (timing.invalid) return local;
    const duration = timing.start !== undefined && timing.end !== undefined && timing.end > timing.start
      ? timing.end - timing.start : timing.duration;
    return { ...intent, start: timing.start, duration };
  }
  return intent;
}

type ExplicitRecord = Extract<LifeAction, { type: 'check-in' | 'memory.save' }>;

export async function replyToMember(context: ProgramContext, history: ChatEntry[], signal: AbortSignal):
  Promise<BanaResponse & { record?: ExplicitRecord; tasks?: LifeTaskInput[]; fallback?: boolean; requireApproval?: boolean }> {
  signal.throwIfAborted();
  const safety = safetyResponse(context.message);
  if (safety) return { text: safety };
  if (requestsOverride(context.message)) return { text: 'Bạn có thể yêu cầu BANA xem lịch hoặc đề xuất thay đổi trong tài khoản của mình.' };
  const sleep = explicitSleep(context.message);
  if (sleep) return { text: sleep.sleepMinutes! < 360
    ? 'Mình đã ghi nhận thời lượng ngủ bạn chia sẻ. Hôm nay ưu tiên nghỉ và xem lại các buổi tập chưa bắt đầu.'
    : 'Mình đã ghi nhận thời lượng ngủ bạn chia sẻ.',
    record: { type: 'check-in', day: context.today, values: sleep } };
  if (/^(?:hay nho|ghi nho)\b.*\b(?:khong thich|tranh|khong muon)\b.*\b(?:tap|van dong)\b.*\bsang\b/.test(plain(context.message))) {
    return { text: 'Mình đã ghi nhớ ưu tiên tránh tập buổi sáng. Bạn có thể sửa hoặc xóa trong Cài đặt.',
      record: { type: 'memory.save', kind: 'movement', value: 'tránh buổi sáng', scope: 'planning', active: true } };
  }
  if (/\b(?:hai|ba|bon|nam|[2-9])\s+deadline\b/.test(plain(context.message))) {
    return { text: 'Bạn cho mình tên và thời lượng dự kiến của từng việc nhé. Mình sẽ kiểm tra khoảng trống trước hạn.' };
  }
  const tasks = intakeTasks(context);
  if (tasks.length && tasks.every(task => lifeTaskSchema.safeParse(task).success)) {
    return { text: 'Mình đã tách các việc bạn nhắc đến. Bạn có thể lưu vào TimeLife và bổ sung giờ hoặc thời lượng còn thiếu trước khi xếp lịch.', tasks };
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
  const reply = executeProgramIntent(context, intent);
  return fallback && intent.tool === 'clarify'
    ? { ...reply, text: 'BANA chưa phân tích được câu này. Bạn có thể thử lại hoặc nhập giờ trực tiếp trong Lịch trình.', fallback }
    : { ...reply, fallback, requireApproval: localIntent(context).tool === 'clarify' };
}
