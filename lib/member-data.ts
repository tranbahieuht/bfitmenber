import type { ChatEntry, ScheduleProposal } from './bana';
import { demoPlan, nextDay, type DayPlan } from './plan';

export type Autonomy = 'manual' | 'assisted' | 'adaptive';
export type CheckIn = 'busy' | 'balanced' | 'tired';

export interface MemberProfile {
  goal: string;
  routine: string;
  workStart: string;
  workEnd: string;
  fixed: string;
  movement: string;
  meals: string;
  sleepStart: string;
  sleepEnd: string;
  limits: string;
}

export interface ChangeRecord {
  proposal: ScheduleProposal;
  at: number;
  undone?: boolean;
}

export interface MemberState {
  name: string;
  sample?: boolean;
  autoAdjust: boolean;
  autonomy?: Autonomy;
  protectedTime?: readonly [number, number];
  profile?: MemberProfile;
  days: Record<string, DayPlan>;
  chats: Record<string, ChatEntry[]>;
  activeChats: Record<string, string>;
  decisions: Record<string, 'applied' | 'dismissed' | 'undone' | 'stale'>;
  undo: Record<string, ScheduleProposal>;
  history?: ChangeRecord[];
  checkIns?: Record<string, CheckIn>;
  reflections?: Record<string, string>;
}

export interface MemberAccount {
  id: string;
  email: string;
  revision: number;
  banaMode: 'rules' | 'adapter';
  state: MemberState;
}

export const initialMember: MemberState = { name: 'Hiếu', autoAdjust: false, days: {}, chats: {}, activeChats: {}, decisions: {}, undo: {} };
const emptyPlan: DayPlan = { activities: [], habits: [] };

export function autonomyOf(member: MemberState) {
  return member.autonomy ?? (member.autoAdjust ? 'assisted' : 'manual');
}

export function planFor(member: MemberState, day: string, today: string) {
  const saved = member.days[day];
  if (saved) return saved;
  if (member.sample === false) return emptyPlan;
  if (day === today) return demoPlan(true);
  return day && day === nextDay(today) ? demoPlan(false) : emptyPlan;
}
