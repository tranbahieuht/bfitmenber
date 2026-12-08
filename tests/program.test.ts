import assert from 'node:assert/strict';
import test from 'node:test';
import { applyProposal, proposal } from '../lib/bana';
import { executeProgramIntent, localIntent, type ProgramContext } from '../lib/bana-program';
import { decideSchedule, reverseSchedule } from '../lib/member-actions';
import { initialMember, planFor, type MemberProfile, type MemberState } from '../lib/member-data';
import { blankProfile, buildProgram, nextDayRestCarry, nextProgramStart, profileIssue } from '../lib/onboarding';
import { overlaps, progress, shiftDay } from '../lib/plan';
import { periodProgress, programDay, programPeriods } from '../lib/program';
import { replyToMember } from '../lib/server/bana-service';
import { manualEditsAllowed } from '../lib/server/member-program';
import { saveWorkBlock } from '../lib/work-block';

const today = '2026-12-07';
const office: MemberProfile = {
  ...blankProfile, rhythm: 'fixed', workStart: '09:00', workEnd: '17:00', fixed: '16:00–16:30 Đón con',
  lunch: '12:00', dinner: '19:00', sleepStart: '22:15', sleepEnd: '06:45',
  goalFocus: 'move', movementStyle: 'walk', movementDays: 3,
};
const variable: MemberProfile = {
  ...blankProfile, rhythm: 'variable', workDays: [1, 3, 6], workStart: '11:00', workEnd: '15:00',
  lunch: '13:00', sleepStart: '00:30', sleepEnd: '08:30', movementStyle: 'mobility', movementDays: 2, goalFocus: 'recover',
};

function account(profile: MemberProfile): MemberState {
  const member = { ...initialMember, sample: false as const, profile };
  const { days } = buildProgram(member, profile, today);
  return { ...member, weeks: { [today]: { start: today, createdAt: 0, days } } };
}

function context(member: MemberState, message: string): ProgramContext {
  return { member, today, day: today, minute: 8 * 60, message };
}

test('a work block keeps its entered hours, moves meals around it inside an office day, and can be undone', () => {
  const member = account(office);
  const before = planFor(member, today, today);
  const result = saveWorkBlock(member, today, today, 480, { title: 'Họp nhóm', start: 710, end: 730 }, 1);
  assert('moved' in result);
  assert.deepEqual(result.moved, ['meal-lunch']);
  const after = planFor(result.state, today, today);
  const job = after.activities.find(item => item.origin === 'member')!;
  assert.equal(job.title, 'Họp nhóm');
  assert.equal(job.start, 710);
  assert.equal(job.duration, 20);
  assert.equal(job.window, undefined);
  assert.equal(after.activities.find(item => item.id === 'meal-lunch')?.start, 730);
  assert.deepEqual(after.activities.filter(item => item.protection === 'sleep'), before.activities.filter(item => item.protection === 'sleep'));
  assert(after.activities.every((item, index) => !index || !overlaps(item, after.activities[index - 1])));
  const edit = saveWorkBlock(result.state, today, today, 480, { title: 'Họp dự án', start: 840, end: 860, edit: job }, 2);
  assert('moved' in edit);
  assert.equal(planFor(edit.state, today, today).activities.find(item => item.id === job.id)?.start, 840);
  const undoEdit = reverseSchedule(edit.state, today, today);
  assert.equal(undoEdit.error, undefined);
  const undoAdd = reverseSchedule(undoEdit.state, today, today);
  assert.equal(undoAdd.error, undefined);
  assert.deepEqual(planFor(undoAdd.state, today, today), before);
});

test('work scheduling moves exercise where possible and preserves meals, sleep and existing jobs on failure', () => {
  const member = account(office);
  const movement = saveWorkBlock(member, today, today, 480, { title: 'Gọi khách hàng', start: 1020, end: 1050 }, 1);
  assert('moved' in movement);
  assert.deepEqual(movement.moved, ['movement-session']);
  for (const [start, end] of [[45, 90], [1350, 1390], [690, 780], [1020, 1030], [955, 970]] as const) {
    const rejected = saveWorkBlock(movement.state, today, today, 30, { title: 'Việc trùng', start, end }, 2);
    assert('error' in rejected);
    assert.equal(rejected.state, movement.state);
  }
});

test('a first programme fits around work entered before onboarding', () => {
  const member: MemberState = { ...initialMember, sample: false };
  const result = saveWorkBlock(member, today, today, 450, { title: 'Họp nhóm', start: 720, end: 730 }, 1);
  assert('moved' in result);
  const work = result.state.days[today].activities[0];
  const { days } = buildProgram(result.state, office, today);
  assert(days[today].activities.includes(work));
  assert.equal(days[today].activities.find(item => item.id === 'meal-lunch')?.start, 730);
  assert(days[today].activities.some(item => item.protection === 'sleep'));
  assert(days[today].activities.some(item => item.category === 'movement'));
});

