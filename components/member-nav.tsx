import { CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, House, ListChecks, MessageCircle } from 'lucide-react';
import { BrandMark } from './ui';

export const navigation = [
  { id: 'hom-nay', title: 'Hôm nay', icon: House },
  { id: 'lich-trinh', title: 'Lịch trình', icon: CalendarDays },
  { id: 'bana', title: 'BANA', icon: MessageCircle },
  { id: 'suc-khoe', title: 'Chương trình', icon: ListChecks },
  { id: 'tien-do', title: 'Tiến trình', icon: ChartNoAxesColumnIncreasing },
] as const;

export type View = typeof navigation[number]['id'] | 'cai-dat';

export function Avatar({ name }: { name?: string }) {
  return <span className="member-avatar" aria-hidden="true">{name?.trim().charAt(0).toLocaleUpperCase('vi') || '·'}</span>;
}

// The account entry opens account and profile management directly.
export function AccountMenu({ name, compact = false, current = false, onOpen }: { name: string; compact?: boolean; current?: boolean; onOpen?: () => void }) {
  const className = compact ? 'top-profile' : 'sidebar-profile';
  if (!name) return <a className={className} href="#tai-khoan" aria-label="Tài khoản Member"><Avatar /><strong>Tài khoản</strong></a>;
  return <div className={`account-anchor ${compact ? 'account-compact' : 'account-sidebar'}`}>
    <a className={className} href="#cai-dat?muc=ho-so" aria-label={`Tài khoản ${name}`} aria-current={current ? 'page' : undefined} onClick={onOpen}>
      <Avatar name={name} />
      {!compact && <><span><strong>{name}</strong><small>Tài khoản và hồ sơ</small></span><ChevronRight size={15} aria-hidden="true" /></>}
    </a>
  </div>;
}

export function MemberNav({ view, name }: { view: View; name: string }) {
  return (
    <aside className="member-sidebar">
      <a className="member-brand" href="#hom-nay" aria-label="BFit Member, Hôm nay">
        <BrandMark /><span className="brand-caption">BFit</span>
      </a>
      <nav className="member-nav" aria-label="Điều hướng chính">
        {navigation.map(({ id, title, icon: Icon }) => (
          <a key={id} className="nav-link" href={`#${id}`} aria-current={view === id ? 'page' : undefined}>
            <span className="nav-icon"><Icon size={20} strokeWidth={1.9} aria-hidden="true" /></span>
            <span>{title}</span>
          </a>
        ))}
      </nav>
      <AccountMenu name={name} current={view === 'cai-dat'} />
    </aside>
  );
}
