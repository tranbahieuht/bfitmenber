import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { lifeTimeZone } from '../../../lib/life-data';
import { localDay, localMinute } from '../../../lib/plan';
import { actionFingerprint, allowAccountAction, authorizedOrigin, cookieName, findAccount, receiptFor, saveState } from '../../../lib/server/accounts';
import { AccountStorageUnavailable } from '../../../lib/server/account-storage';
import { readJson, withAccountStorage } from '../../../lib/server/http';
import { lifeActionSchema } from '../../../lib/server/life-schema';
import { runLifeAction } from '../../../lib/server/life-service';
import { logEvent } from '../../../lib/server/audit';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const command = z.strictObject({
  accountId: z.uuid(), revision: z.number().int().nonnegative(), requestId: z.uuid(), action: lifeActionSchema,
});

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const token = request.cookies.get(cookieName)?.value;
  const account = await findAccount(token);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập để cập nhật dữ liệu cá nhân.' }, { status: 401, headers });
  const body = await readJson(request, 16_000);
  const parsed = command.safeParse(body.value);
  if (body.tooLarge || !parsed.success) return NextResponse.json({ error: 'Kiểm tra lại dữ liệu đã gửi.' }, { status: 400, headers });
  const { accountId, revision, requestId, action } = parsed.data;
  if (account.id !== accountId) return NextResponse.json({ error: 'Tài khoản đã thay đổi.' }, { status: 403, headers });
  const fingerprint = actionFingerprint(action);
  const duplicate = await receiptFor(account.id, requestId);
  if (duplicate) {
    return duplicate.fingerprint === fingerprint ? NextResponse.json({ account, duplicate: true }, { headers })
      : NextResponse.json({ error: 'Yêu cầu đã được dùng cho một thao tác khác.' }, { status: 409, headers });
  }
  if (!await allowAccountAction(account.id, 'life', 60)) return NextResponse.json({ error: 'Hãy thử lại sau một phút.' }, { status: 429, headers });
  const conflict = async () => NextResponse.json({ error: 'Dữ liệu đã đổi. Hãy xem bản mới nhất rồi thử lại.', account: await findAccount(token) }, { status: 409, headers });
  if (revision !== account.revision || (action.type === 'tasks.apply' || action.type === 'movement.defer') && action.expectedRevision !== revision) return conflict();
  const timeZone = lifeTimeZone(account.state.life);
  const now = new Date();
  try {
    const result = runLifeAction(account.state, action, { today: localDay(timeZone, now), minute: localMinute(timeZone, now), at: +now }, requestId);
    if ('issue' in result) {
      for (const entry of result.logs ?? []) await logEvent({ memberId: account.id, ...entry });
      return NextResponse.json({ issue: result.issue, plan: result.plan }, { status: result.status ?? 422, headers });
    }
    if (result.state === account.state) return NextResponse.json({ account, plan: result.plan, planKey: result.planKey, workout: result.workout }, { headers });
    if (!await saveState(account, revision, result.state, { requestId, fingerprint, action: action.type }, { logs: result.logs, version: result.version })) return conflict();
    return NextResponse.json({ account: { ...account, state: result.state, revision: revision + 1 }, plan: result.plan, review: result.review, pendingReview: result.pendingReview }, { headers });
  } catch (error) {
    if (error instanceof AccountStorageUnavailable) throw error;
    return NextResponse.json({ error: 'Chưa cập nhật được dữ liệu cá nhân. Hãy thử lại.' }, { status: 500, headers });
  }
};
export const POST = withAccountStorage(POSTHandler);