test('seven-day programs vary by rhythm and use the provided meals, work and sleep', () => {
  const a = account(office);
  const b = account(variable);
  assert.equal(Object.keys(a.weeks![today].days).length, 7);
  assert.equal(nextProgramStart(a, today), shiftDay(today, 7));
  assert.equal(nextProgramStart(a, shiftDay(today, 10)), shiftDay(today, 10));
  const first = planFor(a, today, today);
  const second = planFor(b, today, today);
  assert.equal(first.activities.find(item => item.id === 'meal-lunch')?.start, 720);
  assert.equal(second.activities.find(item => item.id === 'meal-lunch')?.start, 780);
  assert.equal(first.activities.find(item => item.kind === 'work')?.protection, 'fixed');
  assert.equal(second.activities.find(item => item.kind === 'work')?.window?.[0], 660);
  assert.equal(first.activities.find(item => item.category === 'movement')?.content, 'walk');
  assert.equal(second.activities.find(item => item.category === 'movement')?.content, 'mobility');
  assert.equal(nextDayRestCarry(a, shiftDay(today, 1))[0].duration, 405);
  assert.equal(nextDayRestCarry(a, today)[0].duration, 405);
  for (const member of [a, b]) {
    for (const [day, plan] of Object.entries(member.weeks![today].days)) {
      assert(plan.activities.every((item, index) => !index || !overlaps(item, plan.activities[index - 1])));
      assert(plan.activities.every(item => nextDayRestCarry(member, day).every(tail => !overlaps(item, tail))));
    }
  }
  assert.match(profileIssue({ ...office, fixed: '22:30–23:30 Lịch trùng' })!, /trùng giờ ngủ/);
  assert.equal(buildProgram(a, { ...office, limits: 'Cần xác nhận với chuyên viên' }, shiftDay(today, 7)).days[shiftDay(today, 7)]
    .activities.some(item => item.category === 'movement'), false);
});

test('weekly review revises the next week without overwriting recorded days', () => {
  const a = account(office);
  const saved = { activities: [], habits: [] };
  const next = nextProgramStart(a, today);
  const result = buildProgram({ ...a, days: { [next]: saved } }, office, next,
    { worked: 'Đi bộ', challenge: 'Bận', upcoming: 'Công việc nhiều', focus: 'rest' });
  assert.equal(result.days[next], saved);
  assert.equal(Object.values(result.days).flatMap(day => day.activities).some(item => item.category === 'movement'), false);
  assert(Object.values(result.days).flatMap(day => day.activities).some(item => item.id === 'evening-break'));
});

test('a meeting can produce a shorter, linked movement plan, then apply and undo it intact', () => {
  const a = account(office);
  const input = context(a, 'Có cuộc họp lúc 17h trong 30 phút, chỉ còn 10 phút để vận động');
  const intent = localIntent(input);
  assert.equal(intent.tool, 'meeting');
  const draft = executeProgramIntent(input, intent).proposal!;
  assert(draft);
  assert(draft.changes.some(({ after }) => after.kind === 'meeting' && after.start === 1020));
  const shifted = draft.changes.find(({ after }) => after.category === 'movement')!;
  assert.equal(shifted.after.content, 'movement-short');
  assert.equal(shifted.after.duration, 10);
  assert.equal(shifted.before?.id, shifted.after.id);
  const completed = decideSchedule(a, draft, true, today, 10);
  assert.equal(completed.decision, 'applied');
  const plan = completed.state.days[today];
  assert(plan.activities.some(item => item.content === 'movement-short'));
  assert.equal(completed.state.history?.length, 1);
  const undone = reverseSchedule(completed.state, today, today);
  assert.equal(undone.state.decisions[draft.id], 'undone');
  assert.deepEqual(undone.state.days[today].activities, a.weeks![today].days[today].activities);
});

test('protect rest, work, meals and fatigue, reject stale and forged changes', () => {
  const a = account(office);
  for (const message of ['Tôi có cuộc họp lúc 22h30 trong 30 phút', 'Cuộc họp lúc 10h trong 30 phút', 'Cuộc họp lúc 02h30 trong 30 phút']) {
    const input = { ...context(a, message), minute: 60 };
    assert.equal(executeProgramIntent(input, localIntent(input)).proposal, undefined);
  }
  const tired = context({ ...a, checkIns: { [today]: 'tired' } }, 'Rút ngắn buổi tập còn 10 phút');
  assert.equal(executeProgramIntent(tired, localIntent(tired)).proposal, undefined);
  const plan = planFor(a, today, today);
  const sleep = plan.activities.find(item => item.protection === 'sleep')!;
  const forged = proposal(today, plan, [{ before: sleep, after: { ...sleep, locked: false, protection: undefined, duration: 10 } }]);
  assert.equal(applyProposal(plan, forged), undefined);
  const changed = { ...plan, activities: plan.activities.map(item => item.id === sleep.id ? { ...item, duration: 1 } : item) };
  assert.equal(manualEditsAllowed(a, { ...a, days: { [today]: changed } }, today), false);
  const lunch = plan.activities.find(item => item.content === 'meal')!;
  const removedMeal = { ...plan, activities: plan.activities.filter(item => item.id !== lunch.id) };
  assert.equal(manualEditsAllowed(a, { ...a, days: { [today]: removedMeal } }, today), false);
  const input = context(a, 'Cuộc họp lúc 18h trong 20 phút');
  const draft = executeProgramIntent(input, localIntent(input)).proposal!;
  assert(draft);
  assert.equal(decideSchedule(a, draft, true, today, 10, true).decision, 'stale');
});

