import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedOrigin, cookieName, findAccount, saveState } from '../../../lib/server/accounts';
import { memberSchema } from '../../../lib/server/member-schema';
import { readJson } from '../../../lib/server/http';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const payload = z.object({ accountId: z.uuid(), revision: z.number().int().nonnegative(), state: memberSchema });

export function GET(request: NextRequest) {
  return NextResponse.json({ account: findAccount(request.cookies.get(cookieName)?.value) ?? null }, { headers });
}

export async function PUT(request: NextRequest) {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const token = request.cookies.get(cookieName)?.value;
  const account = findAccount(token);
  if (!account) return NextResponse.json({ error: 'Phiên đã kết thúc. Hãy đăng nhập lại.' }, { status: 401, headers });
  const body = await readJson(request, 5_000_000);
  if (body.tooLarge) return NextResponse.json({ error: 'Dữ liệu tài khoản vượt giới hạn lưu trữ.' }, { status: 413, headers });
  const parsed = payload.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: 'Không thể lưu dữ liệu này. Hãy kiểm tra lịch và thử lại.' }, { status: 400, headers });
  const { accountId, revision, state } = parsed.data;
  if (accountId !== account.id) return NextResponse.json({ error: 'Tài khoản đã thay đổi. Hãy tải lại phiên.' }, { status: 403, headers });
  if (!saveState(account, revision, state)) {
    return NextResponse.json({ error: 'Dữ liệu đã thay đổi ở phiên khác. Hãy thử lại trên lịch mới nhất.', account: findAccount(token) ?? null }, { status: 409, headers });
  }
  return NextResponse.json({ account: { ...account, state, revision: revision + 1 } }, { headers });
}
