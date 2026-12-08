'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import type { MemberRow } from '../../lib/server/admin-service';
import { GlassButton } from '../glass';
import { adminCall, formatTime } from './admin-client';
import styles from './admin.module.css';

const statusLabels = { active: 'Đang hoạt động', invited: 'Chờ kích hoạt', locked: 'Tạm khóa' } as const;
const statusTone = { active: 'good', invited: 'info', locked: 'bad' } as const;
type Filter = 'all' | 'attention' | 'active' | 'invited' | 'locked' | 'supervised' | 'deletion';
const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tất cả' }, { id: 'attention', label: 'Cần hỗ trợ' }, { id: 'active', label: 'Đang hoạt động' },
  { id: 'invited', label: 'Chờ kích hoạt' }, { id: 'locked', label: 'Tạm khóa' }, { id: 'supervised', label: 'Có người phụ trách' },
  { id: 'deletion', label: 'Yêu cầu xóa' },
];

function number(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim().replace(',', '.');
  return text ? Number(text) : undefined;
}

export function MemberDirectory({ initial, initialFilter }: { initial: MemberRow[]; initialFilter: Filter }) {
  const [rows, setRows] = useState(initial);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ id: string; email: string; delivered: boolean; link?: string }>();

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    return rows.filter(row => {
      if (text && !`${row.summary.name} ${row.email} ${row.username ?? ''}`.toLowerCase().includes(text)) return false;
      if (filter === 'attention') return row.summary.attention.length > 0;
      if (filter === 'supervised') return row.summary.supervised;
      if (filter === 'deletion') return Boolean(row.deletionRequestedAt);
      return filter === 'all' || row.status === filter;
    });
  }, [rows, query, filter]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const username = String(form.get('username') ?? '').trim().toLowerCase();
    if (!email && !username) { setError('Nhập email hoặc tên đăng nhập.'); return; }
    setBusy(true);
    setError('');
    const result = await adminCall<{ id: string; delivered: boolean; link?: string }>('/api/admin/members', 'POST', {
      ...(email ? { email } : {}), ...(username ? { username } : {}), name: String(form.get('name') ?? '').trim(), goal: String(form.get('goal') ?? ''), occupation: String(form.get('occupation') ?? ''),
      limits: String(form.get('limits') ?? ''), heightCm: number(form.get('heightCm')), weightKg: number(form.get('weightKg')),
    });
    setBusy(false);
    if (result.error || !result.data) return setError(result.error ?? 'Chưa tạo được tài khoản.');
    const link = result.data.link?.startsWith('#') ? `${window.location.origin}/${result.data.link}` : result.data.link;
    setCreated({ id: result.data.id, email: username || email, delivered: result.data.delivered, link });
    setCreating(false);
    const list = await adminCall<{ members: MemberRow[] }>('/api/admin/members', 'GET');
    if (list.data) setRows(list.data.members);
  }

  return <>
    <section className={`glass-surface ${styles.panel}`}>
      <header>
        <div className={styles.toolbar}>
          <input type="search" placeholder="Tìm theo tên hoặc email" value={query} onChange={event => setQuery(event.target.value)} aria-label="Tìm thành viên" />
          <select value={filter} onChange={event => setFilter(event.target.value as Filter)} aria-label="Lọc thành viên">
            {filters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </div>
        <GlassButton className="button-bright" onClick={() => { setCreating(value => !value); setCreated(undefined); }} aria-expanded={creating}>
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
        <p className={styles.muted}>Thành viên tự đặt mật khẩu qua liên kết kích hoạt dùng một lần (hiệu lực 7 ngày). Không ai khác biết mật khẩu này.</p>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <GlassButton type="submit" className="button-bright" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo và gửi lời mời'}</GlassButton>
          <GlassButton onClick={() => setCreating(false)}>Hủy</GlassButton>
        </div>
      </form>}
      {created && <div className={styles.secret} role="status">
        <strong>Đã tạo tài khoản {created.email}.</strong>
        {created.delivered ? <span>Lời mời kích hoạt đã được gửi tới email thành viên.</span> : created.link ? <>
          <span>Không gửi thư được cho tài khoản này. Liên kết kích hoạt chỉ hiển thị một lần — hãy gửi riêng cho thành viên:</span>
          <code>{created.link}</code>
        </> : <span>Chưa tạo được liên kết kích hoạt. Hãy mở hồ sơ và gửi lại lời mời.</span>}
        <Link href={`/admin/members/${created.id}`}>Mở hồ sơ thành viên</Link>
      </div>}
    </section>
    <section className={`glass-surface ${styles.panel}`}>
      <p className={styles.muted}>{visible.length} / {rows.length} thành viên</p>
      {visible.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Thành viên</th><th>Trạng thái</th><th>Cân nặng</th><th>Cập nhật tuần</th><th>Chế độ</th><th>Hoạt động gần nhất</th><th>Lưu ý</th></tr></thead>
        <tbody>{visible.map(row => <tr key={row.id}>
          <td><Link href={`/admin/members/${row.id}`}>{row.summary.name || 'Chưa đặt tên'}</Link><br /><small className={styles.muted}>{row.username ? `@${row.username}` : row.email}</small>
            {row.testAccount && <> <span className={styles.badge} data-tone="warn">Thử nghiệm</span></>}</td>
          <td><span className={styles.badge} data-tone={statusTone[row.status]}>{statusLabels[row.status]}</span>
            {row.deletionRequestedAt && <><br /><span className={styles.badge} data-tone="bad">Yêu cầu xóa</span></>}</td>
          <td>{row.summary.currentKg !== undefined ? `${row.summary.currentKg} kg` : '—'}</td>
          <td>{row.summary.checkInWeek ?? '—'}</td>
          <td>{row.summary.mode}{row.summary.locks ? ` · ${row.summary.locks} khóa` : ''}</td>
          <td>{row.summary.lastActive ? formatTime(row.summary.lastActive) : '—'}</td>
          <td>{row.summary.attention.join(' · ') || '—'}</td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>{rows.length ? 'Không có thành viên khớp bộ lọc.' : 'Chưa có thành viên nào. Tạo tài khoản đầu tiên để bắt đầu.'}</p>}
    </section>
  </>;
}
