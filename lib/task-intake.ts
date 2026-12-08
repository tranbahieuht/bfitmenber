import { plain, requestedTiming } from './bana';
import { requestedDay, type ProgramContext } from './bana-program';
import type { LifeTaskInput } from './life-data';

export function intakeTasks(context: ProgramContext): LifeTaskInput[] {
  const date = requestedDay(context.message, context.day, context.today);
  const parts = context.message.split(/[,;\n]|\bsau đó\b|\brồi\b|\bvà\s+(?=có|muốn|cần|dành|học|làm|tập|đi|tôi)/iu).slice(0, 12);
  const tasks = parts.flatMap(part => {
    const value = plain(part).trim().replace(/(\d)\s*p\b/g, '$1 phut');
    if (/\b(?:rut ngan|doi y|khong?|huy|khong muon|hoi y)\b/.test(value)) return [];
    const kind = /\b(?:hop|meeting)\b/.test(value) ? 'meeting'
      : /\b(?:hoc|lop hoc)\b/.test(value) ? 'study'
        : /\b(?:lam viec|lam them|tang ca|deadline)\b/.test(value) ? 'work'
          : /\b(?:di choi|di cho|viec ca nhan|don con|cho nguoi yeu|tap gym)\b/.test(value) ? 'personal' : undefined;
    if (!kind) return [];
    if (/(?:\b[2-9]|\bhai|\bba|\bbon|\bnam)\s+deadline\b/.test(value)) return [];
    const timing = requestedTiming(value);
    if (timing.invalid) return [];
    const named = part.match(/[“"]([^”"]{1,80})[”"]/)?.[1].trim();
    const durationWord = /\b(\d{1,2})\s*(?:tieng|gio)(?:\s*(\d{1,2})\s*phut)?\b/.exec(value);
    const hasRange = /\btu\b.*\b(?:den|toi)\b/.test(value) && timing.start !== undefined && timing.end !== undefined;
    const deadline = /\btruoc\s+/.test(value) ? requestedTiming(value.split(/\btruoc\s+/).at(-1) ?? '').start : undefined;
    const start = hasRange || /\b(?:luc|bat dau)\b/.test(value) && deadline === undefined ? timing.start : undefined;
    const duration = hasRange ? timing.end! - timing.start! : timing.duration ??
      (durationWord && start === undefined && deadline === undefined ? Number(durationWord[1]) * 60 + Number(durationWord[2] ?? 0) : undefined);
    const title = named || (/\bhoc tieng anh\b/.test(value) ? 'Học tiếng Anh' :
      /\bcho nguoi yeu\b/.test(value) ? 'Dành thời gian cho người yêu' :
      ({ work: 'Làm việc', study: 'Lịch học', personal: 'Việc cá nhân', meeting: 'Cuộc họp' } as const)[kind]);
    const flexible = kind === 'work' && /\blinh hoat\b/.test(value) && Boolean(duration && duration >= 60 && start === undefined);
    const task: LifeTaskInput = {
      day: requestedDay(part, date, context.today), kind, title, start, duration, deadline,
      priority: /\b(?:gap|bat buoc|deadline)\b/.test(value) ? 'high' : 'normal', energy: 'medium',
      travel: 0, dependencies: [], split: flexible, minimum: flexible ? 30 : undefined, defer: false,
    };
    return [task];
  });
  return tasks.length > 1 || tasks.length === 1 && (tasks[0].start === undefined && (tasks[0].duration !== undefined || tasks[0].deadline !== undefined)) ? tasks : [];
}
