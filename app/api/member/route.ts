import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { actionFingerprint, authorizedOrigin, cookieName, findAccount, receiptFor, saveState } from '../../../lib/server/accounts';
import { dateSchema, memberSchema, profileSchema, reviewSchema } from '../../../lib/server/member-schema';
import { readJson, withAccountStorage } from '../../../lib/server/http';
import { attachProgram, hasUpcomingProgram, nextProgramStart, profileIssue } from '../../../lib/onboarding';
import { decideSchedule, reverseSchedule } from '../../../lib/member-actions';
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
  z.object({ ...identity, action: z.literal('profile'), profile: profileSchema, lifeProfile: lifeProfileSchema.optional() }),
  z.object({ ...identity, action: z.literal('program'), start: dateSchema, expectedRevision: z.number().int().nonnegative(),
    profile: profileSchema.optional(), lifeProfile: lifeProfileSchema.optional(), review: reviewSchema.optional() }),
  z.object({ ...identity, action: z.literal('decide'), id: z.uuid(), accept: z.boolean() }),
  z.object({ ...identity, action: z.literal('undo'), day: dateSchema }),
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
  if (!manualEditsAllowed(account.state, incoming, today)) {
    return NextResponse.json({ error: 'Thay đổi chạm vào lịch cố định, giờ nghỉ hoặc nội dung chương trình được bảo vệ.', account }, { status: 422, headers });
  }
  const { profile, chats, decisions, undo, history, weeks, issued, life } = account.state;
  const state = addNotices({ ...incoming, profile, chats, decisions, undo, history, weeks, issued, life }, today, localMinute(zone, now), +now);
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
  const zone = lifeTimeZone(state.life);
  const now = new Date();
  const today = localDay(zone, now);
  const currentMinute = localMinute(zone, now);
  if (action.action === 'profile' || action.action === 'program') {
    const profile = action.profile ?? state.profile;
    if (!profile) return NextResponse.json({ error: 'Bạn cần hoàn thành hồ sơ trước.' }, { status: 422, headers });
    const issue = profileIssue(profile, action.lifeProfile?.age ?? state.life?.profile?.age);
    if (issue) return NextResponse.json({ error: issue }, { status: 422, headers });
    state = { ...state, profile };
    const clock = { today, minute: currentMinute, at: +now };
    if (action.lifeProfile) {
      const result = runLifeAction(state, { type: 'profile', profile: action.lifeProfile }, clock, account.id);
      if ('issue' in result) return NextResponse.json({ error: result.issue }, { status: result.status ?? 422, headers });
      state = result.state;
    } else if (profile.limits.trim()) state = protectFutureMovement(state, clock);
    if (action.action === 'program') {
      if (action.expectedRevision !== account.revision || action.start !== nextProgramStart(state, today) ||
        state.weeks?.[action.start] || hasUpcomingProgram(state, today)) return conflict();
      state = attachProgram(state, profile, action.start, today, +now, action.review);
    }
  } else if (action.action === 'work-block') {
    const result = saveWorkBlock(state, action.day, today, currentMinute, action, +now);
    if ('error' in result) return NextResponse.json({ issue: result.error }, { headers });
    state = result.state;
    changedIds = result.moved;
    if (state === account.state) return NextResponse.json({ account, changedIds }, { headers });
  } else if (action.action === 'decide') {
    const draft = state.issued?.[action.id];
    if (state.decisions[action.id]) return NextResponse.json({ account, decision: 'duplicate' }, { headers });
    if (!draft) return NextResponse.json({ error: 'Đề xuất này đã hết hiệu lực. Bạn có thể hỏi lại BANA.' }, { status: 409, headers });
    const elapsed = draft.day === today && draft.changes.some(({ before, after }) =>
      after.start < currentMinute || before && before.start + before.duration <= currentMinute);
    const result = decideSchedule(state, draft, action.accept, today, Date.now(), elapsed);
    const issued = { ...result.state.issued };
    delete issued[draft.id];
    state = { ...result.state, issued };
    decision = result.decision;
  } else {
    const result = reverseSchedule(state, action.day, today);
    if (result.error) return NextResponse.json({ error: result.error }, { status: 409, headers });
    state = result.state;
    changedIds = result.draft?.changes.flatMap(change => change.before ? [change.before.id] : []);
  }
  state = addNotices(state, today, currentMinute, +now, action.action === 'work-block' && action.day === today || decision === 'applied');
  if (!await saveState(account, account.revision, state, receipt)) return conflict();
  return NextResponse.json({ account: { ...account, revision: account.revision + 1, state }, decision, changedIds }, { headers });
}
export const GET = withAccountStorage(GETHandler);
export const PUT = withAccountStorage(PUTHandler);
export const PATCH = withAccountStorage(PATCHHandler);
