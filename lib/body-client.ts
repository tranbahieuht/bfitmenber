'use client';

import type { PhotoAngle } from './body';

export interface TimelinePhoto { id: string; week: string; angle: PhotoAngle; at: number; size: number; url: string }

async function request(input: RequestInfo, init?: RequestInit): Promise<{ photos?: TimelinePhoto[]; error?: string }> {
  try {
    const response = await fetch(input, { cache: 'no-store', ...init, signal: AbortSignal.timeout(30_000) });
    const data = await response.json().catch(() => ({}));
    return response.ok ? data : { error: data.error ?? 'Chưa thực hiện được. Hãy thử lại.' };
  } catch {
    return { error: 'Không kết nối được. Kiểm tra mạng và thử lại.' };
  }
}

export function loadPhotos() {
  return request('/api/body');
}

export function removePhoto(id: string) {
  return request(`/api/body?id=${id}`, { method: 'DELETE' });
}

export async function uploadPhoto(angle: PhotoAngle, file: File) {
  let blob: Blob;
  try { blob = await compressPhoto(file); } catch { return { error: 'Không đọc được ảnh này. Hãy chọn ảnh JPEG hoặc chụp lại.' }; }
  const form = new FormData();
  form.set('angle', angle);
  form.set('photo', blob, `${angle}.jpg`);
  return request('/api/body', { method: 'POST', body: form });
}

// Resizes in the browser and re-encodes as JPEG, which also drops camera metadata.
// The long side is capped at 1600 px, enough detail for side-by-side comparison.
export async function compressPhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Not an image');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(64, Math.round(bitmap.width * scale));
  canvas.height = Math.max(64, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.84, 0.74, 0.62]) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= 1_800_000) return blob;
  }
  throw new Error('Too large');
}

export async function changeEmail(email: string, password: string) {
  try {
    const response = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'change-email', email, password }), signal: AbortSignal.timeout(15_000) });
    return response.ok ? undefined : ((await response.json()).error as string ?? 'Chưa đổi được email.');
  } catch { return 'Không kết nối được. Hãy thử lại.'; }
}
