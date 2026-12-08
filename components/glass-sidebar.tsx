import { Activity, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, House, Settings2, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import Image from 'next/image';
import { layoutSpring } from './member-motion';

export const navigation = [
  { id: 'hom-nay', title: 'Hôm nay', icon: House },
  { id: 'bana', title: 'BANA', icon: Sparkles },
  { id: 'lich-trinh', title: 'Lịch trình', icon: CalendarDays },
  { id: 'suc-khoe', title: 'Chương trình', icon: Activity },
  { id: 'tien-do', title: 'Hành trình', icon: ChartNoAxesColumnIncreasing },
  { id: 'cai-dat', title: 'Cài đặt', icon: Settings2 },
] as const;

export type View = typeof navigation[number]['id'];

export function Avatar() {
  return <span className="member-avatar" aria-hidden="true" />;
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
      <a className="sidebar-profile" href={name ? '#cai-dat' : '#tai-khoan'} aria-label={name ? `Cài đặt hồ sơ của ${name}` : 'Tài khoản Member'}>
        <Avatar />
        <span><strong>{name || 'Tài khoản'}</strong></span>
        <ChevronRight size={15} aria-hidden="true" />
      </a>
    </aside>
  );
}
