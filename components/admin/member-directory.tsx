'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useContext, useMemo, useState, type FormEvent } from 'react';
import type { MemberRow } from '../../lib/server/admin-service';
import { GlassButton } from '../glass';
import { adminCall, formatJoinDate, formatTime } from './admin-client';
import { DirectorySearch } from './admin-shell';
import styles from './admin.module.css';

const statusLabels = { active: 'Đang hoạt động', invited: 'Chờ kích hoạt', locked: 'Tạm khóa' } as const;
const statusTone = { active: 'good', invited: 'info', locked: 'bad' } as const;
type CreatedMember = { id: string; status: 'active' } | { id: string; status: 'invited'; delivered: boolean; link?: string };
type Filter = 'all' | 'attention' | 'active' | 'invited' | 'locked' | 'supervised' | 'deletion';
const sorts = { recent: 'Hoạt động gần nhất', joined: 'Tham gia gần nhất', name: 'Họ và tên A–Z', age: 'Tuổi tăng dần', weight: 'Cân nặng tăng dần' };
const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tất cả' }, { id: 'attention', label: 'Cần hỗ trợ' }, { id: 'active', label: 'Đang hoạt động' },
  { id: 'invited', label: 'Chờ kích hoạt' }, { id: 'locked', label: 'Tạm khóa' }, { id: 'supervised', label: 'Có người phụ trách' },
  { id: 'deletion', label: 'Yêu cầu xóa' },
];

function number(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim().replace(',', '.');
  return text ? Number(text) : undefined;
}

function normalize(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replaceAll('đ', 'd');
}

