import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { applyProposal, proposal } from '../lib/bana';
import { weeklyReview } from '../lib/bana-review';
import { applyCheckIn, bodySummary, bodyWeek, recordWeight, weightHistory } from '../lib/body';
import { checkPlan, coachMode, snapshotDays, stampLocks, restoreSnapshot } from '../lib/coach';
import { allowsAutomaticChange, decideSchedule } from '../lib/member-actions';
import { initialMember, planFor, type MemberState } from '../lib/member-data';
import { blankProfile, buildProgram, stageProgramForDay } from '../lib/onboarding';
import { isSleep, shiftDay, type DayPlan } from '../lib/plan';
import { addLock, adminSavePlans, decideProposal, draftProgram, removeLock, restoreProgramVersion, setMode } from '../lib/program-governance';
import { base32, totp } from '../lib/server/admin-auth';
import { sanitizeJpeg } from '../lib/server/body-photos';
import { manualEditsAllowed } from '../lib/server/member-program';
import { summarize } from '../lib/server/member-summary';
import { runLifeAction } from '../lib/server/life-service';
import { saveWorkBlock } from '../lib/work-block';
import { programDay, programPeriods } from '../lib/program';

const today = '2026-12-09';
const at = Date.parse(`${today}T03:00:00Z`);
const week = bodyWeek(new Date(at));
const profile = { ...blankProfile, breakfast: '07:30', lunch: '12:00', dinner: '19:00', sleepStart: '22:30', sleepEnd: '06:30',
  workStart: '09:00', workEnd: '17:00', rhythm: 'fixed' as const, goal: 'Khỏe hơn', movementDays: 3, movementStyle: 'walk' as const };

function member(): MemberState {
  const state: MemberState = { ...initialMember, name: 'An', sample: false, profile, life: { profile: { heightCm: 170, age: 30 } } };
  const built = buildProgram(state, profile, today);
  return { ...state, weeks: { [today]: { start: today, createdAt: at, days: built.days, overview: built.overview } } };
}

const clock = { today, minute: 600, at };

test('09 · a pending change cannot be approved after rejection, expiry, start or a lock cycle', () => {
  const plan: DayPlan = { activities: [], habits: [] };
  const start = setMode({ ...initialMember, days: { [today]: plan }, sample: false }, 'MANUAL', at);
  const draft = proposal(today, plan, [{ after: { id: 'call', title: 'Họp', start: 800, duration: 30, completed: false, origin: 'member', kind: 'meeting', icon: 'meeting' } }]);
  const queued = decideSchedule(start, draft, true, today, at);
  assert.equal(queued.decision, 'pending');
  assert.deepEqual(planFor(queued.state, today), plan);
  const id = queued.state.coach!.proposals[0].id;
  const refused = decideProposal(queued.state, id, false, 'Coach', today, at);
  assert('state' in refused);
  assert.equal(refused.state.decisions[draft.id], 'rejected');
  assert('issue' in decideProposal(refused.state, id, true, 'Coach', today, at));
  assert('issue' in decideProposal(queued.state, id, true, 'Coach', today, at + 201 * 60_000));
  const expiring = decideSchedule(start, { ...draft, expiresAt: at + 1000 }, true, today, at).state;
  assert('issue' in decideProposal(expiring, expiring.coach!.proposals[0].id, true, 'Coach', today, at + 1000));
  const held = addLock(queued.state, { scope: 'day', day: today, reason: 'Khóa ngày' }, 'Coach', at);
  assert('state' in held);
  const released = removeLock(held.state, held.lock.id, at)!;
  assert.equal(released.decisions[draft.id], 'stale');
  assert('issue' in decideProposal(released, id, true, 'Coach', today, at));
  assert.deepEqual(planFor(released, today), plan);
});

