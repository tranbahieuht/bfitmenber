'use client';

import { Activity, Bot, ClipboardList, LayoutDashboard, LogOut, ScrollText, Settings, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, Fragment, useState, type ReactNode } from 'react';
import { Button } from '../ui';
import { adminCall } from './admin-client';
import styles from './admin.module.css';

const groups = [
  { label: 'Vận hành', links: [
    { href: '/admin', title: 'Tổng quan', icon: LayoutDashboard },
    { href: '/admin/members', title: 'Thành viên', icon: Users },
    { href: '/admin/programs', title: 'Chương trình', icon: ClipboardList },
    { href: '/admin/progress', title: 'Tiến trình', icon: Activity },
  ] },
  { label: 'Hệ thống', links: [
    { href: '/admin/bana', title: 'BANA Monitoring', icon: Bot },
    { href: '/admin/logs', title: 'Nhật ký hệ thống', icon: ScrollText },
    { href: '/admin/settings', title: 'Cài đặt', icon: Settings },
  ] },
];

// Search text may contain an email. Keep it only in the signed-in layout, out
// of browser storage, URLs and server request logs.
export const DirectorySearch = createContext<[string, (value: string) => void]>(['', () => {}]);

export function AdminShell({ email, role, children }: { email: string; role: string; children: ReactNode }) {
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  const search = useState('');
  return <div className={styles.shell}>
    <aside className={styles.sidebar}>
      <div className={styles.brand}><span aria-hidden="true">B</span><div><strong>BFit Admin</strong><small>BANANA GROUP</small></div></div>
      <nav className={styles.nav} aria-label="Quản trị">
        {groups.map(group => <Fragment key={group.label}>
          <p className={styles.navLabel} aria-hidden="true">{group.label}</p>
          {group.links.map(({ href, title, icon: Icon }) => {
            const current = href === '/admin' ? path === href : path.startsWith(href);
            return <Link key={href} href={href} aria-current={current ? 'page' : undefined}><Icon size={17} aria-hidden="true" />{title}</Link>;
          })}
        </Fragment>)}
      </nav>
      <div className={styles.me}>
        <i aria-hidden="true">{email.slice(0, 1)}</i>
        <strong title={email}>{email}</strong><span>{role === 'owner' ? 'Super admin' : 'Người phụ trách'}</span>
        <Button disabled={busy} onClick={async () => {
          setBusy(true);
          await adminCall('/api/admin/session', 'POST', { action: 'logout' });
          window.location.assign(new URL('/admin/login', window.location.origin));
        }}><LogOut size={14} aria-hidden="true" />Đăng xuất</Button>
      </div>
    </aside>
    <main className={styles.main} id="noi-dung"><DirectorySearch value={search}>{children}</DirectorySearch></main>
  </div>;
}
