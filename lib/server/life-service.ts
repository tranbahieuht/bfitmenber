import { applyProposal, placeFlexible, proposal } from '../bana';
import { planMemberDay } from '../day-planner';
import { addNotices } from '../life-notices';
import { type LifeProfile, type LifeState, type LifeTask, type WorkoutPreview } from '../life-data';
import { recordSchedule, requestScheduleReview, scheduleLock, validateSchedule } from '../member-actions';
import { planFor, type MemberState } from '../member-data';
import { blankProfile, stageProgramForDay } from '../onboarding';
import { isPending, isProtected, shiftDay, type Activity } from '../plan';
import { unavailableSlots, type TimeLifePlan } from '../timelife';
import { confirmedMovementWindow, recoveryStatus } from '../wellness';
import { lifeTaskSchema, type LifeAction } from './life-schema';
import { actionFingerprint } from './accounts';
import { deferWorkout, findWorkoutMove, undoWorkoutMove } from './weekly-adaptation';
import { applyCheckIn, bodyWeek, recordWeight, type WeeklyReviewResult } from '../body';
import { weeklyReview } from '../bana-review';
import { baselineWeek, coachMode, snapshotDays, weekDays, weekFrozen } from '../coach';
import { buildProgram, type WeeklyReview } from '../onboarding';
import { draftProgram, validateBanaProgramDays } from '../program-governance';
import type { LogEntry, VersionEntry } from './audit';

export interface LifeClock { today: string; minute: number; at: number }
type Result = { state: MemberState; pendingReview?: boolean; plan?: TimeLifePlan; planKey?: string; workout?: WorkoutPreview; logs?: Omit<LogEntry, 'memberId'>[];
  version?: VersionEntry; review?: WeeklyReviewResult } | { issue: string; status?: number; plan?: TimeLifePlan; logs?: Omit<LogEntry, 'memberId'>[] };

// After a weekly check-in BANA reviews the week and updates the next week within the
// permission of the member's operating mode. A failed rebuild keeps the current plan.
function weeklyCheckIn(member: MemberState, clock: LifeClock): Result {
  const week = bodyWeek(new Date(clock.at));
  const assessment = weeklyReview(member, week, clock.today, clock.at);
  const next = shiftDay(week, 7);
  const mode = coachMode(member);
  let state = member;
  let action: WeeklyReviewResult['action'] = 'none';
  let version: VersionEntry | undefined;
  const logs: Omit<LogEntry, 'memberId'>[] = [];
  if (assessment.focus !== 'keep' && member.profile) {
    const existing = baselineWeek(member, next);
    const review: WeeklyReview = { focus: assessment.focus, worked: '', challenge: '', upcoming: '' };
    if (mode === 'MANUAL' || weekFrozen(member, next, clock.at)) {
      const drafted = draftProgram(member, next, clock.today, clock.at, 'weekly-review', buildProgram, review);
      if ('state' in drafted) {
        state = drafted.state;
        action = 'pending-admin';
      } else logs.push({ actor: 'BANA', source: 'BANA', event: 'program.draft', outcome: drafted.error ? 'error' : 'rejected', summary: drafted.issue });
    } else if (existing && weekDays(next).every(day => !member.days[day])) {
      try {
        const built = buildProgram(member, member.profile, existing.start, review, clock.today);
        const validation = validateBanaProgramDays(member, built.days, clock.today, clock.at);
        if ('issue' in validation) {
          action = 'next-week';
          logs.push({ actor: 'BANA', source: 'BANA', event: 'program.rebuild', outcome: 'rejected', summary: validation.issue });
        } else {
          const days = Object.keys(built.days);
          const before = snapshotDays(member, days);
          state = { ...member, weeks: { ...member.weeks, [existing.start]: { ...existing, days: built.days, overview: built.overview, createdAt: clock.at } } };
          version = { actor: 'BANA', source: 'BANA', reason: `Điều chỉnh tuần ${next} sau check-in: ${assessment.findings[0]}`, before, after: snapshotDays(state, days) };
          action = 'rebuilt';
        }
      } catch {
        logs.push({ actor: 'BANA', source: 'BANA', event: 'program.rebuild', outcome: 'error', summary: 'Không dựng lại được tuần tới. Chương trình hiện tại được giữ nguyên.' });
        action = 'next-week';
      }
    } else action = 'next-week';
  }
  const review: WeeklyReviewResult = { ...assessment, action };
  const body = state.body ?? {};
  state = { ...state, body: { ...body, weeks: { ...body.weeks, [week]: { ...body.weeks?.[week], at: body.weeks?.[week]?.at ?? clock.at, review } } } };
  logs.push({ actor: 'BANA', source: 'BANA', event: 'weekly.review', outcome: action === 'pending-admin' ? 'pending' : 'ok',
    summary: `Tuần ${week} · ${{ keep: 'Giữ nhịp', lighter: 'Nhẹ hơn', rest: 'Ưu tiên phục hồi' }[review.focus]} · ${review.findings[0]}${
      action === 'pending-admin' ? ' Chờ người phụ trách duyệt.' : action === 'rebuilt' ? ' Đã cập nhật tuần tới.' : ''}` });
  return { state, logs, version, review };
}