test('weight updates keep one consistent value and preserve earlier weeks', () => {
  let state = recordWeight(member(), 70, at - 14 * 86_400_000);
  state = recordWeight(state, 69.5, at - 7 * 86_400_000);
  state = applyCheckIn(state, { weightKg: 69, energy: 4 }, at);
  state = applyCheckIn(state, { weightKg: 68.8, note: 'Ổn' }, at + 3_600_000);
  const history = weightHistory(state);
  assert.deepEqual(history.map(item => item.kg), [70, 69.5, 68.8]);
  assert.equal(state.life?.profile?.weightKg, 68.8);
  assert.equal(state.body?.profile?.startingKg, 70);
  assert.equal(state.body?.weeks?.[week]?.energy, 4, 'a later partial update keeps the earlier check-in values');
  assert.equal(Object.keys(state.body?.weeks ?? {}).length, 3, 'the same week is updated, not duplicated');
  const summary = bodySummary(state, today);
  assert.equal(summary.change, -1.2);
  assert.equal(summary.bmi, 23.8);
  const minor = { ...state, body: { ...state.body, profile: { ...state.body?.profile, birthDate: '2012-01-01' } } };
  assert.equal(bodySummary(minor, today).bmi, undefined, 'BMI is only a reference for adults');
});

test('profile weight from the account page is written to history through the same path', () => {
  const result = runLifeAction(member(), { type: 'profile', profile: { heightCm: 170, weightKg: 72.4 } }, clock, 'id');
  assert('state' in result);
  assert.equal(result.state.body?.weeks?.[week]?.weightKg, 72.4);
  assert.equal(result.state.life?.profile?.weightKg, 72.4);
});

test('weekly review reacts to sustained signals and never to a single weigh-in', () => {
  const previous = shiftDay(week, -7);
  let state = member();
  state = { ...state, body: { weeks: { [week]: { at, energy: 2 } } } };
  assert.equal(weeklyReview(state, week, today, at).focus, 'keep', 'one low week is watched, not acted on');
  state = { ...state, body: { weeks: { [previous]: { at: at - 7 * 86_400_000, sleepQuality: 2 }, [week]: { at, energy: 2 } } } };
  assert.equal(weeklyReview(state, week, today, at).focus, 'rest');
  state = { ...member(), body: { weeks: { [week]: { at, difficulty: 'Đau gối khi đi bộ' } } } };
  const pain = weeklyReview(state, week, today, at);
  assert.equal(pain.focus, 'rest');
  assert.equal(pain.status, 'support');
  let weights = recordWeight(member(), 80, at - 14 * 86_400_000);
  weights = recordWeight(weights, 77, at);
  assert.equal(weeklyReview(weights, week, today, at).focus, 'keep', 'a weight change alone does not change the plan');
  weights = recordWeight(recordWeight(recordWeight(member(), 80, at - 14 * 86_400_000), 78, at - 7 * 86_400_000), 76, at);
  const rapid = weeklyReview(weights, week, today, at);
  assert.equal(rapid.focus, 'keep');
  assert.equal(rapid.status, 'support');
  assert.equal(weights.body?.profile?.targetKg, undefined, 'BANA never sets or changes a weight target');
});

test('a weekly check-in records the review and the next week uses its focus', () => {
  const previous = shiftDay(week, -7);
  const start = { ...member(), body: { weeks: { [previous]: { at: at - 7 * 86_400_000, energy: 2 } } } };
  const result = runLifeAction(start, { type: 'body.checkin', values: { energy: 1, sleepQuality: 2, weightKg: 70 } }, clock, 'id');
  assert('state' in result);
  assert.equal(result.state.body?.weeks?.[week]?.review?.focus, 'rest');
  assert.equal(result.state.life?.profile?.weightKg, 70);
  assert(result.logs?.some(entry => entry.event === 'weekly.review'));
  const next = buildProgram(result.state, profile, shiftDay(week, 7), undefined, today);
  const movement = Object.values(next.days).flatMap(plan => plan.activities).filter(item => item.category === 'movement');
  assert.equal(movement.length, 0, 'a rest focus pauses new sessions next week');
  const manual = runLifeAction(setMode(start, 'MANUAL', at), { type: 'body.checkin', values: { energy: 1, sleepQuality: 1 } }, clock, 'id');
  assert('state' in manual);
  assert.equal(manual.state.body?.weeks?.[week]?.review?.action, 'pending-admin');
  assert.equal(manual.state.coach?.proposals[0]?.status, 'pending');
});

