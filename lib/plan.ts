export const categories = [
  { id: 'movement', name: 'Vận động', description: 'Khởi động, đi bộ và các buổi tập theo kế hoạch.' },
  { id: 'nutrition', name: 'Dinh dưỡng', description: 'Các bữa ăn và nhịp bổ sung nước trong ngày.' },
  { id: 'recovery', name: 'Phục hồi', description: 'Khoảng nghỉ, thư giãn và thời gian dành cho giấc ngủ.' },
] as const;

export type Category = typeof categories[number]['id'];
export type ActivityIcon = 'sunrise' | 'laptop' | 'lunch' | 'movement' | 'dinner' | 'moon' | 'meeting' | 'event' | 'work';

export const activityKinds = {
  personal: { label: 'Cá nhân', icon: 'event' },
  work: { label: 'Làm việc', icon: 'work' },
  focus: { label: 'Tập trung', icon: 'laptop' },
  meeting: { label: 'Cuộc họp', icon: 'meeting' },
} as const satisfies Record<string, { label: string; icon: ActivityIcon }>;

export type ActivityKind = keyof typeof activityKinds;
export const workWindow = [420, 1350] as const;

export interface ActivityDraft {
  title: string;
  start: number;
  end: number;
  kind: ActivityKind;
  flexible: boolean;
}

export interface Activity {
  id: string;
  title: string;
  icon: ActivityIcon;
  start: number;
  duration: number;
  category?: Category;
  completed: boolean;
  skipped?: boolean;
  locked?: boolean;
  kind?: ActivityKind;
  window?: readonly [number, number];
  origin?: 'member';
}

export function activityKind(activity: Activity): ActivityKind {
  if (activity.kind) return activity.kind;
  if (activity.icon === 'laptop') return 'focus';
  if (activity.icon === 'meeting' || activity.icon === 'work') return activity.icon;
  return 'personal';
}

export function isWorkActivity(activity: Activity) {
  return activityKind(activity) !== 'personal';
}

export function canManageActivity(activity: Activity) {
  return activity.origin === 'member' || isWorkActivity(activity);
}

export function canEditActivity(activity: Activity) {
  return !activity.locked && (canManageActivity(activity) || Boolean(activity.window));
}

export function isPending(activity: Activity) {
  return !activity.completed && !activity.skipped;
}

export function minutesOf(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return undefined;
  const [hour, minute] = time.split(':').map(Number);
  return hour < 24 && minute < 60 ? hour * 60 + minute : undefined;
}

export function protectedSlots(time?: readonly [number, number]): Activity[] {
  if (!time || time[0] === time[1]) return [];
  const [start, end] = time;
  const windows = start < end ? [[start, end]] : [[0, end], [start, 1440]];
  return windows.filter(([open, close]) => close > open).map(([open, close], index) => ({
    id: `protected-${index}`, title: 'Khung giờ được bảo vệ', start: open, duration: close - open,
    icon: 'moon', completed: false, locked: true,
  }));
}

