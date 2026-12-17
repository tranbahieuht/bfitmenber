import { NextRequest, NextResponse } from 'next/server';
import { cookieName, findAccount, limit } from '../../../../lib/server/accounts';
import { accountRows } from '../../../../lib/server/account-storage';
import { adminFromRequest, canAccessMember } from '../../../../lib/server/admin-auth';
import { logEvent } from '../../../../lib/server/audit';
import { photoOwner, readPhoto, validPhotoSignature } from '../../../../lib/server/body-photos';
import { withAccountStorage } from '../../../../lib/server/http';

export const runtime = 'nodejs';
const missing = () => new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

async function photoConsent(memberId: string) {
  const [row] = await accountRows<{ state: string }>(`SELECT state FROM bfit_member.members WHERE id = $1
    AND NOT EXISTS (SELECT 1 FROM bfit_member.member_access WHERE member_id = $1 AND status = 'locked')`, [memberId]);
  return Boolean(row && JSON.parse(row.state).body?.profile?.sharePhotos);
}

// Serves a private body photo. A request needs both a valid short-lived signature and
// the owner's session, or an admin session with access to the member and their consent.
const GETHandler = async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const id = params.get('id') ?? '';
  const signature = params.get('sig') ?? '';
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[\w-]{43}$/.test(signature)) return missing();
  const member = await findAccount(request.cookies.get(cookieName)?.value);
  let admin: Awaited<ReturnType<typeof adminFromRequest>>;
  if (!member) admin = await adminFromRequest(request);
  if (!member && !admin) return missing();
  if (!await limit(`photo:get:${member ? 'member' : 'admin'}:${member?.id ?? admin?.id}`, 160, 60_000) ||
      !await validPhotoSignature(id, Number(params.get('exp')), signature)) return missing();
  const owner = await photoOwner(id);
  if (!owner) return missing();
  let allowed = member?.id === owner;
  if (!allowed) {
    admin ??= await adminFromRequest(request);
    allowed = Boolean(admin && await canAccessMember(admin, owner) && await photoConsent(owner));
    if (admin) {
      await logEvent({ memberId: owner, actor: admin.email, source: 'ADMIN', event: 'access.photo', outcome: allowed ? 'ok' : 'rejected',
        summary: allowed ? 'Người phụ trách xem ảnh body đã được chia sẻ.' : 'Từ chối truy cập ảnh body.' });
    }
  }
  if (!allowed) return missing();
  const bytes = await readPhoto(id, owner);
  if (!bytes) return missing();
  return new NextResponse(new Uint8Array(bytes), { headers: {
    'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
  } });
};

export const GET = withAccountStorage(GETHandler);