test('admin locks are enforced for BANA, released on expiry and keep a member lock', () => {
  const start = member();
  const movement = planFor(start, today).activities.find(item => item.category === 'movement') ??
    planFor(start, shiftDay(today, 1)).activities.find(item => item.category === 'movement')!;
  const day = planFor(start, today).activities.includes(movement) ? today : shiftDay(today, 1);
  const locked = addLock(start, { scope: 'activity', day, activityId: movement.id, reason: 'Giữ giờ tập', until: at + 3_600_000 }, 'coach@bfit.test', at);
  assert('state' in locked);
  const stamped = planFor(locked.state, day).activities.find(item => item.id === movement.id)!;
  assert(stamped.locked && stamped.adminLock);
  const plan = planFor(locked.state, day);
  const draft = proposal(day, plan, [{ before: stamped, after: { ...stamped, start: stamped.start + 30 } }]);
  assert.equal(applyProposal(plan, draft), undefined, 'BANA cannot move a coach-locked activity');
  const decided = decideSchedule(locked.state, draft, true, today, at);
  assert.equal(decided.decision, 'stale');
  assert(decided.blocked);
  const expired = stampLocks(locked.state, at + 7_200_000);
  assert.equal(planFor(expired, day).activities.find(item => item.id === movement.id)?.adminLock, undefined);
  assert.equal(expired.coach?.locks.length, 0);
  const memberLocked = { ...start, days: { ...start.days, [day]: { ...plan, activities: planFor(start, day).activities.map(item => item.id === movement.id ? { ...item, locked: true } : item) } } };
  const twice = addLock(memberLocked, { scope: 'day', day, reason: 'Ngày thi' }, 'coach', at);
  assert('state' in twice);
  const released = removeLock(twice.state, twice.lock.id, at)!;
  assert.equal(planFor(released, day).activities.find(item => item.id === movement.id)?.locked, true, 'the member lock is restored');
  const frozen = decideSchedule(twice.state, proposal(day, planFor(twice.state, day), [{ after: { id: 'care-900', title: 'Nghỉ', icon: 'moon', start: 900, duration: 10, completed: false, category: 'recovery' } }]), true, today, at);
  assert.equal(frozen.decision, 'stale', 'a whole-day lock blocks additions as well');
});

test('members cannot remove coach locks or coaching details', () => {
  const start = member();
  const item = planFor(start, today).activities.find(entry => !entry.protection)!;
  const coached: MemberState = { ...start, days: { ...start.days, [today]: { ...planFor(start, today), activities: planFor(start, today).activities.map(entry =>
    entry.id === item.id ? { ...entry, detail: { sets: 3, reps: '10', intensity: 'moderate' as const } } : entry) } } };
  const locked = addLock(coached, { scope: 'activity', day: today, activityId: item.id, reason: 'Khóa' }, 'coach', at);
  assert('state' in locked);
  const current = locked.state;
  const unlocked = { ...current, days: { ...current.days, [today]: { ...current.days[today], activities: current.days[today].activities.map(entry =>
    entry.id === item.id ? { ...entry, locked: false, adminLock: undefined } : entry) } } };
  assert.equal(manualEditsAllowed(current, unlocked, today), false);
  const edited = { ...current, days: { ...current.days, [today]: { ...current.days[today], activities: current.days[today].activities.map(entry =>
    entry.id === item.id ? { ...entry, detail: { sets: 1 } } : entry) } } };
  assert.equal(manualEditsAllowed(current, edited, today), false);
  const completed = { ...current, days: { ...current.days, [today]: { ...current.days[today], activities: current.days[today].activities.map(entry =>
    entry.id === item.id ? { ...entry, completed: true } : entry) } } };
  assert.equal(manualEditsAllowed(current, completed, today), true, 'members can still record completion');
});

