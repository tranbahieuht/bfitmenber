import type { Activity } from './plan';

export const defaultTimeZone = 'Asia/Ho_Chi_Minh';

export const foodRestrictions = ['peanut', 'tree-nut', 'soy', 'milk', 'egg', 'wheat', 'fish', 'shellfish', 'sesame', 'beef', 'pork', 'chicken'] as const;
export type FoodRestriction = typeof foodRestrictions[number];
export const lifeGoalLabels = { maintain: 'Duy trì', strength: 'Tăng sức mạnh', fitness: 'Cải thiện thể lực', energy: 'Tăng năng lượng' };
export const foodLabels: Record<FoodRestriction, string> = {
  peanut: 'Đậu phộng', 'tree-nut': 'Hạt cây', soy: 'Đậu nành', milk: 'Sữa', egg: 'Trứng', wheat: 'Lúa mì',
  fish: 'Cá', shellfish: 'Hải sản có vỏ', sesame: 'Mè', beef: 'Bò', pork: 'Heo', chicken: 'Gà',
};

export interface LifeProfile {
  age?: number;
  heightCm?: number;
  weightKg?: number;
  energyEquationSex?: 'female' | 'male';
  activity?: 'low' | 'moderate' | 'high';
  experience?: 'starting' | 'regular' | 'experienced';
  goal?: 'maintain' | 'strength' | 'fitness' | 'energy';
  movementLimits?: string;
  energyEstimate?: boolean;
  equipment?: 'none' | 'home-weights' | 'gym';
  exerciseMinutes?: number;
  movementPreference?: 'morning' | 'afternoon' | 'evening' | 'any';
  occupation?: string;
  commuteMinutes?: number;
  responsibilities?: string;
  busy?: 'low' | 'moderate' | 'high';
  timeZone?: string;
  mealsPerDay?: number;
  allergies?: FoodRestriction[];
  excludes?: FoodRestriction[];
  otherFoodLimits?: string;
  favoriteFoods?: string;
  diet?: 'any' | 'vegetarian' | 'vegan';
  cooking?: 'prepare' | 'buy' | 'either';
  mealBudgetVnd?: number;
  preparationMinutes?: number;
  relaxation?: 'walk' | 'music' | 'journal' | 'breath' | 'social' | 'screen-break';
  downtime?: string;
}

export interface CheckInValues {
  fatigue?: number;
  programFit?: number;
  mood?: number;
  energy?: number;
  stress?: number;
  sleepMinutes?: number;
  sleepQuality?: number;
}

export interface LifeCheckIn extends CheckInValues {
  at: number;
  source: 'member';
}

export const memoryKinds = ['movement', 'nutrition', 'recovery', 'wellbeing', 'routine', 'goal'] as const;
export type MemoryKind = typeof memoryKinds[number];

export interface LifeMemory {
  id: string;
  kind: MemoryKind;
  value: string;
  source: 'member' | 'behavior';
  confidence: 'confirmed' | 'inferred';
  scope: 'planning' | 'conversation';
  at: number;
  until?: string;
  active: boolean;
}

export const taskKinds = ['work', 'study', 'personal', 'meeting'] as const;
export type LifeTaskKind = typeof taskKinds[number];

export interface LifeTaskInput {
  title: string;
  kind: LifeTaskKind;
  day: string;
  start?: number;
  duration?: number;
  minimum?: number;
  estimated?: boolean;
  deadline?: number;
  priority: 'low' | 'normal' | 'high';
  energy: 'low' | 'medium' | 'high';
  travel: number;
  split: boolean;
  defer: boolean;
  dependencies: string[];
  repeat?: { days: number[]; until?: string };
}

export interface LifeTask extends LifeTaskInput {
  id: string;
  at: number;
  source: 'member' | 'bana';
}

export interface TaskIntakeDraft {
  id: string;
  at: number;
  tasks: LifeTaskInput[];
}

export type NoticeKind = 'workload' | 'recovery' | 'movement' | 'schedule' | 'weekly';
export interface LifeNotice {
  id: string;
  kind: NoticeKind;
  day: string;
  text: string;
  href: string;
  at: number;
  seen?: boolean;
}

export interface NoticePreferences {
  enabled: boolean;
  groups: NoticeKind[];
  quietStart: number;
  quietEnd: number;
}

export interface ActivityFeedback {
  status: 'partial' | 'hard' | 'easy' | 'no-time' | 'dislike' | 'tired' | 'swap';
  at: number;
}

export const mealKinds = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealKind = typeof mealKinds[number];
export interface MealLog {
  id: string;
  kind: MealKind;
  text: string;
  at: number;
  source: 'member';
}

export interface DeferredWorkout {
  id: string;
  sourceDay: string;
  targetDay: string;
  before: Activity;
  target: Activity;
  at: number;
  undone?: boolean;
}

export type WorkoutPreview = Pick<DeferredWorkout, 'sourceDay' | 'targetDay' | 'before' | 'target'>;

export interface LifeState {
  communicationStyle?: 'concise' | 'supportive';
  profile?: LifeProfile;
  profileSource?: Partial<Record<keyof LifeProfile, { at: number; source: 'member'; confidence: 'confirmed' }>>;
  consentAt?: number;
  memories?: LifeMemory[];
  learnFromActivity?: boolean;
  checkIns?: Record<string, LifeCheckIn>;
  movementHolds?: Record<string, string[]>;
  feedback?: Record<string, Record<string, ActivityFeedback>>;
  meals?: Record<string, MealLog[]>;
  deferred?: DeferredWorkout[];
  tasks?: LifeTask[];
  acceptedTaskDrafts?: Record<string, number>;
  taskSchedules?: Record<string, string>;
  notices?: LifeNotice[];
  noticePreferences?: NoticePreferences;
}

export function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return !/^[+-]/.test(value);
  } catch { return false; }
}

export function lifeTimeZone(life?: LifeState) {
  return life?.profile?.timeZone || defaultTimeZone;
}
