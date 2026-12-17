import { z } from 'zod';
import { foodRestrictions, isTimeZone, mealKinds, memoryKinds, taskKinds } from '../life-data';
import { noticeGroups } from '../life-notices';
import { dateSchema } from './member-schema';

const text = z.string().trim().max(220);
const time = z.number().int().min(0).max(1439);
const rating = z.number().int().min(1).max(5);
const duration = z.number().int().min(1).max(720);
const food = z.array(z.enum(foodRestrictions)).max(foodRestrictions.length).transform(items => [...new Set(items)]);

export const lifeProfileSchema = z.strictObject({
  age: z.number().int().min(13).max(120).optional(), heightCm: z.number().min(100).max(250).optional(),
  weightKg: z.number().min(25).max(350).optional(), energyEquationSex: z.enum(['female', 'male']).optional(),
  activity: z.enum(['low', 'moderate', 'high']).optional(), experience: z.enum(['starting', 'regular', 'experienced']).optional(),
  goal: z.enum(['maintain', 'strength', 'fitness', 'energy']).optional(), movementLimits: text.optional(),
  energyEstimate: z.boolean().optional(), equipment: z.enum(['none', 'home-weights', 'gym']).optional(),
  exerciseMinutes: z.number().int().min(3).max(90).optional(), movementPreference: z.enum(['morning', 'afternoon', 'evening', 'any']).optional(),
  occupation: text.optional(), commuteMinutes: z.number().int().min(0).max(360).optional(), responsibilities: text.optional(),
  busy: z.enum(['low', 'moderate', 'high']).optional(), timeZone: z.string().trim().max(60).refine(isTimeZone).optional(),
  mealsPerDay: z.number().int().min(1).max(8).optional(), allergies: food.optional(), excludes: food.optional(),
  otherFoodLimits: text.optional(), favoriteFoods: text.optional(), diet: z.enum(['any', 'vegetarian', 'vegan']).optional(),
  cooking: z.enum(['prepare', 'buy', 'either']).optional(), mealBudgetVnd: z.number().int().min(0).max(20_000_000).optional(),
  preparationMinutes: z.number().int().min(0).max(180).optional(),
  relaxation: z.enum(['walk', 'music', 'journal', 'breath', 'social', 'screen-break']).optional(), downtime: text.optional(),
});

export const checkInSchema = z.strictObject({
  mood: rating.optional(), energy: rating.optional(), stress: rating.optional(),
  fatigue: rating.optional(), programFit: rating.optional(),
  sleepMinutes: z.number().int().min(0).max(1440).optional(), sleepQuality: rating.optional(),
}).refine(value => Object.keys(value).length > 0);

export const lifeTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/), kind: z.enum(taskKinds), day: dateSchema,
  start: time.optional(), duration: duration.optional(), minimum: duration.optional(), estimated: z.boolean().optional(),
  deadline: time.optional(), priority: z.enum(['low', 'normal', 'high']), energy: z.enum(['low', 'medium', 'high']),
  travel: z.number().int().min(0).max(360), split: z.boolean(), defer: z.boolean(),
  dependencies: z.array(z.uuid()).max(8).transform(items => [...new Set(items)]),
  repeat: z.strictObject({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7).transform(items => [...new Set(items)]),
    until: dateSchema.optional() }).optional(),
}).refine(task => (!task.repeat?.until || task.repeat.until >= task.day) && (!task.minimum || Boolean(task.duration && task.minimum <= task.duration)) &&
  (task.start === undefined || task.start >= task.travel && task.start + (task.duration ?? 0) <= (task.deadline ?? 1440)));

export const bodyCheckInSchema = z.strictObject({
  weightKg: z.number().min(25).max(350).multipleOf(0.1).optional(),
  energy: rating.optional(), sleepQuality: rating.optional(), programFit: rating.optional(),
  difficulty: text.optional(), note: text.optional(),
}).refine(value => Object.values(value).some(entry => entry !== undefined && entry !== ''));

export const lifeActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('body.checkin'), values: bodyCheckInSchema }),
  z.strictObject({ type: z.literal('profile'), profile: lifeProfileSchema }),
  z.strictObject({ type: z.literal('consent'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('communication'), style: z.enum(['concise', 'supportive']) }),
  z.strictObject({ type: z.literal('check-in'), day: dateSchema, values: checkInSchema.optional(), note: text.optional() })
    .refine(action => action.values !== undefined || action.note !== undefined),
  z.strictObject({ type: z.literal('memory.save'), id: z.uuid().optional(), kind: z.enum(memoryKinds),
    value: text.min(1), scope: z.enum(['planning', 'conversation']), until: dateSchema.optional(), active: z.boolean() }),
  z.strictObject({ type: z.literal('memory.delete'), id: z.uuid() }),
  z.strictObject({ type: z.literal('memory.clear') }),
  z.strictObject({ type: z.literal('learning'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('task.save'), id: z.uuid().optional(), task: lifeTaskSchema }),
  z.strictObject({ type: z.literal('task.delete'), id: z.uuid() }),
  z.strictObject({ type: z.literal('task.import'), draftId: z.uuid() }),
  z.strictObject({ type: z.literal('tasks.preview'), day: dateSchema, draftId: z.uuid().optional() }),
  z.strictObject({ type: z.literal('tasks.apply'), day: dateSchema, expectedRevision: z.number().int().nonnegative(),
    expectedPlan: z.string().regex(/^[a-f0-9]{64}$/), draftId: z.uuid().optional() }),
  z.strictObject({ type: z.literal('meal.save'), day: dateSchema, kind: z.enum(mealKinds), text: text.min(1) }),
  z.strictObject({ type: z.literal('meal.delete'), day: dateSchema, id: z.uuid() }),
  z.strictObject({ type: z.literal('movement.preview'), day: dateSchema, id: z.string().max(80) }),
  z.strictObject({ type: z.literal('movement.defer'), day: dateSchema, id: z.string().max(80), expectedRevision: z.number().int().nonnegative(),
    expectedPlan: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ type: z.literal('movement.undo'), id: z.uuid() }),
  z.strictObject({ type: z.literal('activity.feedback'), day: dateSchema, id: z.string().max(80),
    status: z.enum(['partial', 'hard', 'easy', 'no-time', 'dislike', 'tired', 'swap']) }),
  z.strictObject({ type: z.literal('notices.preferences'), enabled: z.boolean(), groups: z.array(z.enum(noticeGroups)).max(noticeGroups.length),
    quietStart: time, quietEnd: time }),
  z.strictObject({ type: z.literal('notices.read') }),
  z.strictObject({ type: z.literal('notices.scan') }),
]);

export type LifeAction = z.infer<typeof lifeActionSchema>;
