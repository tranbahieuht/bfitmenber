import { NextResponse, type NextRequest } from 'next/server';
import { AccountStorageUnavailable } from './account-storage';

export function storageUnavailable() {
  return NextResponse.json({ error: 'Dịch vụ lưu dữ liệu tạm thời chưa sẵn sàng. Hãy thử lại sau.' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } });
}

export function withAccountStorage<A extends unknown[]>(handler: (request: NextRequest, ...context: A) => Promise<Response>) {
  return async (request: NextRequest, ...context: A) => {
    try { return await handler(request, ...context); }
    catch (error) {
      if (error instanceof AccountStorageUnavailable) return storageUnavailable();
      throw error;
    }
  };
}

export async function readJson(request: Request | Response, limit: number): Promise<{ value?: unknown; tooLarge?: true }> {
  if (Number(request.headers.get('content-length')) > limit) return { tooLarge: true };
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        void reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { value: JSON.parse(text) };
  } catch {
    return {};
  } finally {
    reader.releaseLock();
  }
}