function guardMovement(member: MemberState, days: string[], clock: LifeClock) {
  let overrides = member.days;
  const movementHolds = { ...member.life?.movementHolds };
  for (const day of days) {
    const current = planFor(member, day, clock.today);
    // Safety holds also apply to coach-locked sessions: a lock never overrides recovery needs.
    const activities = current.activities.map(item => item.category === 'movement' && isPending(item) && (!item.locked || item.adminLock) && !isProtected(item) &&
      (day > clock.today || item.start >= clock.minute) ? { ...item, skipped: true } : item);
    const held = activities.filter((item, i) => item !== current.activities[i]).map(item => item.id);
    if (held.length) {
      movementHolds[day] = [...new Set([...(movementHolds[day] ?? []), ...held])];
      overrides = { ...overrides, [day]: { ...current, activities } };
    }
  }
  return overrides === member.days ? member : { ...member, days: overrides, life: { ...member.life, movementHolds } };
}

export function protectFutureMovement(member: MemberState, clock: LifeClock) {
  const days = [...new Set([...Object.keys(member.days), ...Object.values(member.weeks ?? {}).flatMap(week => Object.keys(week.days))])];
  return guardMovement(member, days.filter(day => day >= clock.today), clock);
}

function adaptMovement(member: MemberState, clock: LifeClock) {
  if (coachMode(member) === 'MANUAL' || member.coach?.guidance === 'rest') return member;
  const profile = member.life?.profile;
  const dates = [...new Set(Object.values(member.weeks ?? {}).flatMap(week => Object.keys(week.days)))].sort();
  let state = member;
  for (const day of dates.filter(date => date >= clock.today)) {
    const plan = planFor(state, day, clock.today);
    const earliest = day === clock.today ? clock.minute : 0;
    const movement = plan.activities.filter(item => item.category === 'movement' && isPending(item) &&
      !item.locked && !isProtected(item) && item.start >= earliest);
    const changes = [];
    const preferred = confirmedMovementWindow(state, day);
    const busy = [...plan.activities.filter(item => !item.skipped), ...unavailableSlots(state, day, clock.today)];
    for (const before of movement) {
      const capped = Math.min(before.duration, profile?.exerciseMinutes ?? before.duration);
      const adjusted: Activity = capped < before.duration ? {
        ...before, duration: capped, content: 'movement-short', title: 'Vận động ngắn, nhịp nhẹ',
      } : before;
      const flexible = before.window;
      let after = adjusted;
      if (preferred && flexible && (adjusted.start < preferred[0] || adjusted.start + adjusted.duration > preferred[1])) {
        const window = [Math.max(earliest, preferred[0], flexible[0]), Math.min(preferred[1], flexible[1])] as const;
        const candidate = placeFlexible([{ ...adjusted, window }], busy.filter(item => item !== before))?.[0]?.after;
        if (candidate) after = { ...candidate, window: flexible };
      }
      if (after !== before) {
        changes.push({ before, after });
        busy.push(after);
      }
    }
    if (!changes.length) continue;
    const draft = proposal(day, plan, changes);
    const updated = applyProposal(plan, draft, state.protectedTime, unavailableSlots(state, day, clock.today));
    if (updated) state = recordSchedule(state, draft, updated, clock.at);
  }
  return state;
}

