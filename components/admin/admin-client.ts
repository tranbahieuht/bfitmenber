'use client';

export interface AdminResult<T> { data?: T; error?: string; details?: string[]; status: number; body?: Record<string, unknown> }

export async function adminCall<T = Record<string, unknown>>(path: string, method: 'POST' | 'PATCH' | 'GET', body?: object): Promise<AdminResult<T>> {
  try {
    const response = await fetch(path, {
      method, cache: 'no-store', signal: AbortSignal.timeout(30_000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    // An expired session returns to sign-in; a failed sign-in itself stays on the form with its message.
    if (response.status === 401 && path !== '/api/admin/session') window.location.assign(new URL('/admin/login', window.location.origin));
    return response.ok ? { data, status: response.status } : { error: data.error ?? 'Chưa thực hiện được.', details: data.details, status: response.status, body: data };
  } catch {
    return { error: 'Không kết nối được máy chủ. Kiểm tra mạng và thử lại.', status: 0 };
  }
}

export function formatTime(at?: number) {
  return at ? new Date(at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '—';
}

export function formatJoinDate(at: number) {
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' }).format(at);
}
