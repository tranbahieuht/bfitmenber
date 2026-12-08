import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminError, adminHeaders, guardAdmin } from '../../../../lib/server/admin-http';
import { createInvitedMember, listMembers } from '../../../../lib/server/admin-service';
import { readJson, withAccountStorage } from '../../../../lib/server/http';
import { usernamePattern } from '../../../../lib/server/identity';

export const runtime = 'nodejs';
const optionalText = z.string().trim().max(220).optional().transform(value => value || undefined);
const schema = z.object({
  email: z.email().max(254).transform(value => value.toLowerCase()).optional(),
  username: z.string().trim().toLowerCase().regex(usernamePattern).optional(),
  name: z.string().trim().min(1).max(40),
  goal: optionalText, occupation: optionalText, limits: optionalText,
  heightCm: z.number().min(100).max(250).optional(), weightKg: z.number().min(25).max(350).multipleOf(0.1).optional(),
}).refine(value => value.email || value.username);

const GETHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request);
  if (admin instanceof NextResponse) return admin;
  return NextResponse.json({ members: await listMembers(admin) }, { headers: adminHeaders });
};

const POSTHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await readJson(request, 4096);
  const input = schema.safeParse(body.value);
  if (body.tooLarge || !input.success) return adminError('Cần email hoặc tên đăng nhập (3–32 ký tự a–z, 0–9, . _ -), tên hiển thị và các chỉ số hợp lệ.', 400);
  const created = await createInvitedMember(admin, input.data);
  if (!created) return adminError('Email hoặc tên đăng nhập này đã có tài khoản.', 409);
  return NextResponse.json(created, { status: 201, headers: adminHeaders });
};

export const GET = withAccountStorage(GETHandler);
export const POST = withAccountStorage(POSTHandler);
