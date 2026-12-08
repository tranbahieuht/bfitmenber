import { Activity, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, House, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import Image from 'next/image';
import { layoutSpring } from './member-motion';

export const navigation = [
  { id: 'hom-nay', title: 'Hôm nay', icon: House },
  { id: 'bana', title: 'BANA', icon: Sparkles },
  { id: 'lich-trinh', title: 'Lịch trình', icon: CalendarDays },
  { id: 'suc-khoe', title: 'Chương trình', icon: Activity },
  { id: 'tien-do', title: 'Tiến trình', icon: ChartNoAxesColumnIncreasing },
] as const;

export type View = typeof navigation[number]['id'] | 'cai-dat';

export function Avatar() {
  return <span className="member-avatar" aria-hidden="true" />;
}

// The account entry opens account and profile management directly.
export function AccountMenu({ name, compact = false, onOpen }: { name: string; compact?: boolean; onOpen?: () => void }) {
  const className = compact ? 'top-profile' : 'sidebar-profile';
  if (!name) return <a className={className} href="#tai-khoan" aria-label="Tài khoản Member"><Avatar /><strong>Tài khoản</strong></a>;
  return <div className={`account-anchor ${compact ? 'account-compact' : 'account-sidebar'}`}>
    <a className={className} href="#cai-dat?muc=ho-so" aria-label={`Tài khoản ${name}`} onClick={onOpen}>
      <Avatar />
      {!compact && <><span><strong>{name}</strong><small>Tài khoản và hồ sơ</small></span><ChevronRight size={15} aria-hidden="true" /></>}
    </a>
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
