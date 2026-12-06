import { z } from 'zod';
import { ordered, validDay } from '../plan';

export const dateSchema = z.string().refine(validDay);
const key = z.string().max(100).regex(/^[\w/-]+$/);
const id = z.string().max(80).regex(/^[\w-]+$/);
const minute = z.number().int().min(0).max(1439);
const category = z.enum(['movement', 'nutrition', 'recovery']);
const activity = z.object({
  id, title: z.string().min(1).max(100), icon: z.enum(['sunrise', 'laptop', 'lunch', 'movement', 'dinner', 'moon', 'meeting', 'event', 'work']),
  start: minute, duration: z.number().int().min(1).max(1439),
  completed: z.boolean(), skipped: z.boolean().optional(), locked: z.boolean().optional(), category: category.optional(),
  kind: z.enum(['personal', 'work', 'focus', 'meeting']).optional(), origin: z.literal('member').optional(),
  window: z.tuple([minute, z.number().int().min(1).max(1440)]).refine(([start, end]) => start < end).optional(),
});
const habit = z.object({ id, title: z.string().min(1).max(100), category, completed: z.boolean() });
const plan = z.object({ activities: z.array(activity).max(288), habits: z.array(habit).max(288) }).refine(value => {
  const ids = [...value.activities, ...value.habits].map(item => item.id);
  if (new Set(ids).size !== ids.length) return false;
  const slots = ordered(value.activities.filter(item => !item.skipped));
  return slots.every((item, index) => index === 0 || slots[index - 1].start + slots[index - 1].duration <= item.start);
});
const change = z.object({ before: activity.optional(), after: activity });
const proposal = z.object({
  id, day: dateSchema, basis: z.string().max(160_000), changes: z.array(change).min(1).max(288), minor: z.boolean(),
});
const entry = z.object({ id, role: z.enum(['member', 'bana']), text: z.string().max(30_000), proposal: proposal.optional() });
const field = z.string().max(220);
const timeText = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/);
const profile = z.object({
  goal: field, routine: field, workStart: timeText, workEnd: timeText, fixed: field,
  movement: field, meals: field, sleepStart: timeText, sleepEnd: timeText, limits: field,
});

export const memberSchema = z.object({
  name: z.string().trim().min(1).max(40), sample: z.literal(false),
  autoAdjust: z.boolean(), autonomy: z.enum(['manual', 'assisted', 'adaptive']).optional(), protectedTime: z.tuple([minute, minute]).optional(),
  profile: profile.optional(),
  days: z.record(dateSchema, plan),
  chats: z.record(key, z.array(entry)),
  activeChats: z.record(dateSchema, key),
  decisions: z.record(id, z.enum(['applied', 'dismissed', 'undone', 'stale'])),
  undo: z.record(dateSchema, proposal),
  history: z.array(z.object({ proposal, at: z.number().int().nonnegative(), undone: z.boolean().optional() })).optional(),
  checkIns: z.record(dateSchema, z.enum(['busy', 'balanced', 'tired'])).optional(),
  reflections: z.record(dateSchema, field).optional(),
});
