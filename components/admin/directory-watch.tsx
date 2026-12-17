'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { adminCall } from './admin-client';

// Returning through browser history can restore a server-rendered list from
// memory. Refresh if assignments, consent, account status or identity changed.
export function DirectoryWatch({ version, adminId }: { version: string; adminId: string }) {
  const router = useRouter();
  useEffect(() => {
    let disposed = false;
    let pending = false;
    async function check() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      const result = await adminCall<{ version: string; adminId: string }>('/api/admin/members?permissions=1', 'GET');
      pending = false;
      if (disposed || !result.data) return;
      if (result.data.adminId !== adminId) window.location.reload();
      else if (result.data.version !== version) router.refresh();
    }
    void check();
    const timer = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [adminId, router, version]);
  return null;
}
