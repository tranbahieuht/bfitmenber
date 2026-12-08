import { after, NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { allowAuthAttempt, allowResetAttempt, authorizedOrigin, changeMemberEmail, cookieName, createMember, endSession, findAccount, issuePasswordReset, removeAccount, resetMemberPassword, sessionSeconds, startSession, verifyMember } from '../../../lib/server/accounts';
import { readJson, withAccountStorage } from '../../../lib/server/http';
import { resetMailConfig, sendResetMail } from '../../../lib/server/reset-mail';

export const runtime = 'nodejs';
const email = z.email().max(254).transform(email => email.toLowerCase());
const newPassword = z.string().min(12).max(128);
// Sign-in accepts an email or a username; registration still requires an email.
const identifier = z.string().trim().min(1).max(254).transform(value => value.toLowerCase());
const login = { email: identifier, password: z.string().min(1).max(128) };
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), ...login }),
  z.object({ action: z.literal('register'), email, password: newPassword, name: z.string().trim().min(1).max(40) }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('delete-account'), password: login.password }),
  z.object({ action: z.literal('change-email'), email, password: login.password }),
  z.object({ action: z.literal('forgot-password'), email }),
  z.object({ action: z.literal('reset-password'), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password: newPassword }),
]);

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403 });
  const body = await readJson(request, 4096);
  if (body.tooLarge) return NextResponse.json({ error: 'Yêu cầu quá dài.' }, { status: 413 });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: 'Kiểm tra tên đăng nhập hoặc email và mật khẩu. Mật khẩu mới cần ít nhất 12 ký tự.' }, { status: 400 });
  const input = parsed.data;
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  const cookie = { httpOnly: true, sameSite: 'lax' as const, secure: (process.env.BFIT_APP_ORIGIN || request.nextUrl.origin).startsWith('https:'), path: '/' };
  const previous = request.cookies.get(cookieName)?.value;
  if (input.action === 'forgot-password') {
    const config = resetMailConfig();
    if (!config) return NextResponse.json({ error: 'Gửi thư đặt lại mật khẩu chưa sẵn sàng.' }, { status: 503 });
    if (await allowResetAttempt('request', input.email)) {
      after(async () => {
        try {
          const token = await issuePasswordReset(input.email);
          if (token) await sendResetMail(config, input.email, token);
        } catch { console.error('BFit password reset could not be issued.'); }
      });
    }
    return NextResponse.json({ ok: true }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }
  if (input.action === 'reset-password') {
    if (!await allowResetAttempt('redeem', input.token)) return NextResponse.json({ error: 'Hãy đợi ít phút trước khi thử lại.' }, { status: 429 });
    if (!await resetMemberPassword(input.token, input.password)) {
      return NextResponse.json({ error: 'Liên kết đã hết hạn hoặc đã được sử dụng.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    response.cookies.set(cookieName, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (input.action === 'logout') {
    await endSession(previous);
    response.cookies.set(cookieName, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (input.action === 'change-email') {
    const account = await findAccount(previous);
    if (!account) return NextResponse.json({ error: 'Hãy đăng nhập lại để xác nhận.' }, { status: 401 });
    if (!await allowAuthAttempt(account.email)) return NextResponse.json({ error: 'Hãy đợi ít phút trước khi thử lại.' }, { status: 429 });
    if ((await verifyMember(account.email, input.password))?.id !== account.id) return NextResponse.json({ error: 'Mật khẩu chưa đúng.' }, { status: 403 });
    if (input.email === account.email) return response;
    if (!await changeMemberEmail(account.id, input.email)) return NextResponse.json({ error: 'Email này không dùng được.' }, { status: 409 });
    return response;
  }
  if (input.action === 'delete-account') {
    const account = await findAccount(previous);
    if (!account || !previous) return NextResponse.json({ error: 'Hãy đăng nhập lại để xác nhận.' }, { status: 401 });
    if (!await allowAuthAttempt(account.email)) return NextResponse.json({ error: 'Hãy đợi ít phút trước khi thử lại.' }, { status: 429 });
    const verified = await verifyMember(account.email, input.password);
    if (verified?.id !== account.id) {
      return NextResponse.json({ error: 'Mật khẩu chưa đúng.' }, { status: 403 });
    }
    if (!await removeAccount(account, previous, verified.verifier)) return NextResponse.json({ error: 'Phiên đăng nhập đã đổi. Hãy thử lại.' }, { status: 409 });
    response.cookies.set(cookieName, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (!await allowAuthAttempt(input.email)) return NextResponse.json({ error: 'Có quá nhiều lần thử. Vui lòng quay lại sau ít phút.' }, { status: 429 });
  const member = input.action === 'register'
    ? await createMember(input.email, input.password, input.name)
    : await verifyMember(input.email, input.password);
  if (!member) return NextResponse.json({ error: input.action === 'register' ? 'Không thể tạo tài khoản bằng email này.' : 'Tên đăng nhập, email hoặc mật khẩu chưa đúng.' }, { status: input.action === 'register' ? 409 : 401 });
  const token = await startSession(member);
  if (!token) return NextResponse.json({ error: 'Thông tin đăng nhập đã thay đổi. Hãy thử lại.' }, { status: 409 });
  await endSession(previous);
  response.cookies.set(cookieName, token, { ...cookie, maxAge: sessionSeconds });
  return response;
}
export const POST = withAccountStorage(POSTHandler);
