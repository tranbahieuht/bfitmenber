import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { planFor } from '../../../lib/member-data';
import { localDay } from '../../../lib/plan';
import { authorizedOrigin, cookieName, findAccount } from '../../../lib/server/accounts';
import { serverBana } from '../../../lib/server/bana-service';
import { dateSchema } from '../../../lib/server/member-schema';
import { readJson } from '../../../lib/server/http';

export const runtime = 'nodejs';
const schema = z.object({ accountId: z.uuid(), day: dateSchema, message: z.string().trim().min(1).max(500) });
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const account = findAccount(request.cookies.get(cookieName)?.value);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập để dùng BANA với lịch cá nhân.' }, { status: 401, headers });
  const body = await readJson(request, 5000);
  if (body.tooLarge) return NextResponse.json({ error: 'Tin nhắn quá dài.' }, { status: 413, headers });
  const input = schema.safeParse(body.value);
  if (!input.success) return NextResponse.json({ error: 'Kiểm tra ngày và nội dung tin nhắn.' }, { status: 400, headers });
  if (input.data.accountId !== account.id) return NextResponse.json({ error: 'Tài khoản đã thay đổi. Hãy tải lại phiên.' }, { status: 403, headers });
  try {
    const result = await serverBana.reply({
      ...input.data, plan: planFor(account.state, input.data.day, localDay()), protectedTime: account.state.protectedTime,
    }, request.signal);
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ error: 'BANA chưa thể phản hồi. Bạn có thể thử lại.' }, { status: 502, headers });
  }
}