function validDependencies(tasks: LifeTask[]) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visiting = new Set<string>();
  const checked = new Set<string>();
  function visit(id: string): boolean {
    if (checked.has(id)) return true;
    const task = byId.get(id);
    if (!task || visiting.has(id)) return false;
    visiting.add(id);
    if (!task.dependencies.every(visit)) return false;
    visiting.delete(id);
    checked.add(id);
    return true;
  }
  return tasks.every(task => visit(task.id));
}

// The preview and apply passes need the same occurrence IDs, without persisting a
// task list on preview. The server-issued draft UUID is scoped to this account.
function stageTaskDraft(member: MemberState, draftId: string, clock: LifeClock, day?: string): Result {
  const life = member.life ?? {};
  const draft = Object.values(member.chats).flat().find(entry => entry.role === 'bana' && entry.taskDraft?.id === draftId)?.taskDraft;
  if (!draft || day && !draft.tasks.every(task => task.day === day)) return { issue: 'Không tìm thấy danh sách cho ngày này.', status: 409 };
  if (life.acceptedTaskDrafts?.[draftId]) return { state: member };
  if (draft.at + 86_400_000 < clock.at) return { issue: 'Đề xuất đã hết hiệu lực. Hãy hỏi lại BANA.', status: 409 };
  const current = life.tasks ?? [];
  if (draft.tasks.length + current.length > 80) return { issue: 'Danh sách đã đầy. Hãy xóa bớt các việc cũ.' };
  const imported: LifeTask[] = [];
  for (const [index, task] of draft.tasks.entries()) {
    const parsed = lifeTaskSchema.safeParse(task);
    if (!parsed.success || parsed.data.day < clock.today) return { issue: 'Bạn cần xác nhận lại ngày hoặc thời lượng cho các việc này.' };
    const hash = actionFingerprint([draftId, index]);
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    imported.push({ ...parsed.data, id, source: 'bana', at: clock.at });
  }
  return { state: { ...member, life: { ...life, tasks: [...current, ...imported], acceptedTaskDrafts: { ...life.acceptedTaskDrafts, [draftId]: clock.at } } } };
}

