import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { actionFingerprint, authorizedOrigin, cookieName, findAccount, receiptFor, saveState } from '../../../lib/server/accounts';
import { bodyProfileSchema, dateSchema, memberSchema, profileSchema, reviewSchema } from '../../../lib/server/member-schema';
import { ageOn } from '../../../lib/body';
import { profileFields, type ProfileFields } from '../../../lib/member-support';
import { coachMode, hasLocksInWeek, stampLocks } from '../../../lib/coach';
import { draftProgram } from '../../../lib/program-governance';
import { mondayOf } from '../../../lib/plan';
import type { LogEntry } from '../../../lib/server/audit';
import { readJson, withAccountStorage } from '../../../lib/server/http';
import { attachProgram, buildProgram, hasUpcomingProgram, nextProgramStart, profileIssue } from '../../../lib/onboarding';
import { decideSchedule, elapsedChange, requestScheduleReview, reverseSchedule } from '../../../lib/member-actions';
import { localDay, localMinute } from '../../../lib/plan';
import { manualEditsAllowed } from '../../../lib/server/member-program';
import { saveWorkBlock } from '../../../lib/work-block';
import { lifeTimeZone } from '../../../lib/life-data';
import { addNotices } from '../../../lib/life-notices';
import { protectFutureMovement, runLifeAction } from '../../../lib/server/life-service';
import { lifeProfileSchema } from '../../../lib/server/life-schema';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const payload = z.object({ accountId: z.uuid(), revision: z.number().int().nonnegative(), state: memberSchema });
const identity = { accountId: z.uuid(), revision: z.number().int().nonnegative(), requestId: z.uuid().optional() };
const minute = z.number().int().min(0).max(1439);
const workTitle = z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/);
const command = z.discriminatedUnion('action', [
  z.object({ ...identity, action: z.literal('profile'), profile: profileSchema, lifeProfile: lifeProfileSchema.optional(),
    name: z.string().trim().min(1).max(40).optional(), body: bodyProfileSchema.optional() }),
  z.object({ ...identity, action: z.literal('program'), start: dateSchema, expectedRevision: z.number().int().nonnegative(),
    profile: profileSchema.optional(), lifeProfile: lifeProfileSchema.optional(), review: reviewSchema.optional() }),
  z.object({ ...identity, action: z.literal('decide'), id: z.uuid(), accept: z.boolean() }),
  z.object({ ...identity, action: z.literal('undo'), day: dateSchema }),
  z.object({ ...identity, action: z.literal('support.consent'), share: z.boolean() }),
  z.object({ ...identity, action: z.literal('support.decide'), id: z.uuid(), accept: z.boolean() }),
  z.object({ ...identity, action: z.literal('work-block'), day: dateSchema, title: workTitle, start: minute, end: minute,
    edit: z.object({ id: z.string().max(80), title: z.string().max(100), start: minute, duration: z.number().int().min(1).max(1439) }).optional() }),
]);

const GETHandler = async (request: NextRequest) => {
  return NextResponse.json({ account: await findAccount(request.cookies.get(cookieName)?.value) ?? null }, { headers });
}

const PUTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const token = request.cookies.get(cookieName)?.value;
  const account = await findAccount(token);
  if (!account) return NextResponse.json({ error: 'Phiên đã kết thúc. Hãy đăng nhập lại.' }, { status: 401, headers });
  const body = await readJson(request, 5_000_000);
  if (body.tooLarge) return NextResponse.json({ error: 'Dữ liệu tài khoản vượt giới hạn lưu trữ.' }, { status: 413, headers });
  const parsed = payload.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: 'Không thể lưu dữ liệu này. Hãy kiểm tra lịch và thử lại.' }, { status: 400, headers });
  const { accountId, revision, state: incoming } = parsed.data;
  if (accountId !== account.id) return NextResponse.json({ error: 'Tài khoản đã thay đổi. Hãy tải lại phiên.' }, { status: 403, headers });
  if (revision !== account.revision) return NextResponse.json({ error: 'Dữ liệu đã thay đổi ở phiên khác. Hãy thử lại trên lịch mới nhất.', account }, { status: 409, headers });
  const zone = lifeTimeZone(account.state.life);
  const now = new Date();
  const today = localDay(zone, now);
  if (!manualEditsAllowed(account.state, incoming, today, +now, localMinute(zone, now))) {
    return NextResponse.json({ error: 'Thay đổi chạm vào lịch cố định, giờ nghỉ hoặc nội dung chương trình được bảo vệ.', account }, { status: 422, headers });
  }
  // Server-owned sections are never replaced by a whole-state client write.
  const { profile, chats, decisions, undo, history, weeks, issued, life, body: bodyState, coach, support } = account.state;
  const state = addNotices({ ...incoming, profile, chats, decisions, undo, history, weeks, issued, life, body: bodyState, coach, support }, today, localMinute(zone, now), +now);
  if (!await saveState(account, revision, state)) {
    return NextResponse.json({ error: 'Dữ liệu đã thay đổi ở phiên khác. Hãy thử lại trên lịch mới nhất.', account: await findAccount(token) ?? null }, { status: 409, headers });
  }
  return NextResponse.json({ account: { ...account, state, revision: revision + 1 } }, { headers });
}

const PATCHHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const token = request.cookies.get(cookieName)?.value;
  const account = await findAccount(token);
  if (!account) return NextResponse.json({ error: 'Phiên đã kết thúc. Hãy đăng nhập lại.' }, { status: 401, headers });
  const body = await readJson(request, 12000);
  const input = command.safeParse(body.value);
  if (body.tooLarge || !input.success) return NextResponse.json({ error: 'Kiểm tra lại thông tin đã gửi.' }, { status: 400, headers });
  const action = input.data;
  if (action.accountId !== account.id) return NextResponse.json({ error: 'Tài khoản đã thay đổi.' }, { status: 403, headers });
  const { requestId, revision, ...parameters } = action;
  const receipt = requestId ? { requestId, fingerprint: actionFingerprint(parameters), action: `member.${action.action}` } : undefined;
  const duplicate = requestId ? await receiptFor(account.id, requestId) : undefined;
  if (duplicate) return duplicate.fingerprint === receipt?.fingerprint
    ? NextResponse.json({ account, duplicate: true }, { headers })
    : NextResponse.json({ error: 'Yêu cầu đã được dùng cho một thao tác khác.' }, { status: 409, headers });
  const conflict = async () => NextResponse.json({ error: 'Dữ liệu đã thay đổi. Hãy kiểm tra và xác nhận lại.', account: await findAccount(token) }, { status: 409, headers });
  if (revision !== account.revision) return conflict();
  let state = account.state;
  let decision: string | undefined;
  let changedIds: string[] | undefined;
  let pendingReview = false;
  const logs: Omit<LogEntry, 'memberId'>[] = [];
  const zone = lifeTimeZone(state.life);
  const now = new Date();
  const today = localDay(zone, now);
  const currentMinute = localMinute(zone, now);
  if (action.action === 'support.consent') {
    state = { ...state, support: { ...state.support, shareCare: action.share, consentAt: +now,
      profileChange: action.share ? state.support?.profileChange : undefined } };
    if (!action.share && state.coach) {
      const decisions = { ...state.decisions };
      for (const item of state.coach.proposals) {
        if (item.status === 'pending' && item.schedule && item.operation !== 'undo') decisions[item.schedule.id] = 'dismissed';
      }
      state = stampLocks({ ...state, decisions, coach: { ...state.coach, mode: 'HYBRID', locks: [], guidance: undefined, instructions: undefined,
        proposals: state.coach.proposals.filter(item => item.status !== 'pending'), updatedAt: +now } }, +now);
    }
    logs.push({ actor: 'member', source: 'MEMBER', event: 'consent.care', outcome: 'info',
      summary: action.share ? 'Thành viên bật chia sẻ dữ liệu chăm sóc.' : 'Thành viên rút quyền chia sẻ dữ liệu chăm sóc.' });
  } else if (action.action === 'support.decide') {
    const proposal = state.support?.profileChange;
    if (!state.support?.shareCare || !proposal || proposal.id !== action.id) return conflict();
    const { name, goal, occupation, movementLimits, heightCm, weightKg } = proposal.fields;
    const current = profileFields(state);
    if (action.accept) {
      if ((Object.keys(proposal.fields) as (keyof ProfileFields)[]).some(key => current[key] !== proposal.before[key])) {
        return NextResponse.json({ error: 'Hồ sơ đã thay đổi. Từ chối đề xuất này và yêu cầu bản mới.', account }, { status: 409, headers });
      }
      state = { ...state, name: name ?? state.name,
        profile: state.profile && { ...state.profile, goal: goal ?? state.profile.goal } };
      if (occupation !== undefined || movementLimits !== undefined || heightCm !== undefined || weightKg !== undefined) {
        const profile = { ...state.life?.profile,
          ...(occupation !== undefined ? { occupation: occupation || undefined } : {}),
          ...(movementLimits !== undefined ? { movementLimits: movementLimits || undefined } : {}),
          ...(heightCm !== undefined ? { heightCm } : {}), ...(weightKg !== undefined ? { weightKg } : {}) };
        const result = runLifeAction(state, { type: 'profile', profile }, { today, minute: currentMinute, at: +now }, account.id);
        if ('issue' in result) return NextResponse.json({ error: result.issue }, { status: result.status ?? 422, headers });
        state = result.state;
      }
    }
    state = { ...state, support: { ...state.support, profileChange: undefined } };
    logs.push({ actor: 'member', source: 'MEMBER', event: 'member.profile.decide', outcome: action.accept ? 'ok' : 'rejected',
      summary: action.accept ? 'Thành viên xác nhận cập nhật hồ sơ.' : 'Thành viên từ chối cập nhật hồ sơ.' });
  } else if (action.action === 'profile' || action.action === 'program') {
    const profile = action.profile ?? state.profile;
    if (!profile) return NextResponse.json({ error: 'Bạn cần hoàn thành hồ sơ trước.' }, { status: 422, headers });
    const birth = action.action === 'profile' && action.body ? action.body.birthDate : state.body?.profile?.birthDate;
    const age = birth ? ageOn(birth, today) : action.lifeProfile?.age ?? state.life?.profile?.age;
    if (age !== undefined && (age < 13 || age > 120)) return NextResponse.json({ error: 'Kiểm tra ngày sinh. BFit Member dành cho người từ 13 tuổi.' }, { status: 422, headers });
    const issue = profileIssue(profile, age);
    if (issue) return NextResponse.json({ error: issue }, { status: 422, headers });
    state = { ...state, profile };
    const clock = { today, minute: currentMinute, at: +now };
    if (action.action === 'profile' && action.name) state = { ...state, name: action.name };
    if (action.action === 'profile' && action.body) {
      const previous = state.body?.profile ?? {};
      const next = { ...action.body, startingKg: action.body.startingKg ?? previous.startingKg, startingAt: previous.startingAt, photoConsentAt: previous.photoConsentAt };
      if (next.startingKg !== undefined && (next.startingKg !== previous.startingKg || !next.startingAt)) next.startingAt = previous.startingAt ?? +now;
      if (Boolean(next.sharePhotos) !== Boolean(previous.sharePhotos)) {
        next.photoConsentAt = +now;
        logs.push({ actor: 'member', source: 'MEMBER', event: 'consent.photos', outcome: 'info',
          summary: next.sharePhotos ? 'Thành viên đồng ý chia sẻ ảnh body với người phụ trách.' : 'Thành viên rút lại đồng ý chia sẻ ảnh body.' });
      }
      state = { ...state, body: { ...state.body, profile: Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) } };
    }
    const lifeProfile = action.lifeProfile && state.body?.profile?.birthDate
      ? { ...action.lifeProfile, age: ageOn(state.body.profile.birthDate, today) } : action.lifeProfile;
    if (lifeProfile && (lifeProfile.age ?? 13) < 13) return NextResponse.json({ error: 'BFit Member dành cho người từ 13 tuổi.' }, { status: 422, headers });
    if (lifeProfile) {
      const result = runLifeAction(state, { type: 'profile', profile: lifeProfile }, clock, account.id);
      if ('issue' in result) return NextResponse.json({ error: result.issue }, { status: result.status ?? 422, headers });
      state = result.state;
    } else if (profile.limits.trim()) state = protectFutureMovement(state, clock);
    if (action.action === 'program') {
      if (action.expectedRevision !== account.revision || action.start !== nextProgramStart(state, today) ||
        state.weeks?.[action.start] || hasUpcomingProgram(state, today)) return conflict();
      if (coachMode(state) === 'MANUAL' || hasLocksInWeek(state, action.start, +now)) {
        // The coach manages this programme: BANA prepares a draft for review instead.
        const drafted = draftProgram(state, action.start, today, +now, 'member', buildProgram, action.review);
        if ('issue' in drafted) return NextResponse.json({ error: drafted.issue }, { status: 422, headers });
        state = drafted.state;
        pendingReview = true;
        logs.push({ actor: 'BANA', source: 'BANA', event: 'program.draft', outcome: 'pending', summary: `Tuần ${mondayOf(action.start)}: ${drafted.proposal.summary} Chờ người phụ trách duyệt.` });
      } else {
        state = attachProgram(state, profile, action.start, today, +now, action.review);
        logs.push({ actor: 'BANA', source: 'BANA', event: 'program.generate', outcome: 'ok',
          summary: `Tuần bắt đầu ${action.start}: ${state.weeks?.[action.start]?.overview?.changes ?? state.weeks?.[action.start]?.overview?.focus ?? 'Tạo chương trình mới.'}` });
      }
    }
  } else if (action.action === 'work-block') {
    const result = saveWorkBlock(state, action.day, today, currentMinute, action, +now);
    if ('error' in result) return NextResponse.json({ issue: result.error }, { headers });
    if (coachMode(state) === 'MANUAL' && result.draft) {
      state = requestScheduleReview(state, result.draft, result.state.days[action.day], +now);
      pendingReview = true;
    } else {
      state = result.state;
      changedIds = result.moved;
    }
    if (state === account.state) return NextResponse.json({ account, changedIds }, { headers });
  } else if (action.action === 'decide') {
    const draft = state.issued?.[action.id];
    if (state.decisions[action.id] === 'stale') {
      return NextResponse.json({ account, decision: 'stale', error: 'Lịch đã thay đổi. Hãy xem lại yêu cầu trước khi áp dụng.' }, { status: 409, headers });
    }
    if (state.decisions[action.id]) return NextResponse.json({ account, decision: 'duplicate' }, { headers });
    if (!draft) return NextResponse.json({ error: 'Đề xuất này đã hết hiệu lực. Bạn có thể hỏi lại BANA.' }, { status: 409, headers });
    const result = decideSchedule(state, draft, action.accept, today, +now, elapsedChange(draft, today, currentMinute));
    pendingReview = result.decision === 'pending';
    if (result.blocked) logs.push({ actor: 'BANA', source: 'BANA', event: 'chat.proposal', outcome: 'rejected',
      summary: `Ngày ${draft.day}: thay đổi không được áp dụng vì người phụ trách đã khóa (${result.blocked.scope}).` });
    const issued = { ...result.state.issued };
    delete issued[draft.id];
    state = { ...result.state, issued };
    decision = result.decision;
  } else {
    const result = reverseSchedule(state, action.day, today, +now, currentMinute);
    if (result.error) return NextResponse.json({ error: result.error }, { status: 409, headers });
    if (coachMode(state) === 'MANUAL' && result.draft) {
      if (state.coach?.proposals.some(item => item.status === 'pending' && item.operation === 'undo' && item.schedule?.id === result.draft!.id)) {
        return NextResponse.json({ account, pendingReview: true }, { headers });
      }
      state = requestScheduleReview(state, result.draft, result.state.days[action.day], +now, 'undo');
      pendingReview = true;
    } else {
      state = result.state;
      changedIds = result.draft?.changes.flatMap(change => change.before ? [change.before.id] : []);
    }
  }
  if (pendingReview && action.action !== 'program') logs.push({ actor: 'member', source: 'MEMBER',
    event: 'program.draft', outcome: 'pending', summary: 'Thành viên đề nghị điều chỉnh lịch. Chờ người phụ trách duyệt.' });
  state = addNotices(state, today, currentMinute, +now, !pendingReview && action.action === 'work-block' && action.day === today || decision === 'applied');
  if (!await saveState(account, account.revision, state, receipt, { logs })) return conflict();
  return NextResponse.json({ account: { ...account, revision: account.revision + 1, state }, decision, changedIds, pendingReview }, { headers });
}
export const GET = withAccountStorage(GETHandler);
export const PUT = withAccountStorage(PUTHandler);
export const PATCH = withAccountStorage(PATCHHandler);
