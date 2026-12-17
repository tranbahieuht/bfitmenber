import { plain, requestedTiming } from './bana';
import { asksToShorten, requestedDay, type ProgramContext } from './bana-program';
import type { LifeTaskInput, LifeTaskKind } from './life-data';

const travelWords = /\b(?:di chuyen|di den (?:do|day)|di toi do|di duong|di lai|di xe|di toi cho hen)\b/;
const defaultTitles = { work: 'Làm việc', study: 'Lịch học', personal: 'Việc cá nhân', meeting: 'Cuộc họp' };
const personalTasks = ['Đọc sách', 'Đón con', 'Đi chợ', 'Đi chơi', 'Nấu ăn', 'Dọn nhà', 'Mua sắm'];

function personalTitle(value: string) {
  return personalTasks.find(label => (' ' + value + ' ').includes(' ' + plain(label) + ' '));
}

function taskKind(value: string): LifeTaskKind | undefined {
  if (/\b(?:hop|meeting|gap khach|hen khach)\b/.test(value) && !/\b(?:phu hop|ket hop)\b/.test(value)) return 'meeting';
  if (/\b(?:hoc|lop hoc|on bai)\b/.test(value)) return 'study';
  if (/\b(?:lam viec|lam them|tang ca|deadline)\b/.test(value)) return 'work';
  if (personalTitle(value) || /\b(?:viec ca nhan|cho nguoi yeu|tap|van dong)\b/.test(value)) return 'personal';
}

function taskTitle(part: string, value: string, kind: LifeTaskKind) {
  if (kind === 'personal' && /\b(?:tap|van dong)\b/.test(value)) return 'Tập luyện';
  const named = part.match(/[“"]([^”"]{1,80})[”"]/)?.[1].trim();
  if (named) return named;
  if (kind === 'meeting' && /\b(?:gap khach|hen khach)\b/.test(value)) return 'Gặp khách';
  if (kind === 'study') {
    const subject = part.match(/(?:^|\s)(?:học|hoc)\s+(.+?)(?=\s+(?:lúc|luc|từ|tu|trước|truoc|trong|vào|vao)\s|\s+\d|[.!?]|$)/iu)?.[1].trim();
    if (subject && !/^(?:tu|luc|trong|truoc|vao|\d)/.test(plain(subject))) return ('Học ' + subject).slice(0, 80);
  }
  if (/\bcho nguoi yeu\b/.test(value)) return 'Dành thời gian cho người yêu';
  if (kind === 'personal') return personalTitle(value) ?? defaultTitles[kind];
  return defaultTitles[kind];
}

function splitTravel(value: string) {
  const travel = value.match(travelWords);
  if (!travel) return { value };
  const before = value.slice(0, travel.index);
  const after = value.slice(travel.index! + travel[0].length);
  const trailing = after.match(/^\s*(?:(?:mat|can|het|khoang|them)\s+)*(\d{1,3})\s*phut\b/);
  const leading = before.match(/(\d{1,3})\s*phut(?:\s+de)?\s*$/);
  const minutes = Number(trailing?.[1] ?? leading?.[1]);
  return { value: (trailing ? before + after.slice(trailing[0].length) : before.slice(0, leading?.index) + after).trim(), minutes };
}

export function intakeTasks(context: ProgramContext): { tasks: LifeTaskInput[]; issue?: string } {
  const date = requestedDay(context.message, context.day, context.today);
  const parts = context.message.split(/[,;\n]|\s+(?:sau đó|sau do|rồi|roi|và|va)\s+/iu).filter(part => part.trim());
  const tasks: LifeTaskInput[] = [];
  const travel: { index: number; minutes: number }[] = [];
  const fail = (issue: string) => ({ tasks: [], issue });
  let invalid = false;
  if (parts.length > 12) return fail('Mình có thể tách tối đa 12 phần một lần. Bạn chia danh sách thành hai tin giúp mình nhé.');
  for (const part of parts) {
    const section = plain(part).trim().replace(/(\d)\s*(?:p|ph|min)\b/g, '$1 phut');
    const { value, minutes } = splitTravel(section);
    const kind = taskKind(value);
    if (minutes !== undefined && (!Number.isInteger(minutes) || minutes <= 0 || minutes > 360)) {
      return fail('Bạn cần bao nhiêu phút để di chuyển đến chỗ hẹn?');
    }
    if (!kind) {
      if (minutes !== undefined) travel.push({ index: tasks.length, minutes });
      else if (/\b\d+\s*(?:phut|tieng|h|gio)\b/.test(value) && !/\b(?:chi con|chi co|con)\b/.test(value)) invalid = true;
      continue;
    }
    // Leave direct schedule edits and same-day workout reductions to the activity resolver.
    if (asksToShorten(value) || /\b(?:doi|lui|chuyen|khong|huy|xem|kiem tra|may gio|luc nao|tiep theo|ke tiep|hop xong)\b/.test(value)) return { tasks: [] };
    const deadlinePart = value.split(/\b(?:truoc|cham nhat|han cuoi)\s+/);
    const deadline = deadlinePart.length > 1 ? requestedTiming('truoc ' + deadlinePart[1]).start : undefined;
    const timing = requestedTiming(deadlinePart[0]);
    const hasRange = timing.start !== undefined && timing.end !== undefined && /\b(?:den|toi)\b|[–—-]/.test(deadlinePart[0]);
    const start = timing.start;
    const duration = hasRange ? timing.end! - start! : timing.duration;
    if (timing.invalid || deadlinePart.length > 1 && deadline === undefined || duration !== undefined && duration <= 0) invalid = true;
    const flexible = kind === 'work' && /\blinh hoat\b/.test(value) && Boolean(duration && duration >= 60 && start === undefined);
    tasks.push({
      day: requestedDay(part, date, context.today), kind, title: taskTitle(part, value, kind), start, duration, deadline,
      priority: /\b(?:gap ngay|bat buoc|deadline)\b/.test(value) ? 'high' : 'normal', energy: 'medium',
      travel: minutes ?? 0, dependencies: [], split: flexible, minimum: flexible ? 30 : undefined, defer: false,
    });
  }
  if (!tasks.length) return { tasks: [] };
  for (const leg of travel) {
    const fixed = tasks.filter(task => task.start !== undefined && task.kind === 'meeting');
    const target = fixed.length === 1 ? fixed[0] : tasks[leg.index - 1] ?? tasks[leg.index];
    if (!target || target.start === undefined || target.travel) return fail('Bạn cần di chuyển trước việc nào và trong bao lâu?');
    target.travel = leg.minutes;
  }
  if (tasks.length === 1 && !tasks[0].travel && (tasks[0].start !== undefined || tasks[0].kind === 'meeting' && tasks[0].deadline === undefined ||
    tasks[0].duration === undefined && tasks[0].deadline === undefined)) return { tasks: [] };
  if (invalid) return fail('Mình chưa tách được đủ giờ của từng việc. Bạn kiểm tra lại từng khung và ngăn cách các việc bằng dấu phẩy nhé.');
  return { tasks };
}
