import { NextResponse, type NextRequest } from 'next/server';
import { authorizedOrigin, limit } from './accounts';
import { adminFromRequest, canAccessMember, type Admin } from './admin-auth';

export const adminHeaders = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export function adminError(error: string, status: number, extra: object = {}) {
  return NextResponse.json({ error, ...extra }, { status, headers: adminHeaders });
}

// Every admin API call is authenticated, origin-checked and rate limited on the server.
export async function guardAdmin(request: NextRequest, options: { owner?: boolean; member?: string } = {}): Promise<Admin | NextResponse> {
  if (request.method !== 'GET' && !authorizedOrigin(request)) return adminError('Không thể xác minh nguồn yêu cầu.', 403);
  const admin = await adminFromRequest(request);
  if (!admin) return adminError('Phiên quản trị đã kết thúc. Hãy đăng nhập lại.', 401);
  if (!await limit(`admin-api:${admin.id}`, 240, 60_000)) return adminError('Có quá nhiều thao tác. Hãy thử lại sau một phút.', 429);
  if (options.owner && admin.role !== 'owner') return adminError('Chỉ quản trị viên chính được thực hiện thao tác này.', 403);
  if (options.member && !await canAccessMember(admin, options.member)) return adminError('Không tìm thấy thành viên.', 404);
  return admin;
}
