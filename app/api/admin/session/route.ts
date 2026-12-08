import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizedOrigin } from '../../../../lib/server/accounts';
import { adminCookie, adminFromRequest, adminSessionSeconds, allowAdminAttempt, changeAdminPassword, endAdminSession, startAdminSession, verifyAdmin } from '../../../../lib/server/admin-auth';
import { adminError, adminHeaders } from '../../../../lib/server/admin-http';
import { logEvent } from '../../../../lib/server/audit';
import { readJson, withAccountStorage } from '../../../../lib/server/http';

export const runtime = 'nodejs';
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('login'), email: z.string().trim().min(1).max(254), password: z.string().min(1).max(128), code: z.string().regex(/^\d{6}$/).optional() }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('password'), current: z.string().min(1).max(128), next: z.string().min(12).max(128) }),
]);

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return adminError('Không thể xác minh nguồn yêu cầu.', 403);
  const body = await readJson(request, 2048);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return adminError('Kiểm tra thông tin đăng nhập đã nhập.', 400);
  const cookie = { httpOnly: true, sameSite: 'strict' as const, secure: (process.env.BFIT_APP_ORIGIN || request.nextUrl.origin).startsWith('https:'), path: '/' };
  const response = NextResponse.json({ ok: true }, { headers: adminHeaders });
  const token = request.cookies.get(adminCookie)?.value;
  if (input.data.action === 'logout') {
    await endAdminSession(token);
    response.cookies.set(adminCookie, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (input.data.action === 'password') {
    const admin = await adminFromRequest(request);
    if (!admin) return adminError('Hãy đăng nhập lại.', 401);
    if (!await allowAdminAttempt(admin.email)) return adminError('Hãy đợi ít phút trước khi thử lại.', 429);
    if (!await changeAdminPassword(admin, input.data.current, input.data.next)) return adminError('Mật khẩu hiện tại chưa đúng.', 403);
    await logEvent({ actor: admin.email, source: 'ADMIN', event: 'admin.password', outcome: 'ok', summary: 'Đổi mật khẩu quản trị và kết thúc các phiên.' });
    response.cookies.set(adminCookie, '', { ...cookie, maxAge: 0 });
    return response;
  }
  const { email, password, code } = input.data;
  if (!await allowAdminAttempt(email)) return adminError('Có quá nhiều lần thử. Hãy quay lại sau ít phút.', 429);
  const admin = await verifyAdmin(email, password, code);
  if (admin === 'mfa-required') return adminError('Nhập mã từ ứng dụng xác thực.', 428);
  if (!admin) {
    await logEvent({ actor: 'unknown', source: 'ADMIN', event: 'admin.login', outcome: 'rejected', summary: 'Đăng nhập quản trị không thành công.' });
    return adminError('Thông tin đăng nhập hoặc mã xác thực chưa đúng.', 401);
  }
  const session = await startAdminSession(admin);
  if (!session) return adminError('Thông tin đăng nhập đã thay đổi. Hãy thử lại.', 409);
  await endAdminSession(token);
  response.cookies.set(adminCookie, session, { ...cookie, maxAge: adminSessionSeconds });
  await logEvent({ actor: admin.email, source: 'ADMIN', event: 'admin.login', outcome: 'ok',
    summary: admin.method === 'totp' ? 'Đăng nhập quản trị với xác thực hai lớp.' : 'Đăng nhập quản trị bằng mật khẩu theo thiết lập của tài khoản.' });
  return response;
};

export const POST = withAccountStorage(POSTHandler);
