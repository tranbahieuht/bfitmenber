import { Activity, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, CircleHelp, House, LogOut, Settings2, Sparkles, UserRound } from 'lucide-react';
import { motion } from 'motion/react';
import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import { logoutMember } from '../lib/member-store';
import { layoutSpring } from './member-motion';

export const navigation = [
  { id: 'hom-nay', title: 'Hôm nay', icon: House },
  { id: 'bana', title: 'BANA', icon: Sparkles },
  { id: 'lich-trinh', title: 'Lịch trình', icon: CalendarDays },
  { id: 'suc-khoe', title: 'Chương trình', icon: Activity },
  { id: 'tien-do', title: 'Hành trình', icon: ChartNoAxesColumnIncreasing },
] as const;

export type View = typeof navigation[number]['id'] | 'cai-dat';

export function Avatar() {
  return <span className="member-avatar" aria-hidden="true" />;
}

export function AccountMenu({ name, compact = false, onOpen }: { name: string; compact?: boolean; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    }
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('hashchange', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('hashchange', close);
    };
  }, [open]);

  const className = compact ? 'top-profile' : 'sidebar-profile';
  if (!name) return <a className={className} href="#tai-khoan" aria-label="Tài khoản Member"><Avatar /><strong>Tài khoản</strong></a>;
  return <div ref={root} className={`account-anchor ${compact ? 'account-compact' : 'account-sidebar'}`}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} className={className} type="button" aria-label={`Tài khoản ${name}`} aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => { onOpen?.(); setOpen(!open); }}>
      <Avatar />
      {!compact && <><span><strong>{name}</strong></span><ChevronRight size={15} aria-hidden="true" /></>}
    </button>
    {open && <nav id={id} className="glass-popover account-popover" aria-label="Tài khoản">
      <div className="account-menu-name"><Avatar /><strong>{name}</strong></div>
      <a href="#cai-dat?muc=ho-so" onClick={() => setOpen(false)}><UserRound size={17} />Hồ sơ cá nhân</a>
      <a href="#cai-dat?muc=bana" onClick={() => setOpen(false)}><Sparkles size={17} />Tùy chỉnh BANA</a>
      <a href="#cai-dat" onClick={() => setOpen(false)}><Settings2 size={17} />Cài đặt</a>
      <a href="#cai-dat?muc=ho-tro" onClick={() => setOpen(false)}><CircleHelp size={17} />Trợ giúp và hỗ trợ</a>
      <button type="button" disabled={busy} onClick={async () => {
        setBusy(true);
        try { if (await logoutMember()) setOpen(false); } finally { setBusy(false); }
      }}><LogOut size={17} />{busy ? 'Đang đăng xuất…' : 'Đăng xuất'}</button>
    </nav>}
  </div>;
}

export function GlassSidebar({ view, name }: { view: View; name: string }) {
  return (
    <aside className="member-sidebar glass-surface">
      <a className="member-brand" href="#hom-nay" aria-label="BFit Member, Hôm nay">
        <Image className="brand-mark" src="/bfit-brand.svg" width={78} height={60} alt="" unoptimized />
        <span className="brand-caption">BFIT MEMBER</span>
      </a>
      <nav className="member-nav" aria-label="Điều hướng chính">
        {navigation.map(({ id, title, icon: Icon }) => (
          <a key={id} className="nav-link" href={`#${id}`} aria-current={view === id ? 'page' : undefined}>
            {view === id && <motion.span className="nav-indicator" layoutId="active-navigation" transition={layoutSpring} />}
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span>{title}</span>
          </a>
        ))}
      </nav>
      <AccountMenu name={name} />
    </aside>
  );
}
