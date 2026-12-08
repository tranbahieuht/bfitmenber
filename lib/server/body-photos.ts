import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { bodyWeek, type PhotoAngle } from '../body';
import { accountRows } from './account-storage';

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

// Accepts baseline or progressive JPEG only and removes EXIF, XMP, ICC and comments,
// which can include GPS position or device details.
export function sanitizeJpeg(input: Uint8Array): { bytes: Buffer; width: number; height: number } | undefined {
  const data = Buffer.from(input);
  if (data.length < 128 || data.length > maxPhotoBytes || data[0] !== 0xff || data[1] !== 0xd8) return undefined;
  const parts: Buffer[] = [data.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return undefined;
    const marker = data[offset + 1];
    if (marker === 0xff) { offset++; continue; }
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > data.length) return undefined;
    const segment = data.subarray(offset, offset + 2 + length);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      height = data.readUInt16BE(offset + 5);
      width = data.readUInt16BE(offset + 7);
    }
    if (marker === 0xda) {
      parts.push(data.subarray(offset));
      break;
    }
    const metadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!metadata) parts.push(segment);
    offset += 2 + length;
  }
  const bytes = Buffer.concat(parts);
  const end = bytes.lastIndexOf(Buffer.from([0xff, 0xd9]));
  if (!width || !height || width > 4096 || height > 4096 || width < 64 || height < 64 || end < bytes.length - 64) return undefined;
  return { bytes, width, height };
}

export interface PhotoRow { id: string; week: string; angle: PhotoAngle; at: number; size: number }

export async function storePhoto(memberId: string, angle: PhotoAngle, bytes: Buffer, at = Date.now()) {
  const week = bodyWeek(new Date(at));
  const id = randomUUID();
  // Replacing a photo only changes this week's photo at this angle; earlier weeks stay intact.
  await accountRows(`INSERT INTO bfit_member.body_photos (id, member_id, week, angle, at, size, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(member_id, week, angle) DO UPDATE SET id = excluded.id, at = excluded.at, size = excluded.size, bytes = excluded.bytes`,
  [id, memberId, week, angle, at, bytes.length, bytes]);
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

export async function readPhoto(id: string) {
  const [row] = await accountRows<{ member_id: string; bytes: Uint8Array }>(
    'SELECT member_id, bytes FROM bfit_member.body_photos WHERE id = $1', [id]);
  return row ? { memberId: row.member_id, bytes: Buffer.from(row.bytes) } : undefined;
}

export async function deletePhoto(memberId: string, id: string) {
  const rows = await accountRows('DELETE FROM bfit_member.body_photos WHERE id = $1 AND member_id = $2 RETURNING id', [id, memberId]);
  return rows.length > 0;
}
