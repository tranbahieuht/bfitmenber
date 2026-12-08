import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { allowAuthAttempt, authorizedOrigin, cookieName, createMember, endSession, findAccount, removeAccount, sessionSeconds, startSession, verifyMember } from '../../../lib/server/accounts';
import { readJson, withAccountStorage } from '../../../lib/server/http';

export const runtime = 'nodejs';
const login = { email: z.email().max(254).transform(email => email.toLowerCase()), password: z.string().min(1).max(128) };
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), ...login }),
  z.object({ action: z.literal('register'), ...login, password: z.string().min(12).max(128), name: z.string().trim().min(1).max(40) }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('delete-account'), password: login.password }),
]);

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403 });
  const body = await readJson(request, 4096);
  if (body.tooLarge) return NextResponse.json({ error: 'Yêu cầu quá dài.' }, { status: 413 });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: 'Kiểm tra email và mật khẩu. Mật khẩu mới cần ít nhất 12 ký tự.' }, { status: 400 });
  const input = parsed.data;
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  const cookie = { httpOnly: true, sameSite: 'lax' as const, secure: (process.env.BFIT_APP_ORIGIN || request.nextUrl.origin).startsWith('https:'), path: '/' };
  const previous = request.cookies.get(cookieName)?.value;
  if (input.action === 'logout') {
    await endSession(previous);
    response.cookies.set(cookieName, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (input.action === 'delete-account') {
    const account = await findAccount(previous);
    if (!account || !previous) return NextResponse.json({ error: 'Hãy đăng nhập lại để xác nhận.' }, { status: 401 });
    if (!await allowAuthAttempt(account.email)) return NextResponse.json({ error: 'Hãy đợi ít phút trước khi thử lại.' }, { status: 429 });
    if (await verifyMember(account.email, input.password) !== account.id) {
      return NextResponse.json({ error: 'Mật khẩu chưa đúng.' }, { status: 403 });
    }
    if (!await removeAccount(account, previous)) return NextResponse.json({ error: 'Phiên đăng nhập đã đổi. Hãy thử lại.' }, { status: 409 });
    response.cookies.set(cookieName, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (!await allowAuthAttempt(input.email)) return NextResponse.json({ error: 'Có quá nhiều lần thử. Vui lòng quay lại sau ít phút.' }, { status: 429 });
  const id = input.action === 'register'
    ? await createMember(input.email, input.password, input.name)
    : await verifyMember(input.email, input.password);
  if (!id) return NextResponse.json({ error: input.action === 'register' ? 'Không thể tạo tài khoản bằng email này.' : 'Email hoặc mật khẩu chưa đúng.' }, { status: input.action === 'register' ? 409 : 401 });
  await endSession(previous);
  response.cookies.set(cookieName, await startSession(id), { ...cookie, maxAge: sessionSeconds });
  return response;
}
export const POST = withAccountStorage(POSTHandler);
