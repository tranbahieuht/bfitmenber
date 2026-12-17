import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { assignedMembers, canAccessMember } from '../../../../lib/server/admin-auth';
import { adminError, adminHeaders, guardAdmin } from '../../../../lib/server/admin-http';
import { readLogs } from '../../../../lib/server/audit';
import { withAccountStorage } from '../../../../lib/server/http';

export const runtime = 'nodejs';
const schema = z.object({
  member: z.uuid().optional(), source: z.enum(['MEMBER', 'BANA', 'ADMIN']).optional(),
  outcome: z.enum(['ok', 'rejected', 'error', 'pending', 'info']).optional(), before: z.coerce.number().int().positive().optional(),
  beforeId: z.uuid().optional(),
});

// Coaches only read entries for their assigned members; system-wide entries are owner-only.
const GETHandler = async (request: NextRequest) => {
  const admin = await guardAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const input = schema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!input.success) return adminError('Bộ lọc chưa hợp lệ.', 400);
  const { member, source, outcome, before, beforeId } = input.data;
  if (member && !await canAccessMember(admin, member)) return adminError('Không tìm thấy thành viên.', 404);
  const members = member ? undefined : await assignedMembers(admin);
  const logs = await readLogs({ memberId: member, source, outcome, before, beforeId, members, limit: 100 });
  return NextResponse.json({ logs }, { headers: adminHeaders });
};

export const GET = withAccountStorage(GETHandler);
