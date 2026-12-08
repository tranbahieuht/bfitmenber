import type { MemberState } from './member-data';
import { localDay, mondayOf, shiftDay } from './plan';

export const angles = ['front', 'back'] as const;
export type PhotoAngle = typeof angles[number];
export const photoLabels: Record<PhotoAngle, string> = { front: 'Mặt trước', back: 'Mặt sau' };
// Weekly progress is always grouped in Vietnam time, with weeks starting on Monday.
export const progressZone = 'Asia/Ho_Chi_Minh';

export const genders = ['female', 'male', 'other'] as const;
export const genderLabels: Record<typeof genders[number], string> = { female: 'Nữ', male: 'Nam', other: 'Khác' };
export const trainingPlaces = ['home', 'gym', 'outdoor', 'mixed'] as const;
export const trainingPlaceLabels: Record<typeof trainingPlaces[number], string> = {
  home: 'Tại nhà', gym: 'Phòng tập', outdoor: 'Ngoài trời', mixed: 'Kết hợp',
};
export const workNatures = ['desk', 'standing', 'manual', 'shift', 'mixed'] as const;
export const workNatureLabels: Record<typeof workNatures[number], string> = {
  desk: 'Ngồi nhiều', standing: 'Đứng nhiều', manual: 'Lao động thể chất', shift: 'Làm theo ca', mixed: 'Kết hợp',
};

export interface BodyProfile {
  birthDate?: string;
  gender?: typeof genders[number];
  targetKg?: number;
  startingKg?: number;
  startingAt?: number;
  trainingPlace?: typeof trainingPlaces[number];
  equipmentNotes?: string;
  workNature?: typeof workNatures[number];
  // Explicit, revocable consent before an assigned coach may view body photos.
  sharePhotos?: boolean;
  photoConsentAt?: number;
}

export interface WeeklyReviewResult {
  at: number;
  focus: 'keep' | 'lighter' | 'rest';
  status: 'steady' | 'watch' | 'support';
  findings: string[];
  action: 'next-week' | 'pending-admin' | 'none' | 'rebuilt';
}

export interface WeeklyCheckIn {
  at: number;
  weightKg?: number;
  weighedAt?: number;
  energy?: number;
  sleepQuality?: number;
  programFit?: number;
  difficulty?: string;
  note?: string;
  review?: WeeklyReviewResult;
}

export interface BodyState {
  profile?: BodyProfile;
  weeks?: Record<string, WeeklyCheckIn>;
}

export type CheckInInput = Partial<Pick<WeeklyCheckIn, 'weightKg' | 'energy' | 'sleepQuality' | 'programFit' | 'difficulty' | 'note'>>;

export function bodyWeek(at = new Date()) {
  return mondayOf(localDay(progressZone, at));
}

export function ageOn(birthDate: string, day: string) {
  return Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(day.slice(5) < birthDate.slice(5));
}

export function weightHistory(member: MemberState) {
  const profile = member.body?.profile;
  const entries = Object.entries(member.body?.weeks ?? {}).flatMap(([week, data]) =>
    data.weightKg !== undefined && data.weighedAt !== undefined ? [{ week, kg: data.weightKg, at: data.weighedAt }] : []);
  if (profile?.startingKg !== undefined && profile.startingAt !== undefined &&
      !entries.some(entry => entry.week === bodyWeek(new Date(profile.startingAt!)))) {
    entries.push({ week: bodyWeek(new Date(profile.startingAt)), kg: profile.startingKg, at: profile.startingAt });
  }
  return entries.sort((a, b) => a.at - b.at);
}

export function bmiOf(kg?: number, cm?: number) {
  return kg && cm ? Math.round(kg / (cm / 100) ** 2 * 10) / 10 : undefined;
}

export function bodySummary(member: MemberState, today = localDay(progressZone)) {
  const body = member.body?.profile;
  const life = member.life?.profile;
  const weights = weightHistory(member);
  const current = life?.weightKg ?? weights.at(-1)?.kg;
  const starting = body?.startingKg ?? weights[0]?.kg ?? current;
  const height = life?.heightCm;
  const age = body?.birthDate ? ageOn(body.birthDate, today) : life?.age;
  // BMI is only a reference for adults; it is never shown for minors or unknown ages.
  const bmi = age !== undefined && age >= 18 ? bmiOf(current, height) : undefined;
  const change = current !== undefined && starting !== undefined ? Math.round((current - starting) * 10) / 10 : undefined;
  return { current, starting, target: body?.targetKg, change, weights, bmi, height, age };
}

export function weightsInRange(member: MemberState, week: string, range: 4 | 12 | 'all') {
  const latestByWeek = new Map(weightHistory(member).filter(item => range === 'all' || item.week >= shiftDay(week, (1 - range) * 7))
    .map(item => [item.week, item]));
  return [...latestByWeek.values()];
}

// Records a measured weight in the week's check-in and in the current profile value
// inside one state update, so every page and BANA read the same number.
export function recordWeight(member: MemberState, kg: number, at: number): MemberState {
  const week = bodyWeek(new Date(at));
  const body = member.body ?? {};
  const profile = body.profile ?? {};
  const current = body.weeks?.[week];
  const starting = profile.startingKg === undefined ? { startingKg: kg, startingAt: at } : {};
  return {
    ...member,
    body: { ...body, profile: { ...profile, ...starting }, weeks: { ...body.weeks, [week]: { ...current, at: current?.at ?? at, weightKg: kg, weighedAt: at } } },
    life: { ...member.life, profile: { ...member.life?.profile, weightKg: kg } },
  };
}

export function applyCheckIn(member: MemberState, input: CheckInInput, at: number): MemberState {
  const week = bodyWeek(new Date(at));
  const next = input.weightKg !== undefined ? recordWeight(member, input.weightKg, at) : member;
  const body = next.body ?? {};
  const current = body.weeks?.[week];
  const { weightKg: _weight, ...values } = input;
  void _weight;
  const cleaned = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== ''));
  return { ...next, body: { ...body, weeks: { ...body.weeks, [week]: { ...current, ...cleaned, at } } } };
}

export function weekNumber(member: MemberState, week: string) {
  const first = Object.keys(member.body?.weeks ?? {}).sort()[0] ?? week;
  return Math.floor((Date.parse(`${week}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (7 * 86_400_000)) + 1;
}

export function formatWeek(week: string) {
  const end = shiftDay(week, 6);
  return `${Number(week.slice(8))}/${Number(week.slice(5, 7))} – ${Number(end.slice(8))}/${Number(end.slice(5, 7))}`;
}
