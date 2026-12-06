import { z } from 'zod';
import { demoBana, type BanaClient } from '../bana';
import { clock, isPending, isWorkActivity, ordered } from '../plan';

const time = z.number().int().min(0).max(1439);
const duration = z.number().int().min(1).max(720);
const title = z.string().trim().max(80).regex(/^[^"“”\r\n]+$/);
const intentSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('getDailySchedule') }),
  z.object({ tool: z.literal('getWorkSchedule') }),
  z.object({ tool: z.literal('proposeWork'), start: time, duration, kind: z.enum(['work', 'focus', 'meeting']), flexible: z.boolean().optional(), title: title.optional() }),
  z.object({ tool: z.literal('moveWork'), from: time, to: time, title }),
  z.object({ tool: z.literal('proposeWorkout'), start: time.optional(), duration: duration.optional() }),
  z.object({ tool: z.literal('proposeMeal'), meal: z.enum(['lunch', 'dinner']), start: time }),
  z.object({ tool: z.literal('getRestPlan') }),
]);

function asRequest(intent: z.infer<typeof intentSchema>) {
  switch (intent.tool) {
    case 'getDailySchedule': return 'Lịch tiếp theo của mình là gì?';
    case 'getWorkSchedule': return 'Lịch làm việc của mình';
    case 'getRestPlan': return 'Thời gian phục hồi';
    case 'proposeWork': {
      const label = { work: 'công việc', focus: 'phiên tập trung', meeting: 'cuộc họp' }[intent.kind];
      return `Xếp ${label} ${intent.title ? `“${intent.title}”` : ''} lúc ${clock(intent.start)} trong ${intent.duration} phút ${intent.flexible ? 'linh hoạt' : ''}`;
    }
    case 'moveWork': return `Dời công việc “${intent.title}” từ ${clock(intent.from)} sang ${clock(intent.to)}`;
    case 'proposeWorkout': return `Dời buổi tập ${intent.start === undefined ? '' : `lúc ${clock(intent.start)}`} ${intent.duration === undefined ? '' : `còn ${intent.duration} phút`}`;
    case 'proposeMeal': return `Dời bữa ${intent.meal === 'lunch' ? 'trưa' : 'tối'} lúc ${clock(intent.start)}`;
  }
}

export const serverBana: BanaClient = {
  async reply(request, signal) {
    const endpoint = process.env.BFIT_BANA_URL;
    if (!endpoint) return demoBana.reply(request, signal);
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid BANA endpoint');
    const timeout = AbortSignal.timeout(12_000);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.BFIT_BANA_TOKEN) headers.Authorization = `Bearer ${process.env.BFIT_BANA_TOKEN}`;
    const response = await fetch(url, {
      method: 'POST', headers, cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: JSON.stringify({
        message: request.message, day: request.day,
        tools: intentSchema.options.map(option => option.shape.tool.value),
        slots: ordered(request.plan.activities).filter(isPending).map(activity => ({
          start: activity.start, duration: activity.duration,
          category: activity.category ?? (isWorkActivity(activity) ? 'work' : 'personal'),
          flexible: Boolean(activity.window && !activity.locked),
        })),
      }),
    });
    if (!response.ok) throw new Error('BANA adapter request failed');
    const raw = await response.text();
    if (raw.length > 6000) throw new Error('BANA adapter response is too large');
    const intent = intentSchema.parse(JSON.parse(raw));
    return demoBana.reply({ ...request, message: asRequest(intent) }, signal);
  },
};