export function runLifeAction(member: MemberState, action: LifeAction, clock: LifeClock, id: string): Result {
  const life: LifeState = member.life ?? {};
  const { today, minute, at } = clock;
  let next = member;
  switch (action.type) {
    case 'body.checkin': {
      const result = weeklyCheckIn(applyCheckIn(member, action.values, at), clock);
      return 'state' in result ? { ...result, state: addNotices(result.state, today, minute, at) } : result;
    }
    case 'profile': {
      const fields = Object.entries(action.profile) as [keyof LifeProfile, LifeProfile[keyof LifeProfile]][];
      const source = Object.fromEntries(fields.map(([key, value]) => [
        key,
        JSON.stringify(value) === JSON.stringify(life.profile?.[key]) && life.profileSource?.[key]
          || { at, source: 'member' as const, confidence: 'confirmed' as const },
      ]));
      next = { ...member, life: { ...life, profile: action.profile, profileSource: source } };
      // A changed weight is a new measurement: it joins the weekly history as well.
      if (action.profile.weightKg !== undefined && action.profile.weightKg !== life.profile?.weightKg) next = recordWeight(next, action.profile.weightKg, at);
      if (action.profile.movementLimits?.trim() || member.profile?.limits.trim()) next = protectFutureMovement(next, clock);
      else if (life.profile?.exerciseMinutes !== action.profile.exerciseMinutes || life.profile?.movementPreference !== action.profile.movementPreference) {
        next = adaptMovement(next, clock);
      }
      break;
    }
    case 'consent':
      next = { ...member, profile: { ...(member.profile ?? blankProfile), shareAiContext: action.enabled }, life: { ...life, consentAt: at } };
      break;
    case 'check-in': {
      if (action.day > today) return { issue: 'Chọn hôm nay hoặc một ngày đã qua để ghi nhận.' };
      const current = life.checkIns?.[action.day];
      if (action.values) next = { ...next, life: { ...life, checkIns: { ...life.checkIns, [action.day]: { ...current, ...action.values, at, source: 'member' } } } };
      if (action.note !== undefined) next = { ...next, reflections: { ...next.reflections, [action.day]: action.note } };
      if (action.day === today && recoveryStatus(next, today) === 'rest') next = guardMovement(next, [today], clock);
      break;
    }
    case 'memory.save': {
      const current = life.memories ?? [];
      if (action.id && !current.some(item => item.id === action.id)) return { issue: 'Không tìm thấy ghi nhớ.', status: 404 };
      if (!action.id && current.length >= 50) return { issue: 'Bạn có thể xóa một ghi nhớ cũ trước khi lưu mục mới.' };
      const memory = { id: action.id ?? id, kind: action.kind, value: action.value, scope: action.scope,
        until: action.until, active: action.active, source: 'member' as const, confidence: 'confirmed' as const, at };
      next = { ...member, life: { ...life, memories: [...current.filter(item => item.id !== memory.id), memory] } };
      break;
    }
    case 'memory.delete':
      next = { ...member, life: { ...life, memories: life.memories?.filter(item => item.id !== action.id) ?? [] } };
      break;
    case 'memory.clear':
      next = { ...member, life: { ...life, memories: [], learnFromActivity: false } };
      break;
    case 'learning':
      next = { ...member, life: { ...life, learnFromActivity: action.enabled } };
      break;
    case 'communication':
      next = { ...member, life: { ...life, communicationStyle: action.style } };
      break;
    case 'task.save': {
      const tasks = life.tasks ?? [];
      if (action.id && !tasks.some(task => task.id === action.id)) return { issue: 'Không tìm thấy công việc.', status: 404 };
      if (!action.id && tasks.length >= 80) return { issue: 'Danh sách đã đầy. Hãy xóa bớt các việc cũ.' };
      const task: LifeTask = { ...action.task, id: action.id ?? id, at, source: 'member' };
      const updated = [...tasks.filter(item => item.id !== task.id), task];
      if (!validDependencies(updated)) return { issue: 'Kiểm tra các việc phụ thuộc. Chúng phải tồn tại và tạo thành một thứ tự thực hiện.' };
      next = { ...member, life: { ...life, tasks: updated } };
      break;
    }
    case 'task.delete': {
      const tasks = life.tasks ?? [];
      if (tasks.some(task => task.dependencies.includes(action.id))) return { issue: 'Đang có công việc phụ thuộc vào mục này. Hãy cập nhật liên kết trước.' };
      next = { ...member, life: { ...life, tasks: tasks.filter(item => item.id !== action.id) } };
      break;
    }
    case 'task.import': {
      const imported = stageTaskDraft(member, action.draftId, clock);
      if ('issue' in imported || imported.state === member) return imported;
      next = imported.state;
      break;
    }
    case 'tasks.preview':
    case 'tasks.apply': {
      if (action.day < today || action.day > shiftDay(today, 60)) return { issue: 'Chọn ngày trong 60 ngày tới.' };
      const staged = action.draftId ? stageTaskDraft(member, action.draftId, clock, action.day) : { state: member };
      if ('issue' in staged) return staged;
      const scheduledMember = stageProgramForDay(staged.state, action.day, today, at);
      const { plan, draft } = planMemberDay(scheduledMember, action.day, today, minute, at);
      const planKey = actionFingerprint({ plan, frames: draft.workFrames, basis: draft.basis });
      if (action.type === 'tasks.preview') return { state: member, plan, planKey };
      if (action.expectedPlan !== planKey) return { issue: 'Giờ trống đã thay đổi. Hãy xem lại bản đề xuất trước khi áp dụng.', status: 409, plan };
      if (plan.status === 'infeasible') return { issue: 'Lịch thiếu thời gian hoặc dữ liệu. Xem các việc cần điều chỉnh trước khi lưu.', plan,
        logs: [{ actor: 'BANA', source: 'BANA', event: 'timelife.optimize', outcome: 'rejected', summary: `Ngày ${action.day}: không đủ thời gian để xếp các việc mà vẫn giữ giờ ăn, nghỉ và ngủ.` }] };
      if (!plan.changes.length) return { state: member, plan };
      const updated = scheduleLock(scheduledMember, draft, at) ? undefined : validateSchedule(scheduledMember, draft, today);
      if (!updated || updated.activities.length > 288) return { issue: 'Lịch hiện tại đã thay đổi hoặc chạm hoạt động đã khóa. Hãy tạo lại bản xem trước.', status: 409,
        logs: [{ actor: 'BANA', source: 'BANA', event: 'timelife.optimize', outcome: 'rejected', summary: `Ngày ${action.day}: thay đổi bị từ chối vì lịch đã đổi hoặc có hoạt động bị khóa.` }] };
      const pendingReview = coachMode(scheduledMember) === 'MANUAL';
      next = pendingReview ? requestScheduleReview(scheduledMember, draft, updated, at, 'tasks')
        : recordSchedule(scheduledMember, draft, updated, at);
      if (action.draftId) next = { ...next, life: { ...next.life, taskSchedules: { ...life.taskSchedules, [action.draftId]: draft.id } } };
      if (pendingReview) return { state: next, pendingReview, plan,
        logs: [{ actor: 'BANA', source: 'BANA', event: 'timelife.optimize', outcome: 'pending', summary: `Ngày ${action.day} · Đã gửi thay đổi lịch cho người phụ trách duyệt.` }] };
      return { state: addNotices(next, today, minute, at, action.day === today), plan,
        logs: [{ actor: 'BANA', source: 'BANA', event: 'timelife.optimize', outcome: 'ok', summary: `Ngày ${action.day}: xếp ${plan.changes.length} thay đổi theo giờ trống, giữ giờ ăn, nghỉ và các hoạt động đã khóa.` }] };
    }
    case 'meal.save': {
      if (action.day > today) return { issue: 'Chọn hôm nay hoặc một ngày đã qua để ghi bữa đã ăn.' };
      const meals = life.meals?.[action.day] ?? [];
      if (meals.length >= 12) return { issue: 'Bạn có thể xóa bớt các ghi nhận cũ trong ngày.' };
      next = { ...member, life: { ...life, meals: { ...life.meals, [action.day]: [
        ...meals, { id, kind: action.kind, text: action.text, at, source: 'member' },
      ] } } };
      break;
    }
    case 'meal.delete':
      next = { ...member, life: { ...life, meals: { ...life.meals, [action.day]: (life.meals?.[action.day] ?? []).filter(item => item.id !== action.id) } } };
      break;
    case 'movement.preview':
    case 'movement.defer': {
      if (coachMode(member) === 'MANUAL') return { issue: 'Người phụ trách đang quản lý tuần này. Hãy đề nghị họ dời buổi tập.' };
      const workout = findWorkoutMove(member, action.day, action.id, clock);
      if (!workout) return { issue: 'Chưa có ngày phù hợp trong tuần. Bạn có thể giữ nhịp nghỉ và xem lại khi duyệt tuần tới.' };
      const planKey = actionFingerprint(workout);
      if (action.type === 'movement.preview') return { state: member, workout, planKey };
      if (action.expectedPlan !== planKey) return { issue: 'Lịch đã thay đổi. Hãy xem lại ngày đề xuất.', status: 409 };
      next = deferWorkout(member, workout, clock, id);
      break;
    }
    case 'movement.undo': {
      if (coachMode(member) === 'MANUAL') return { issue: 'Hãy nhờ người phụ trách kiểm tra lại trước khi khôi phục buổi tập.' };
      const restored = undoWorkoutMove(member, action.id, clock);
      if (!restored) return { issue: 'Buổi tập đã thay đổi hoặc giờ cũ không còn phù hợp.', status: 409 };
      next = restored;
      break;
    }
    case 'activity.feedback': {
      const plan = planFor(member, action.day, today);
      const exists = [...plan.activities, ...plan.habits].some(item => item.id === action.id && item.category);
      if (action.day > today || !exists) return { issue: 'Chọn hoạt động có trong lịch hôm nay hoặc ngày đã qua.' };
      const day = life.feedback?.[action.day];
      next = { ...member, life: { ...life, feedback: { ...life.feedback, [action.day]: {
        ...day, [action.id]: { status: action.status, at },
      } } } };
      if (action.day === today && action.status === 'tired') next = guardMovement(next, [today], clock);
      break;
    }
    case 'notices.preferences':
      next = { ...member, life: { ...life, noticePreferences: { enabled: action.enabled, groups: [...new Set(action.groups)],
        quietStart: action.quietStart, quietEnd: action.quietEnd } } };
      break;
    case 'notices.read':
      if (!life.notices?.some(item => !item.seen)) return { state: member };
      return { state: { ...member, life: { ...life, notices: life.notices.map(item => ({ ...item, seen: true })) } } };
    case 'notices.scan':
      return { state: addNotices(member, today, minute, at) };
  }
  return { state: addNotices(next, today, minute, at) };
}