test('admin edits are validated for safety, versioned and restorable', () => {
  const start = member();
  const day = shiftDay(today, 1);
  const original = planFor(start, day);
  const withoutSleep: DayPlan = { ...original, activities: original.activities.filter(item => !isSleep(item)) };
  const rejected = adminSavePlans(start, { [day]: withoutSleep }, today, at);
  assert('issue' in rejected && rejected.details?.some(detail => detail.includes('khung ngủ')));
  const noMeals: DayPlan = { ...original, activities: original.activities.filter(item => item.content !== 'meal') };
  assert('issue' in adminSavePlans(start, { [day]: noMeals }, today, at));
  const overlap: DayPlan = { ...original, activities: [...original.activities, { id: 'admin-x', title: 'Họp', icon: 'meeting', start: 12 * 60, duration: 30, completed: false }] };
  assert('issue' in adminSavePlans(start, { [day]: overlap }, today, at));
  assert('issue' in adminSavePlans(start, { [shiftDay(today, -1)]: original }, today, at), 'past days are not edited');
  const session = { id: 'admin-strength', title: 'Tập sức mạnh', icon: 'movement' as const, start: 17 * 60 + 30, duration: 40, completed: false,
    category: 'movement' as const, detail: { exercise: 'Squat', sets: 3, reps: '8-10', intensity: 'moderate' as const, restSeconds: 90, note: 'Giữ lưng thẳng' } };
  const free = original.activities.filter(item => item.category !== 'movement');
  const saved = adminSavePlans(start, { [day]: { ...original, activities: [...free, session] } }, today, at);
  assert('state' in saved, 'issue' in saved ? `${saved.issue} ${saved.details}` : '');
  assert.equal(coachMode(saved.state), 'HYBRID', 'supervised members default to HYBRID');
  assert.equal(planFor(saved.state, day).activities.find(item => item.id === 'admin-strength')?.detail?.sets, 3);
  const period = programPeriods(saved.state, today).find(item => item.days[day])!;
  const group = programDay(saved.state, period, day, today).groups.find(item => item.id === 'movement')!;
  assert(group.tasks.some(item => item.id === 'admin-strength'), 'coach-created activities appear in the weekly program');
  assert(!group.tasks.some(item => item.id === 'movement-session'), 'replaced activities are removed from the weekly program');
  const restored = restoreSnapshot(saved.state, saved.before, at);
  assert.deepEqual(planFor(restored, day), planFor(start, day));
  assert.deepEqual(snapshotDays(restored, [day]), saved.before);
  const limited = { ...start, life: { profile: { movementLimits: 'Đau lưng' } } };
  const hard = adminSavePlans(limited, { [day]: { ...original, activities: [...free, { ...session, detail: { intensity: 'hard' as const } }] } }, today, at);
  assert('issue' in hard, 'a lock or edit never bypasses the member’s limits');
  assert.equal(checkPlan(start, day, original, original, today).errors.length, 0);
});

test('BANA drafts wait for review, failures keep the last valid programme and MANUAL stops automatic changes', () => {
  const start = setMode(member(), 'MANUAL', at);
  const failing = draftProgram(start, shiftDay(week, 7), today, at, 'admin', () => { throw new Error('solver failure'); });
  assert('issue' in failing && failing.error);
  assert.deepEqual(planFor(start, today), planFor(member(), today), 'the existing programme is untouched');
  const drafted = draftProgram(start, shiftDay(week, 7), today, at, 'admin');
  assert('state' in drafted);
  assert.equal(drafted.state.weeks?.[shiftDay(week, 7)], undefined, 'nothing is applied before approval');
  const approved = decideProposal(drafted.state, drafted.proposal.id, true, 'coach', today, at);
  assert('state' in approved);
  const monday = shiftDay(week, 7);
  assert(planFor(approved.state, monday).activities.length > 0);
  assert.equal(approved.state.coach?.proposals[0].status, 'approved');
  const unplanned = { ...start, weeks: {} };
  assert.equal(stageProgramForDay(unplanned, shiftDay(today, 1), today, at), unplanned, 'MANUAL members do not receive automatic weeks');
  const plan = planFor(start, today);
  const flexible = plan.activities.find(item => item.window && !item.locked);
  if (flexible) assert.equal(allowsAutomaticChange({ ...start, autonomy: 'adaptive' }, proposal(today, plan, [{ before: flexible, after: flexible }], true)), false);
});