export function workFlexWindow(activity: Activity | undefined, start: number, end: number) {
  const window = activity?.window;
  return window && start >= window[0] && end <= window[1] ? window : workWindow;
}

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${remainder} phút`;
  return remainder ? `${hours} giờ ${remainder} phút` : `${hours} giờ`;
}

export interface Habit {
  id: string;
  title: string;
  category: Category;
  completed: boolean;
}

export interface DayPlan {
  activities: Activity[];
  habits: Habit[];
}

const activitySeed: Activity[] = [
  { id: 'wake', title: 'Thức dậy & khởi động', icon: 'sunrise', start: 420, duration: 30, category: 'movement', completed: true },
  { id: 'focus', title: 'Học / Làm việc (Focus)', icon: 'laptop', start: 510, duration: 30, completed: false, window: [450, 720] },
  { id: 'lunch', title: 'Ăn trưa & nghỉ ngắn', icon: 'lunch', start: 720, duration: 30, category: 'nutrition', completed: false, window: [690, 840] },
  { id: 'strength', title: 'Tập luyện (Strength)', icon: 'movement', start: 1050, duration: 45, category: 'movement', completed: false, window: [960, 1260] },
  { id: 'dinner', title: 'Ăn tối', icon: 'dinner', start: 1110, duration: 30, category: 'nutrition', completed: false, window: [1080, 1260] },
  { id: 'sleep', title: 'Ngủ & phục hồi', icon: 'moon', start: 1350, duration: 510, category: 'recovery', completed: false },
];

const habitSeed: Record<Category, readonly string[]> = {
  movement: ['Giãn cơ', 'Đi bộ ngắn', 'Vận động khớp'],
  nutrition: ['Uống nước khi thức dậy', 'Bữa sáng', 'Bổ sung nước sau bữa sáng', 'Bữa phụ sáng', 'Uống nước giữa buổi', 'Chuẩn bị bữa trưa'],
  recovery: ['Kiểm tra cảm nhận cơ thể', 'Thở chậm', 'Tiếp xúc ánh sáng buổi sáng', 'Thả lỏng cổ vai', 'Nghỉ mắt', 'Khoảng lặng buổi sáng', 'Tạm rời màn hình', 'Lên kế hoạch nghỉ ngơi', 'Thư giãn cuối ngày', 'Chuẩn bị đi ngủ'],
};

export function demoPlan(started: boolean): DayPlan {
  return {
    activities: activitySeed.map(activity => ({ ...activity, completed: started && activity.completed })),
    habits: categories.flatMap(({ id: category }) => habitSeed[category].map((title, index) => ({
      id: `${category}-${index}`, title, category, completed: started && (category !== 'recovery' || index < 8),
    }))),
  };
}

export function ordered(activities: Activity[]) {
  return [...activities].sort((first, second) => first.start - second.start);
}

export function clock(minutes: number) {
  const normalized = minutes % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

export function progress(plan: DayPlan) {
  const tasks = [...plan.activities, ...plan.habits];
  return categories.map(category => {
    const planned = tasks.filter(task => task.category === category.id);
    const done = planned.filter(task => task.completed).length;
    return { ...category, done, total: planned.length, percent: planned.length ? Math.round(done * 100 / planned.length) : 0 };
  });
}

const zone = 'Asia/Ho_Chi_Minh';
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayLabel = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' });
const fullDayLabel = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const wallClock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function localDay() {
  return dayKey.format(new Date());
}

export function localMinute() {
  return minutesOf(wallClock.format(new Date())) ?? 0;
}

export function nextActivity(activities: Activity[], day: string, today: string, minute: number) {
  if (day && today && day < today) return undefined;
  return ordered(activities).find(item => isPending(item) && (!day || day !== today || item.start + item.duration > minute));
}

export function optimizationPrompt(activity: Activity) {
  if (activity.id === 'strength') return 'Dời buổi tập sang ';
  if (activity.category === 'nutrition') return `Dời ${activity.id === 'lunch' ? 'bữa trưa' : 'bữa tối'} sang `;
  if (isWorkActivity(activity)) return `Dời công việc “${activity.title.replace(/["“”]/g, '')}” sang `;
  return 'Lịch tiếp theo của mình là gì?';
}

function parseDay(day: string) {
  return new Date(`${day}T12:00:00Z`);
}

function keyOf(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function validDay(day: string | null): day is string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = parseDay(day);
  return Number.isFinite(+date) && keyOf(date) === day;
}

export function shiftDay(day: string, offset: number) {
  if (!day) return '';
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return keyOf(date);
}

export function nextDay(day: string) {
  return shiftDay(day, 1);
}

export function formatDay(day: string, withYear = false) {
  if (!day) return 'Hôm nay';
  const value = (withYear ? fullDayLabel : dayLabel).format(parseDay(day));
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function firstOfMonth(day: string) {
  return `${day.slice(0, 7)}-01`;
}

export function shiftMonth(month: string, offset: number) {
  const date = parseDay(month);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return keyOf(date);
}

export function monthDays(month: string) {
  const first = parseDay(month);
  const leading = (first.getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => shiftDay(month, index - leading));
}

export function formatMonth(month: string) {
  return `Tháng ${Number(month.slice(5, 7))}, ${month.slice(0, 4)}`;
}
