import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LogRow } from '../../lib/server/audit';
import type { MemberRow } from '../../lib/server/admin-service';
import styles from './admin.module.css';

export const statusLabels = { active: 'Đang hoạt động', invited: 'Chờ kích hoạt', locked: 'Tạm khóa' } as const;
export const outcomeLabels = { ok: 'Thành công', rejected: 'Bị từ chối', error: 'Lỗi', pending: 'Chờ duyệt', info: 'Ghi nhận' } as const;
const outcomeTone = { ok: 'good', rejected: 'warn', error: 'bad', pending: 'info', info: undefined } as const;
const statusTone = { active: 'good', invited: 'info', locked: 'bad' } as const;

export function formatAt(at?: number) {
  return at ? new Date(at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
}

export function Title({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <header className={styles.title}><div><h1>{title}</h1>{detail && <p>{detail}</p>}</div>{children}</header>;
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className={`glass-surface ${styles.panel}`}><header><h2>{title}</h2>{action}</header>{children}</section>;
}

export function Badge({ tone, children }: { tone?: 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={styles.badge} data-tone={tone}>{children}</span>;
}

export function StatusBadge({ status }: { status: MemberRow['status'] }) {
  return <Badge tone={statusTone[status]}>{statusLabels[status]}</Badge>;
}

export function OutcomeBadge({ outcome }: { outcome: LogRow['outcome'] }) {
  return <Badge tone={outcomeTone[outcome]}>{outcomeLabels[outcome]}</Badge>;
}

export function MemberLink({ id, name, email, tab }: { id: string; name?: string; email?: string; tab?: 'progress' | 'program' }) {
  return <Link prefetch={false} href={`/admin/members/${id}${tab ? `?tab=${tab}` : ''}`}>{name || email || 'Thành viên'}</Link>;
}

export function LogTable({ rows, names, empty = 'Chưa có hoạt động nào.' }: { rows: LogRow[]; names: Map<string, string>; empty?: string }) {
  if (!rows.length) return <p className={styles.empty}>{empty}</p>;
  return <div className={styles.scroll}><table className={styles.table}>
    <thead><tr><th>Thời gian</th><th>Nguồn</th><th>Thành viên</th><th>Sự kiện</th><th>Kết quả</th><th>Nội dung</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td>{formatAt(row.at)}</td>
      <td>{row.source}<br /><small className={styles.muted}>{row.actor}</small></td>
      <td>{row.member_id ? <MemberLink id={row.member_id} name={names.get(row.member_id)} /> : '—'}</td>
      <td><code>{row.event}</code></td>
      <td><OutcomeBadge outcome={row.outcome} /></td>
      <td>{row.summary}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function MemberList({ rows, empty, detail, tab }: { rows: MemberRow[]; empty: string; detail?: (row: MemberRow) => ReactNode; tab?: 'progress' | 'program' }) {
  if (!rows.length) return <p className={styles.empty}>{empty}</p>;
  return <ul className={styles.list}>{rows.slice(0, 12).map(row => <li key={row.id}>
    <MemberLink id={row.id} name={row.summary.name} email={row.email} tab={tab} />
    <small>{detail ? detail(row) : row.email}</small>
  </li>)}</ul>;
}
