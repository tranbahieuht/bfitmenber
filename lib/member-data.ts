import type { ChatEntry, ScheduleProposal } from './bana';
import { type DayPlan, type MovementStyle } from './plan';
import type { ProgramWeek } from './onboarding';
import type { LifeState } from './life-data';
import type { BodyState } from './body';
import type { CoachState } from './coach';
import type { MemberSupport } from './member-support';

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
  hydrationMl?: number;
  sleepStart: string;
  sleepEnd: string;
  limits: string;
  rhythm?: 'fixed' | 'variable';
  workDays?: number[];
  breakfast?: string;
  lunch?: string;
  dinner?: string;
  movementStyle?: MovementStyle;
  movementDays?: number;
  equipment?: 'none' | 'chair';
  goalFocus?: 'balance' | 'move' | 'recover';
  shareAiContext?: boolean;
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
  decisions: Record<string, 'applied' | 'dismissed' | 'undone' | 'stale' | 'pending' | 'rejected'>;
  undo: Record<string, ScheduleProposal>;
  history?: ChangeRecord[];
  checkIns?: Record<string, CheckIn>;
  reflections?: Record<string, string>;
  weeks?: Record<string, ProgramWeek>;
  coachDraft?: string;
  life?: LifeState;
  body?: BodyState;
  // Admin governance: operating mode, locks and BANA drafts waiting for review.
  coach?: CoachState;
  support?: MemberSupport;
  // Server-issued, account-scoped capability for a single proposal decision.
  issued?: Record<string, ScheduleProposal>;
}

export interface MemberAccount {
  id: string;
  email: string;
  revision: number;
  banaMode: 'rules' | 'adapter';
  state: MemberState;
}

export const initialMember: MemberState = { name: '', autoAdjust: false, days: {}, chats: {}, activeChats: {}, decisions: {}, undo: {} };
const emptyPlan: DayPlan = { activities: [], habits: [] };

export function autonomyOf(member: MemberState) {
  return member.autonomy ?? (member.autoAdjust ? 'assisted' : 'manual');
}

export function planFor(member: MemberState, day: string, today?: string): DayPlan;
export function planFor(member: MemberState, day: string) {
  return member.days[day] ?? programBaseline(member, day) ?? emptyPlan;
}

export function programBaseline(member: MemberState, day: string) {
  return Object.values(member.weeks ?? {}).find(week => week.days[day])?.days[day];
}

export function dailyProgramBaseline(member: MemberState, day: string) {
  const plan = programBaseline(member, day);
  if (!plan) return undefined;
  const moves = member.life?.deferred?.filter(move => !move.undone && (move.sourceDay === day || move.targetDay === day));
  if (!moves?.length) return plan;
  return { ...plan, activities: [
    ...plan.activities.filter(item => !moves.some(move => move.sourceDay === day && move.before.id === item.id)),
    ...moves.filter(move => move.targetDay === day).map(move => move.target),
  ] };
}
