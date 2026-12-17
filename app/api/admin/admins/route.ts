import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { canAccessMember, createAdmin, listAdmins, setAdminStatus, setAssignment } from '../../../../lib/server/admin-auth';
import { adminError, adminHeaders, guardAdmin } from '../../../../lib/server/admin-http';
import { logEvent } from '../../../../lib/server/audit';
import { readJson, withAccountStorage } from '../../../../lib/server/http';

export const runtime = 'nodejs';
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), email: z.email().max(254).transform(value => value.toLowerCase()) }),
  z.object({ action: z.literal('status'), id: z.uuid(), status: z.enum(['active', 'disabled']) }),
  z.object({ action: z.literal('assign'), adminId: z.uuid(), memberId: z.uuid(), assigned: z.boolean() }),
]);

// Owner-only management of coach accounts and member assignments.
const POSTHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request, { owner: true });
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request, 2048);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return adminError('Kiểm tra thông tin đã nhập.', 400);
  const action = input.data;
  if (action.action === 'create') {
    // A one-time temporary password and MFA secret are shown once to the owner, who
    // hands them to the coach privately. The coach changes the password after sign-in.
    const password = randomBytes(15).toString('base64url');
    const created = await createAdmin(action.email, password, 'coach');
    if (!created) return adminError('Email này đã được dùng.', 409);
    await logEvent({ actor: admin.email, source: 'ADMIN', event: 'admin.create', outcome: 'ok', summary: `Tạo tài khoản người phụ trách ${action.email}.` });
    return NextResponse.json({ id: created.id, password, secret: created.secret, uri: created.uri }, { headers: adminHeaders });
  }
  if (action.action === 'status') {
    if (!await setAdminStatus(action.id, action.status)) return adminError('Không thể đổi trạng thái tài khoản này.', 409);
    await logEvent({ actor: admin.email, source: 'ADMIN', event: 'admin.status', outcome: 'ok', summary: `Đổi trạng thái người phụ trách sang ${action.status}.` });
    return NextResponse.json({ ok: true }, { headers: adminHeaders });
  }
  if (!await canAccessMember(admin, action.memberId)) return adminError('Không tìm thấy thành viên.', 404);
  const coach = (await listAdmins()).find(item => item.id === action.adminId && item.role === 'coach');
  if (!coach || action.assigned && coach.status !== 'active') return adminError('Hãy chọn người phụ trách đang hoạt động.', 409);
  await setAssignment(action.adminId, action.memberId, action.assigned);
  await logEvent({ memberId: action.memberId, actor: admin.email, source: 'ADMIN', event: 'admin.assign', outcome: 'ok',
    summary: action.assigned ? 'Phân công người phụ trách.' : 'Bỏ phân công người phụ trách.' });
  return NextResponse.json({ ok: true }, { headers: adminHeaders });
};

export const POST = withAccountStorage(POSTHandler);
