import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { ChatEntry } from '../../../lib/bana';
import { supersedeTurn } from '../../../lib/bana-conversation';
import { allowsAutomaticChange, decideSchedule, scheduleLock } from '../../../lib/member-actions';
import { localDay, localMinute } from '../../../lib/plan';
import { actionFingerprint, allowAccountAction, authorizedOrigin, cookieName, findAccount, receiptFor, saveState } from '../../../lib/server/accounts';
import { AccountStorageUnavailable } from '../../../lib/server/account-storage';
import { replyToMember } from '../../../lib/server/bana-service';
import { chatThreadSchema, dateSchema } from '../../../lib/server/member-schema';
import { readJson, storageUnavailable, withAccountStorage } from '../../../lib/server/http';
import { lifeTimeZone } from '../../../lib/life-data';
import { addNotices } from '../../../lib/life-notices';
import { runLifeAction } from '../../../lib/server/life-service';
import { banaStreamType, type BanaStage } from '../../../lib/bana-stream';
import type { MemberAccount } from '../../../lib/member-data';
import type { LogEntry } from '../../../lib/server/audit';

export const runtime = 'nodejs';
const schema = z.object({ accountId: z.uuid(), entryId: z.uuid(), thread: chatThreadSchema,
  day: dateSchema, message: z.string().trim().min(1).max(500) });
const headers = { 'Cache-Control': 'no-store' };

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const token = request.cookies.get(cookieName)?.value;
  const account = await findAccount(token);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập để dùng BANA với lịch cá nhân.' }, { status: 401, headers });
  const body = await readJson(request, 5000);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return NextResponse.json({ error: 'Kiểm tra ngày và nội dung tin nhắn.' }, { status: 400, headers });
  const { accountId, entryId, thread, day, message } = input.data;
  if (accountId !== account.id) return NextResponse.json({ error: 'Tài khoản đã thay đổi.' }, { status: 403, headers });
  const history = account.state.chats[thread] ?? [];
  const receipt = await receiptFor(accountId, entryId);
  if (receipt && receipt.fingerprint !== actionFingerprint({ day, thread, message })) {
    return NextResponse.json({ error: 'Mã yêu cầu đã được dùng cho tin nhắn khác.' }, { status: 409, headers });
  }
  const duplicate = history.find(entry => entry.role === 'bana' && entry.replyTo === entryId);
  if (duplicate) return NextResponse.json({ account, reply: duplicate }, { headers });
  if (receipt) return NextResponse.json({ error: 'Mã yêu cầu đã được sử dụng.' }, { status: 409, headers });
  if (thread !== (account.state.activeChats[day] ?? day) || !thread.startsWith(day)) {
    return NextResponse.json({ account, error: 'Cuộc trò chuyện đã thay đổi. Hãy gửi lại.' }, { status: 409, headers });
  }
  if (!await allowAccountAction(account.id, 'chat', 15)) return NextResponse.json({ error: 'BANA đang xử lý nhiều yêu cầu. Hãy thử lại sau một phút.' }, { status: 429, headers });
  const complete = (signal: AbortSignal, stage?: (value: BanaStage) => void) =>
    completeReply(account, token, input.data, history, signal, stage);
  if (request.headers.get('accept')?.includes(banaStreamType)) return streamReply(request.signal, complete);
  return complete(request.signal);
}

function streamReply(signal: AbortSignal, complete: (signal: AbortSignal, stage: (value: BanaStage) => void) => Promise<NextResponse>) {
  const cancel = new AbortController();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (value: object) => {
        if (!cancel.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      };
      const stage = (value: BanaStage) => send({ type: 'stage', stage: value });
      stage('understanding');
      void complete(AbortSignal.any([signal, cancel.signal]), stage).then(async response => {
        send({ type: 'final', status: response.status, body: await response.json() });
      }).catch(() => {
        send({ type: 'final', status: 502, body: { error: 'BANA chưa thể phản hồi. Bạn có thể thử lại.' } });
      }).finally(() => { if (!cancel.signal.aborted) controller.close(); });
    },
    cancel() { cancel.abort(); },
  });
  return new Response(stream, { headers: { ...headers, 'Content-Type': `${banaStreamType}; charset=utf-8`, 'X-Accel-Buffering': 'no' } });
}