export function MemberDirectory({ rows, coaches }: { rows: MemberRow[]; coaches?: { id: string; email: string }[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useContext(DirectorySearch);
  const filter = filters.find(item => item.id === params.get('loc'))?.id ?? 'all';
  const coach = coaches && (params.get('coach') === 'none' || coaches.some(item => item.id === params.get('coach'))) ? params.get('coach')! : '';
  const sort = Object.keys(sorts).find(key => key === params.get('sort')) ?? 'recent';
  const back = params.size ? `?from=members&${params}` : '?from=members';
  function select(key: string, value: string) {
    const updated = new URLSearchParams(window.location.search);
    if (value) updated.set(key, value); else updated.delete(key);
    window.history.replaceState(null, '', updated.size ? `?${updated}` : window.location.pathname);
  }
  const [creating, setCreating] = useState(false);
  const [activation, setActivation] = useState('invite');
  const setPassword = activation === 'password';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedMember & { identifier: string }>();

  const visible = useMemo(() => {
    const text = normalize(query.trim().replace(/^@/, ''));
    return rows.filter(row => {
      if (coach && (coach === 'none' ? row.coachIds.length : !row.coachIds.includes(coach))) return false;
      if (text && !normalize(`${row.summary.name} ${row.email} ${row.username ?? ''} ${row.summary.goal ?? ''}`).includes(text)) return false;
      if (filter === 'attention') return row.summary.attention.length > 0;
      if (filter === 'supervised') return row.coachIds.length > 0;
      if (filter === 'deletion') return Boolean(row.deletionRequestedAt);
      return filter === 'all' || row.status === filter;
    }).sort((a, b) => {
      switch (sort) {
        case 'joined': return (b.createdAt ?? 0) - (a.createdAt ?? 0);
        case 'name': return a.summary.name.localeCompare(b.summary.name, 'vi');
        case 'age': return (a.summary.age ?? 999) - (b.summary.age ?? 999);
        case 'weight': return (a.summary.currentKg ?? 999) - (b.summary.currentKg ?? 999);
        default: return b.summary.lastActive - a.summary.lastActive;
      }
    });
  }, [rows, query, filter, sort, coach]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const username = String(form.get('username') ?? '').trim().toLowerCase();
    if (!email && !username) { setError('Nhập email hoặc tên đăng nhập.'); return; }
    setBusy(true);
    setError('');
    const result = await adminCall<CreatedMember>('/api/admin/members', 'POST', {
      ...(email ? { email } : {}), ...(username ? { username } : {}), name: String(form.get('name') ?? '').trim(), goal: String(form.get('goal') ?? ''), occupation: String(form.get('occupation') ?? ''),
      limits: String(form.get('limits') ?? ''), heightCm: number(form.get('heightCm')), weightKg: number(form.get('weightKg')),
      ...(setPassword ? { password: String(form.get('password') ?? '') } : {}),
    });
    if (result.error || !result.data) {
      setBusy(false);
      return setError(result.error ?? 'Chưa tạo được tài khoản.');
    }
    const account = { ...result.data, identifier: username || email };
    if (account.status === 'invited' && account.link?.startsWith('#')) account.link = `${window.location.origin}/${account.link}`;
    setCreated(account);
    setCreating(false);
    setActivation('invite');
    router.refresh();
    setBusy(false);
  }

  return <>
    <section className={`glass-surface ${styles.panel}`}>
      <header>
        <div className={styles.toolbar}>
          <input type="search" placeholder="Tên, @tài khoản, email, mục tiêu" value={query} onChange={event => setQuery(event.target.value)} aria-label="Tìm thành viên" />
          <select value={filter} onChange={event => select('loc', event.target.value)} aria-label="Lọc thành viên">
            {filters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {coaches && <select value={coach} onChange={event => select('coach', event.target.value)} aria-label="Người phụ trách">
            <option value="">Mọi người phụ trách</option><option value="none">Chưa phân công</option>
            {coaches.map(item => <option value={item.id} key={item.id}>{item.email}</option>)}
          </select>}
          <select value={sort} onChange={event => select('sort', event.target.value)} aria-label="Sắp xếp thành viên">
            {Object.entries(sorts).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          {(query || filter !== 'all' || coach || sort !== 'recent') && <GlassButton onClick={() => {
            setQuery(''); window.history.replaceState(null, '', window.location.pathname);
          }}>Xóa bộ lọc</GlassButton>}
        </div>
        <GlassButton className="button-bright" onClick={() => { setCreating(value => !value); setCreated(undefined); setActivation('invite'); setError(''); }} aria-expanded={creating} disabled={busy}>
          <Plus size={15} aria-hidden="true" />Tạo thành viên
        </GlassButton>
      </header>
      {creating && <form className={styles.form} onSubmit={create}>
        <div className={styles.fields}>
          <label>Email (không bắt buộc nếu có tên đăng nhập)<input name="email" type="email" maxLength={254} /></label>
          <label>Tên đăng nhập<input name="username" maxLength={32} pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,31}" autoCapitalize="none" spellCheck={false} /></label>
          <label>Tên hiển thị<input name="name" required maxLength={40} /></label>
          <label>Nghề nghiệp<input name="occupation" maxLength={220} /></label>
          <label>Mục tiêu<input name="goal" maxLength={220} /></label>
          <label>Chiều cao (cm)<input name="heightCm" inputMode="decimal" pattern="\d{2,3}([.,]\d)?" /></label>
          <label>Cân nặng (kg)<input name="weightKg" inputMode="decimal" pattern="\d{2,3}([.,]\d)?" /></label>
        </div>
        <label>Giới hạn vận động do thành viên cung cấp<input name="limits" maxLength={220} /></label>
        <label>Cách kích hoạt<select value={activation} onChange={event => setActivation(event.target.value)} disabled={busy}>
          <option value="invite">Thành viên tự đặt mật khẩu qua lời mời</option>
          <option value="password">Đặt mật khẩu ban đầu</option>
        </select></label>
        {setPassword ? <label><span id="member-password-label">Mật khẩu ban đầu</span><input name="password" type="password" autoComplete="new-password"
          required minLength={12} maxLength={128} aria-labelledby="member-password-label" aria-describedby="member-password-help" />
          <small id="member-password-help" className={styles.muted}>Từ 12 đến 128 ký tự. Thành viên có thể đăng nhập ngay sau khi tạo.</small>
        </label> : <p className={styles.muted}>Thành viên tự đặt mật khẩu qua liên kết kích hoạt dùng một lần, có hiệu lực 7 ngày.</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <GlassButton type="submit" className="button-bright" disabled={busy}>{busy ? 'Đang tạo…' : setPassword ? 'Tạo tài khoản' : 'Tạo và gửi lời mời'}</GlassButton>
          <GlassButton onClick={() => setCreating(false)} disabled={busy}>Hủy</GlassButton>
        </div>
      </form>}
      {created && <div className={styles.secret} role="status">
        <strong>Đã tạo tài khoản {created.identifier}.</strong>
        {created.status === 'active' ? <span>Thành viên có thể đăng nhập ngay.</span> : created.delivered ? <span>Lời mời kích hoạt đã được gửi tới email thành viên.</span> : created.link ? <>
          <span>Không gửi thư được cho tài khoản này. Liên kết kích hoạt chỉ hiển thị một lần — hãy gửi riêng cho thành viên:</span>
          <code>{created.link}</code>
        </> : <span>Chưa tạo được liên kết kích hoạt. Hãy mở hồ sơ và gửi lại lời mời.</span>}
        <Link prefetch={false} href={`/admin/members/${created.id}${back}`}>Mở hồ sơ thành viên</Link>
      </div>}
    </section>
    <section className={`glass-surface ${styles.panel}`}>
      <p className={styles.muted} role="status">{visible.length} / {rows.length} thành viên</p>
      {visible.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Thành viên</th><th>Trạng thái</th><th>Tuổi</th><th>Cân nặng</th><th>Chiều cao</th><th>Mục tiêu</th><th>Ngày tham gia</th><th>Hoạt động gần nhất</th></tr></thead>
        <tbody>{visible.map(row => <tr key={row.id}>
          <td><Link prefetch={false} href={`/admin/members/${row.id}${back}`}>{row.summary.name || 'Chưa đặt tên'}</Link><br /><small className={styles.muted}>{row.username ? `@${row.username}` : row.email}</small>
            {coaches && <small className={styles.muted}><br />{coaches.filter(coach => row.coachIds.includes(coach.id)).map(coach => coach.email).join(', ') || 'Chưa phân công'}</small>}
            {row.testAccount && <> <span className={styles.badge} data-tone="warn">Thử nghiệm</span></>}</td>
          <td><span className={styles.badge} data-tone={statusTone[row.status]}>{statusLabels[row.status]}</span>
            {row.summary.pending > 0 && <><br /><Link prefetch={false} href={`/admin/members/${row.id}${back}&tab=program`}>Duyệt {row.summary.pending} đề xuất →</Link></>}
            {row.summary.attention.length > 0 && <small className={styles.muted}><br />{row.summary.attention.join(' · ')}</small>}
            {row.deletionRequestedAt && <><br /><span className={styles.badge} data-tone="bad">Yêu cầu xóa</span></>}</td>
          <td>{row.summary.age ?? (row.summary.shareCare ? 'Chưa cập nhật' : '—')}</td>
          <td>{row.summary.currentKg !== undefined ? `${row.summary.currentKg} kg` : row.summary.shareCare ? 'Chưa cập nhật' : '—'}</td>
          <td>{row.summary.heightCm !== undefined ? `${row.summary.heightCm} cm` : row.summary.shareCare ? 'Chưa cập nhật' : '—'}</td>
          <td>{row.summary.goal || (row.summary.shareCare ? 'Chưa cập nhật' : 'Chưa chia sẻ')}</td>
          <td>{row.createdAt ? formatJoinDate(row.createdAt) : 'Chưa cập nhật'}</td>
          <td>{row.summary.lastActive ? formatTime(row.summary.lastActive) : 'Chưa cập nhật'}</td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>{rows.length ? 'Không có thành viên khớp bộ lọc.' : 'Chưa có thành viên nào. Tạo tài khoản đầu tiên để bắt đầu.'}</p>}
    </section>
  </>;
}