test('member summaries surface who needs support', () => {
  const state = { ...member(), body: { weeks: { [week]: { at, energy: 1, review: { at, focus: 'rest' as const, status: 'support' as const, findings: [], action: 'none' as const } } } } };
  const summary = summarize(state, at);
  assert(summary.attention.length >= 2);
  assert.equal(summary.checkInWeek, week);
});

test('photo decoder removes metadata and trailing bytes, and rejects corrupt JPEGs', async () => {
  const jpeg = await sharp({ create: { width: 100, height: 120, channels: 3, background: '#848c95' } })
    .withExif({ IFD0: { Artist: 'private camera serial' } }).jpeg({ progressive: true }).toBuffer();
  const clean = await sanitizeJpeg(Buffer.concat([jpeg, Buffer.from('private trailing bytes')]));
  assert(clean);
  assert.equal(clean.width, 100);
  assert.equal(clean.height, 120);
  assert(!clean.bytes.includes(Buffer.from('camera serial')));
  assert(!clean.bytes.includes(Buffer.from('private trailing bytes')));
  assert.equal((await sharp(clean.bytes).metadata()).exif, undefined);
  assert.equal(await sanitizeJpeg(jpeg.subarray(0, jpeg.length - 12)), undefined);
  assert.equal(await sanitizeJpeg(Buffer.from('not an image'.padEnd(300))), undefined);
});

test('an old BANA proposal cannot replace work added after drafting', () => {
  const start = member();
  const next = shiftDay(week, 7);
  const drafted = draftProgram(start, next, today, at, 'admin');
  assert('state' in drafted);
  const changed = saveWorkBlock(drafted.state, next, today, 600, { title: 'Lịch mới', start: 660, end: 700 }, at);
  assert(!('error' in changed));
  const outcome = decideProposal(changed.state, drafted.proposal.id, true, 'coach', today, at);
  assert('issue' in outcome && /đã thay đổi/.test(outcome.issue));
});

test('program editor and restore reject a sleep block conflicting with the following morning', () => {
  const start = member();
  const later = shiftDay(today, 1);
  const overnight = planFor(start, today);
  const morning = planFor(start, later);
  const hard = { ...overnight, activities: overnight.activities.map(item => isSleep(item) ? { ...item, duration: 10 * 60 } : item) };
  assert('issue' in adminSavePlans(start, { [today]: hard }, today, at));
  const restored = restoreProgramVersion(start, { [today]: { baseline: null, override: hard } }, today, at);
  assert('issue' in restored && restored.details?.some(detail => detail.includes('ngày tiếp theo')));
  assert(morning.activities.length > 0);
});

test('locked weeks block a new work block and empty movement locks block weekly changes', () => {
  const start = member();
  const frozen = addLock(start, { scope: 'week', day: today, reason: 'Đã duyệt' }, 'coach', at);
  assert('state' in frozen);
  assert('error' in saveWorkBlock(frozen.state, today, today, 600, { title: 'Công việc', start: 660, end: 700 }, at));
  const next = shiftDay(week, 7);
  const group = addLock(start, { scope: 'group', category: 'movement', day: next, reason: 'Giữ nhóm' }, 'coach', at);
  assert('state' in group);
  const drafted = draftProgram(group.state, next, today, at, 'admin');
  assert('state' in drafted);
  assert(!Object.values(drafted.proposal.days).some(day => day.activities.some(item => item.category === 'movement')));
});

test('admin recovery guidance applies to new schedules', () => {
  const start = member();
  const next = shiftDay(week, 7);
  const state = { ...start, coach: { mode: 'HYBRID' as const, locks: [], proposals: [], guidance: 'rest' as const } };
  const { days } = buildProgram(state, profile, next, undefined, today);
  assert(!Object.values(days).some(day => day.activities.some(item => item.category === 'movement')));
  assert(Object.values(days).every(day => day.activities.some(isSleep)));
});

test('TOTP matches the RFC 6238 reference value', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(totp(secret, 1), '287082');
  assert.equal(totp(secret, Math.floor(1111111109 / 30)), '081804');
});
