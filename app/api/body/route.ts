import { NextRequest, NextResponse } from 'next/server';
import { angles, type PhotoAngle } from '../../../lib/body';
import { authorizedOrigin, cookieName, findAccount, limit } from '../../../lib/server/accounts';
import { deletePhoto, maxPhotoBytes, photoTimeline, sanitizeJpeg, storePhoto } from '../../../lib/server/body-photos';
import { withAccountStorage } from '../../../lib/server/http';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
const uploadLimit = maxPhotoBytes + 16_000;

async function boundedForm(request: NextRequest) {
  const contentType = request.headers.get('content-type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;') || !request.body) return {};
  if (Number(request.headers.get('content-length')) > uploadLimit) return { tooLarge: true };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > uploadLimit) {
        void reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks, size));
    return { form: await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData() };
  } catch { return {}; }
  finally { reader.releaseLock(); }
}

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
  if (!await limit(`photo:${account.id}`, 20, 10 * 60_000)) return NextResponse.json({ error: 'Hãy thử lại sau ít phút.' }, { status: 429, headers });
  const { form, tooLarge } = await boundedForm(request);
  if (tooLarge) return NextResponse.json({ error: 'Ảnh quá lớn. Hãy chọn ảnh khác.' }, { status: 413, headers });
  if (!form) return NextResponse.json({ error: 'Không đọc được ảnh.' }, { status: 400, headers });
  const angle = form.get('angle');
  const file = form.get('photo');
  if (!angles.includes(angle as PhotoAngle) || !(file instanceof Blob) || file.size > maxPhotoBytes || file.type !== 'image/jpeg') {
    return NextResponse.json({ error: 'Chọn ảnh JPEG dưới 2 MB cho mặt trước hoặc mặt sau.' }, { status: 400, headers });
  }
  const clean = await sanitizeJpeg(new Uint8Array(await file.arrayBuffer()));
  if (!clean) return NextResponse.json({ error: 'Ảnh không hợp lệ. Hãy chụp hoặc chọn lại.' }, { status: 400, headers });
  await storePhoto(account.id, angle as PhotoAngle, clean.bytes);
  return NextResponse.json({ photos: await photoTimeline(account.id) }, { headers });
};

const DELETEHandler = async (request: NextRequest) => {
  if (!authorizedOrigin(request)) return NextResponse.json({ error: 'Không thể xác minh nguồn yêu cầu.' }, { status: 403, headers });
  const account = await member(request);
  if (!account) return NextResponse.json({ error: 'Hãy đăng nhập lại.' }, { status: 401, headers });
  const id = request.nextUrl.searchParams.get('id') ?? '';
  if (!/^[0-9a-f-]{36}$/.test(id) || !await deletePhoto(account.id, id)) return NextResponse.json({ error: 'Không tìm thấy ảnh.' }, { status: 404, headers });
  return NextResponse.json({ photos: await photoTimeline(account.id) }, { headers });
};

export const GET = withAccountStorage(GETHandler);
export const POST = withAccountStorage(POSTHandler);
export const DELETE = withAccountStorage(DELETEHandler);
