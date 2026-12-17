import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminError, adminHeaders, guardAdmin } from '../../../../lib/server/admin-http';
import { createManagedMember, directoryVersion, listMembers } from '../../../../lib/server/admin-service';
import { readJson, withAccountStorage } from '../../../../lib/server/http';
import { usernamePattern } from '../../../../lib/server/identity';

export const runtime = 'nodejs';
const optionalText = z.string().trim().max(220).optional().transform(value => value || undefined);
const schema = z.object({
  email: z.email().max(254).transform(value => value.toLowerCase()).optional(),
  username: z.string().trim().toLowerCase().regex(usernamePattern).optional(),
  name: z.string().trim().min(1).max(40),
  password: z.string().min(12).max(128).optional(),
  goal: optionalText, occupation: optionalText, limits: optionalText,
  heightCm: z.number().min(100).max(250).optional(), weightKg: z.number().min(25).max(350).multipleOf(0.1).optional(),
}).refine(value => value.email || value.username);

const GETHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const members = await listMembers(admin);
  return NextResponse.json(request.nextUrl.searchParams.get('permissions') === '1'
    ? { version: directoryVersion(admin, members), adminId: admin.id } : { members }, { headers: adminHeaders });
};

const POSTHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request, 4096);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return adminError(input.error?.issues.some(issue => issue.path[0] === 'password')
    ? 'Mật khẩu ban đầu cần từ 12 đến 128 ký tự.'
    : 'Cần email hoặc tên đăng nhập (3–32 ký tự a–z, 0–9, . _ -), tên hiển thị và các chỉ số hợp lệ.', 400);
  const { password, ...member } = input.data;
  const created = await createManagedMember(admin, member, password);
  if (!created) return adminError('Email hoặc tên đăng nhập này đã có tài khoản.', 409);
  return NextResponse.json(created, { status: 201, headers: adminHeaders });
};

export const GET = withAccountStorage(GETHandler);
export const POST = withAccountStorage(POSTHandler);