test('progress has missing values and keeps the original denominator for skipped items', () => {
  const a = account(office);
  const plan = planFor(a, today, today);
  assert(progress(plan, plan).every(group => group.percent === null));
  const activities = plan.activities.map(item => item.id === 'meal-lunch' ? { ...item, completed: true } :
    item.id === 'meal-dinner' ? { ...item, skipped: true } : item);
  const nutrition = progress({ ...plan, activities }, plan).find(group => group.id === 'nutrition')!;
  assert.equal(nutrition.percent, 33);
  assert.equal(nutrition.total, 3); // Includes the weekly hydration habit.
  assert.equal(nutrition.adjusted, 1);
  assert(progress({ activities: [], habits: [] }).every(group => group.percent === null));
});

test('a midweek start uses calendar weekdays, leaves earlier days empty, and rolls over on Monday', () => {
  const tuesday = shiftDay(today, 1);
  const member = { ...initialMember, sample: false, profile: office };
  const first = buildProgram(member, office, tuesday);
  const enrolled = { ...member, weeks: { [tuesday]: { ...first, start: tuesday, createdAt: 0 } } };
  const [current, upcoming] = programPeriods(enrolled, tuesday);
  assert.equal(current.start, today);
  assert.equal(current.number, 1);
  assert.equal(programDay(enrolled, current, today, tuesday).available, false);
  assert.equal(programDay(enrolled, current, tuesday, tuesday).groups.length, 4);
  assert.equal(Object.keys(first.days).length, 6);
  assert.equal(nextProgramStart(enrolled, tuesday), shiftDay(today, 7));
  assert.equal(upcoming.kind, 'draft');
});

test('weekly progress uses the approved goal and reads task completion and schedule changes by id', () => {
  const enrolled = account(office);
  const initial = planFor(enrolled, today, today);
  const updated = { ...initial,
    activities: initial.activities.map(item => item.category === 'movement' ?
      { ...item, start: item.start + 10, content: 'movement-short' as const, duration: 10 } : item),
    habits: initial.habits.map(item => item.category === 'wellbeing' ? { ...item, completed: true } : item),
  };
  const member = { ...enrolled, days: { [today]: updated } };
  const [week] = programPeriods(member, today);
  const original = periodProgress(enrolled, week, today);
  const after = periodProgress(member, week, today);
  assert.equal(after.done, original.done + 1);
  assert.equal(after.total, original.total);
  const day = programDay(member, week, today, today);
  assert.equal(day.groups.find(group => group.id === 'wellbeing')?.stats.done, 1);
  assert.match(day.groups.find(group => group.id === 'movement')!.metric, /10 phút/);
});

test('fatigue and workload adapt the next week without consuming protected sleep', () => {
  const base = account(office);
  const start = nextProgramStart(base, today);
  const busy = buildProgram(base, office, start, { worked: '', challenge: '', upcoming: 'Tuần sau tăng ca', focus: 'keep' });
  assert.equal(busy.overview.pace, 'lighter');
  const member = { ...base, checkIns: { [today]: 'tired' as const, [shiftDay(today, 1)]: 'tired' as const } };
  const rest = buildProgram(member, office, start);
  assert.equal(rest.overview.pace, 'restore');
  const activities = Object.values(rest.days).flatMap(day => day.activities);
  assert.equal(activities.some(item => item.category === 'movement'), false);
  assert.equal(activities.filter(item => item.protection === 'sleep').every(item => item.duration === 510), true);
  assert.equal(activities.filter(item => item.protection === 'sleep').length, 7);
});

test('AI adapter uses consent and validates tool output against real protected events', async t => {
  const previous = process.env.BFIT_BANA_URL;
  process.env.BFIT_BANA_URL = 'https://intent.example.test/';
  t.after(() => {
    if (previous === undefined) delete process.env.BFIT_BANA_URL;
    else process.env.BFIT_BANA_URL = previous;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: URL, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.equal(body.days.length, 7);
    assert.equal(body.email, undefined);
    assert.equal(body.program.focus, 'move');
    assert(body.history.length);
    return new Response(JSON.stringify({ tool: 'meeting', day: today, start: 22 * 60 + 30, duration: 20 }));
  });
  const history = [{ role: 'member' as const, id: 'earlier', text: 'Mình có lịch cố định.' }];
  const request = context(account(office), 'Xem lịch hôm nay');
  await replyToMember(request, history, new AbortController().signal);
  assert.equal(fetch.mock.callCount(), 0);
  const response = await replyToMember(context(account({ ...office, shareAiContext: true }), 'Tôi bận lúc 22h30 trong 20 phút'), history, new AbortController().signal);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(response.proposal, undefined);
  assert.match(response.text, /Ngủ|nghỉ/);
});