async function completeReply(account: MemberAccount, token: string | undefined, data: z.infer<typeof schema>,
  history: ChatEntry[], signal: AbortSignal, stage?: (value: BanaStage) => void) {
  const { accountId, entryId, thread, day, message } = data;
  try {
    const now = new Date();
    const zone = lifeTimeZone(account.state.life);
    const today = localDay(zone, now);
    const todayMinute = localMinute(zone, now);
    const { proposal: suggested, text, record, tasks, requireApproval, fallback, pending, supersedes } = await replyToMember(
      { member: account.state, day, today, minute: todayMinute, at: +now, message }, history, signal);
    stage?.('checking');
    let state = supersedes ? supersedeTurn(account.state, thread, supersedes) : account.state;
    const logs: Omit<LogEntry, 'memberId'>[] = [];
    // A suggestion that touches a coach-locked activity or day is never offered.
    const blocked = suggested && scheduleLock(state, suggested, +now);
    const draft = blocked || !suggested ? undefined : { ...suggested, expiresAt: +now + 24 * 60 * 60_000 };
    if (blocked && suggested) logs.push({ actor: 'BANA', source: 'BANA', event: 'chat.proposal', outcome: 'rejected',
      summary: `Ngày ${suggested.day}: đề xuất ${suggested.changes.length} thay đổi bị từ chối vì người phụ trách đã khóa (${blocked.scope}).` });
    if (fallback) logs.push({ actor: 'BANA', source: 'BANA', event: 'chat.fallback', outcome: 'error', summary: 'Dịch vụ phân tích ngoài không phản hồi. BANA dùng quy tắc nội bộ.' });
    const outcome = record && runLifeAction(state, record, { today, minute: todayMinute, at: +now }, entryId);
    if (outcome && 'state' in outcome) state = outcome.state;
    const answer: ChatEntry = { id: crypto.randomUUID(), role: 'bana', replyTo: entryId, proposal: draft, pending: blocked ? undefined : pending,
      taskDraft: tasks?.length ? { id: crypto.randomUUID(), at: +now, tasks } : undefined,
      text: blocked ? 'Phần lịch này đang được người phụ trách khóa, nên BANA giữ nguyên. Bạn có thể nhắn người phụ trách nếu cần thay đổi.'
        : outcome && 'issue' in outcome ? outcome.issue : text };
    const entry: ChatEntry = { id: entryId, role: 'member', text: message };
    state = { ...state, chats: { ...state.chats, [thread]: [...state.chats[thread] ?? [], entry, answer] } };
    if (draft) {
      if (!requireApproval && allowsAutomaticChange(state, draft)) {
        const result = decideSchedule(state, draft, true, today, +now);
        state = result.state;
        logs.push({ actor: 'BANA', source: 'BANA', event: 'chat.proposal', outcome: result.decision === 'applied' ? 'ok' : 'rejected',
          summary: `Ngày ${draft.day}: ${result.decision === 'applied' ? 'tự áp dụng' : 'không áp dụng được'} ${draft.changes.length} thay đổi theo quyền điều chỉnh của thành viên.` });
      } else {
        state = { ...state, issued: { ...state.issued, [draft.id]: draft } };
        logs.push({ actor: 'BANA', source: 'BANA', event: 'chat.proposal', outcome: 'pending',
          summary: `Ngày ${draft.day}: đề xuất ${draft.changes.length} thay đổi, chờ thành viên xác nhận.` });
      }
    }
    state = addNotices(state, today, todayMinute, +now, Boolean(draft && state.decisions[draft.id] === 'applied'));
    signal.throwIfAborted();
    if ((await findAccount(token))?.id !== accountId) {
      return NextResponse.json({ error: 'Phiên đã kết thúc.' }, { status: 401, headers });
    }
    stage?.('saving');
    if (!await saveState(account, account.revision, state, { requestId: entryId, action: 'bana.chat', fingerprint: actionFingerprint({ day, thread, message }) }, { logs })) {
      const latest = await findAccount(token);
      const previous = latest?.state.chats[thread]?.find(item => item.role === 'bana' && item.replyTo === entryId);
      if (previous) return NextResponse.json({ account: latest, reply: previous }, { headers });
      return NextResponse.json({ account: latest, error: 'Dữ liệu vừa thay đổi. Bạn có thể gửi lại.' }, { status: 409, headers });
    }
    return NextResponse.json({ account: { ...account, state, revision: account.revision + 1 }, reply: answer }, { headers });
  } catch (error) {
    if (error instanceof AccountStorageUnavailable) return storageUnavailable();
    return NextResponse.json({ error: 'BANA chưa thể phản hồi. Bạn có thể thử lại.' }, { status: 502, headers });
  }
}
export const POST = withAccountStorage(POSTHandler);
