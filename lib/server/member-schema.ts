import { z } from 'zod';
import { contentIds, intensities, movementStyles, ordered, validDay } from '../plan';
import { genders, trainingPlaces, workNatures } from '../body';

export const dateSchema = z.string().refine(validDay);
const key = z.string().max(100).regex(/^[\w/-]+$/);
const id = z.string().max(80).regex(/^[\w-]+$/);
const minute = z.number().int().min(0).max(1439);
const category = z.enum(['movement', 'nutrition', 'wellbeing', 'recovery']);
export const activityDetailSchema = z.strictObject({
  exercise: z.string().trim().max(80).optional(), sets: z.number().int().min(1).max(20).optional(),
  reps: z.string().trim().max(20).optional(), intensity: z.enum(intensities).optional(),
  restSeconds: z.number().int().min(0).max(900).optional(), note: z.string().trim().max(300).optional(),
  menu: z.string().trim().max(300).optional(), calories: z.number().int().min(1).max(5000).optional(), nutrients: z.string().trim().max(220).optional(),
});
export const activity = z.object({
  id, title: z.string().min(1).max(100), icon: z.enum(['sunrise', 'laptop', 'lunch', 'movement', 'dinner', 'moon', 'meeting', 'event', 'work']),
  start: minute, duration: z.number().int().min(1).max(1439),
  completed: z.boolean(), skipped: z.boolean().optional(), locked: z.boolean().optional(), category: category.optional(),
  kind: z.enum(['personal', 'work', 'focus', 'meeting']).optional(), origin: z.literal('member').optional(),
  content: z.enum(contentIds).optional(), protection: z.enum(['fixed', 'sleep']).optional(),
  window: z.tuple([minute, z.number().int().min(1).max(1440)]).refine(([start, end]) => start < end).optional(),
  detail: activityDetailSchema.optional(),
  adminLock: z.strictObject({ id: z.string().max(80), until: z.number().int().positive().optional(), prior: z.literal(true).optional() }).optional(),
});
export const habit = z.object({ id, title: z.string().min(1).max(100), category, completed: z.boolean() });
export const plan = z.object({ activities: z.array(activity).max(288), habits: z.array(habit).max(288), observed: z.array(category).max(4).optional() }).refine(value => {
  const ids = [...value.activities, ...value.habits].map(item => item.id);
  if (new Set(ids).size !== ids.length) return false;
  const slots = ordered(value.activities.filter(item => !item.skipped));
  return slots.every((item, index) => index === 0 || slots[index - 1].start + slots[index - 1].duration <= item.start);
});
const change = z.object({ before: activity.optional(), after: activity });
const proposal = z.object({
  id, day: dateSchema, basis: z.string().max(160_000), changes: z.array(change).min(1).max(288), minor: z.boolean(),
  workFrames: z.object({ before: z.array(activity).max(288), after: z.array(activity).max(288) }).optional(),
});
const entry = z.object({ id, role: z.enum(['member', 'bana']), text: z.string().max(30_000), proposal: proposal.optional(), replyTo: id.optional() });
const field = z.string().max(220);
const timeText = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/);
export const profileSchema = z.object({
  goal: field, routine: field, workStart: timeText, workEnd: timeText, fixed: field,
  movement: field, meals: field, sleepStart: timeText, sleepEnd: timeText, limits: field,
  hydrationMl: z.number().int().min(1).max(10000).optional(),
  rhythm: z.enum(['fixed', 'variable']).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).max(7).refine(days => new Set(days).size === days.length).optional(),
  breakfast: timeText.optional(), lunch: timeText.optional(), dinner: timeText.optional(),
  movementStyle: z.enum(movementStyles).optional(),
  movementDays: z.number().int().min(0).max(5).optional(),
  equipment: z.enum(['none', 'chair']).optional(), goalFocus: z.enum(['balance', 'move', 'recover']).optional(),
  shareAiContext: z.boolean().optional(),
});

export const reviewSchema = z.object({ worked: field, challenge: field, upcoming: field, focus: z.enum(['keep', 'lighter', 'rest']) });
export const chatThreadSchema = z.string().max(100).regex(/^\d{4}-\d{2}-\d{2}(?:\/[\w-]+)?$/);

export const memberSchema = z.object({
  name: z.string().trim().min(1).max(40), sample: z.literal(false),
  autoAdjust: z.boolean(), autonomy: z.enum(['manual', 'assisted', 'adaptive']).optional(), protectedTime: z.tuple([minute, minute]).optional(),
  profile: profileSchema.optional(),
  days: z.record(dateSchema, plan),
  chats: z.record(key, z.array(entry)),
  activeChats: z.record(dateSchema, key),
  decisions: z.record(id, z.enum(['applied', 'dismissed', 'undone', 'stale', 'pending', 'rejected'])),
  undo: z.record(dateSchema, proposal),
  history: z.array(z.object({ proposal, at: z.number().int().nonnegative(), undone: z.boolean().optional() })).optional(),
  checkIns: z.record(dateSchema, z.enum(['busy', 'balanced', 'tired'])).optional(),
  reflections: z.record(dateSchema, field).optional(),
  coachDraft: field.optional(),
});

const kilograms = z.number().min(25).max(350).multipleOf(0.1);
export const bodyProfileSchema = z.strictObject({
  birthDate: z.string().refine(validDay).refine(day => day >= '1900-01-01' && day <= new Date().toISOString().slice(0, 10)).optional(),
  gender: z.enum(genders).optional(), targetKg: kilograms.optional(), startingKg: kilograms.optional(),
  trainingPlace: z.enum(trainingPlaces).optional(), equipmentNotes: field.optional(), workNature: z.enum(workNatures).optional(),
  sharePhotos: z.boolean().optional(),
});
