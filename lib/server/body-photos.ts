import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { bodyWeek, type PhotoAngle } from '../body';
import { accountRows, accountTransaction } from './account-storage';
import { writeLog } from './audit';

export const maxPhotoBytes = 2_000_000;
export const photoLinkSeconds = 300;

let mediaKey: Promise<Buffer> | undefined;

async function loadKey() {
  const configured = process.env.BFIT_MEDIA_SECRET;
  if (configured && configured.length >= 32) return Buffer.from(configured);
  await accountRows('INSERT INTO bfit_member.app_keys (name, value) VALUES ($1,$2) ON CONFLICT(name) DO NOTHING',
    ['media-signing', randomBytes(32).toString('base64url')]);
  const [row] = await accountRows<{ value: string }>('SELECT value FROM bfit_member.app_keys WHERE name = $1', ['media-signing']);
  return Buffer.from(row.value);
}

// The signing key is generated once and stored server-side, so every serverless
// instance signs and verifies with the same key without extra configuration.
// Concurrent callers share one lookup; a failed lookup is retried on the next call.
function signingKey() {
  mediaKey ??= loadKey().catch(error => { mediaKey = undefined; throw error; });
  return mediaKey;
}

function mac(key: Buffer, id: string, expires: number) {
  return createHmac('sha256', key).update(`${id}.${expires}`).digest('base64url');
}

export async function signedPhotoUrl(id: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + photoLinkSeconds;
  return `/api/body/photo?id=${id}&exp=${expires}&sig=${mac(await signingKey(), id, expires)}`;
}

export async function validPhotoSignature(id: string, expires: number, signature: string, now = Date.now()) {
  if (!Number.isInteger(expires) || expires * 1000 < now || expires * 1000 > now + (photoLinkSeconds + 5) * 1000) return false;
  const expected = Buffer.from(mac(await signingKey(), id, expires));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Decode a bounded image and write new JPEG bytes so no metadata or trailing input survives.
export async function sanitizeJpeg(input: Uint8Array) {
  if (input.length < 128 || input.length > maxPhotoBytes || input[0] !== 0xff || input[1] !== 0xd8) return undefined;
  try {
    const image = sharp(input, { failOn: 'warning', limitInputPixels: 4096 ** 2, sequentialRead: true });
    const { format, width, height } = await image.metadata();
    if (format !== 'jpeg' || width < 64 || height < 64 || width > 4096 || height > 4096) return undefined;
    const { data, info } = await image.autoOrient().resize({
      width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true,
    }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
    return data.length <= maxPhotoBytes ? { bytes: data, width: info.width, height: info.height } : undefined;
  } catch { return undefined; }
}

export interface PhotoRow { id: string; week: string; angle: PhotoAngle; at: number; size: number }

export async function storePhoto(memberId: string, angle: PhotoAngle, bytes: Buffer, at = Date.now()) {
  const week = bodyWeek(new Date(at));
  const id = randomUUID();
  // Replacing a photo only changes this week's photo at this angle; earlier weeks stay intact.
  await accountTransaction(async query => {
    await query(`INSERT INTO bfit_member.body_photos (id, member_id, week, angle, at, size, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(member_id, week, angle) DO UPDATE SET id = excluded.id, at = excluded.at, size = excluded.size, bytes = excluded.bytes`,
    [id, memberId, week, angle, at, bytes.length, bytes]);
    await writeLog(query, { memberId, actor: 'member', source: 'MEMBER', event: 'body.photo', outcome: 'ok',
      summary: `Cập nhật ảnh ${angle === 'front' ? 'mặt trước' : 'mặt sau'} tuần ${week}.` });
  });
  return { id, week, angle, at, size: bytes.length };
}

export async function listPhotos(memberId: string): Promise<PhotoRow[]> {
  const rows = await accountRows<{ id: string; week: string; angle: PhotoAngle; at: number | string; size: number | string }>(
    'SELECT id, week, angle, at, size FROM bfit_member.body_photos WHERE member_id = $1 ORDER BY week DESC, angle', [memberId]);
  return rows.map(row => ({ ...row, at: Number(row.at), size: Number(row.size) }));
}

export async function photoTimeline(memberId: string) {
  const photos = await listPhotos(memberId);
  return Promise.all(photos.map(async photo => ({ ...photo, url: await signedPhotoUrl(photo.id) })));
}

export async function photoOwner(id: string) {
  const [row] = await accountRows<{ member_id: string }>('SELECT member_id FROM bfit_member.body_photos WHERE id = $1', [id]);
  return row?.member_id;
}

export async function readPhoto(id: string, memberId: string) {
  const [row] = await accountRows<{ bytes: Uint8Array }>('SELECT bytes FROM bfit_member.body_photos WHERE id = $1 AND member_id = $2', [id, memberId]);
  return row?.bytes;
}

export async function deletePhoto(memberId: string, id: string) {
  return accountTransaction(async query => {
    const removed = await query('DELETE FROM bfit_member.body_photos WHERE id = $1 AND member_id = $2 RETURNING id', [id, memberId]);
    if (!removed.length) return false;
    await writeLog(query, { memberId, actor: 'member', source: 'MEMBER', event: 'body.photo.delete', outcome: 'ok', summary: 'Thành viên đã xóa một ảnh body.' });
    return true;
  });
}
