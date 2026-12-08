import { NextRequest, NextResponse } from 'next/server';
import { angles, type PhotoAngle } from '../../../lib/body';
import { authorizedOrigin, cookieName, findAccount, limit } from '../../../lib/server/accounts';
import { logEvent } from '../../../lib/server/audit';
import { deletePhoto, maxPhotoBytes, photoTimeline, sanitizeJpeg, storePhoto } from '../../../lib/server/body-photos';
import { withAccountStorage } from '../../../lib/server/http';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };

async function member(request: NextRequest) {
  return findAccount(request.cookies.get(cookieName)?.value);
}

const GETHandler = async (request: NextRequest) => {
  const account = await member(request);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập để xem ảnh của bạn.' }, { status: 401, headers });
  return NextResponse.json({ photos: await photoTimeline(account.id) }, { headers });
};

const POSTHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const account = await member(request);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập để tải ảnh.' }, { status: 401, headers });
  if (Number(request.headers.get('content-length') ?? maxPhotoBytes * 2) > maxPhotoBytes + 64_000) {
    return NextResponse.json({ error: 'Ảnh quá lớn. Hãy chọn ảnh khác.' }, { status: 413, headers });
  }
  if (!await limit(`photo:${account.id}`, 20, 10 * 60_000)) return NextResponse.json({ error: 'Hãy thử lại sau ít phút.' }, { status: 429, headers });
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: 'Không đọc được ảnh.' }, { status: 400, headers }); }
  const angle = form.get('angle');
  const file = form.get('photo');
  if (!angles.includes(angle as PhotoAngle) || !(file instanceof Blob) || file.size > maxPhotoBytes || file.type !== 'image/jpeg') {
    return NextResponse.json({ error: 'Chọn ảnh JPEG dưới 2 MB cho mặt trước hoặc mặt sau.' }, { status: 400, headers });
  }
  const clean = sanitizeJpeg(new Uint8Array(await file.arrayBuffer()));
  if (!clean) return NextResponse.json({ error: 'Ảnh không hợp lệ. Hãy chụp hoặc chọn lại.' }, { status: 400, headers });
  const stored = await storePhoto(account.id, angle as PhotoAngle, clean.bytes);
  await logEvent({ memberId: account.id, actor: 'member', source: 'MEMBER', event: 'body.photo', outcome: 'ok',
    summary: `Cập nhật ảnh ${angle === 'front' ? 'mặt trước' : 'mặt sau'} tuần ${stored.week}.` });
  return NextResponse.json({ photos: await photoTimeline(account.id) }, { headers });
};

const DELETEHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const account = await member(request);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập lại.' }, { status: 401, headers });
  const id = request.nextUrl.searchParams.get('id') ?? '';
  if (!/^[0-9a-f-]{36}$/.test(id) || !await deletePhoto(account.id, id)) return NextResponse.json({ error: 'Không tìm thấy ảnh.' }, { status: 404, headers });
  await logEvent({ memberId: account.id, actor: 'member', source: 'MEMBER', event: 'body.photo.delete', outcome: 'ok', summary: 'Thành viên đã xóa một ảnh body.' });
  return NextResponse.json({ photos: await photoTimeline(account.id) }, { headers });
};

export const GET = withAccountStorage(GETHandler);
export const POST = withAccountStorage(POSTHandler);
export const DELETE = withAccountStorage(DELETEHandler);
