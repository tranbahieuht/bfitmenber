import Link from 'next/link';
import type { MemberRow } from '../../lib/server/admin-service';
import { clock, formatDay } from '../../lib/plan';
import { formatAt } from './admin-ui';
import styles from './admin.module.css';

export function ReviewQueue({ members }: { members: MemberRow[] }) {
  const tasks = members.flatMap(({ id, summary, email, status, createdAt, deletionRequestedAt }) => {
    const href = `/admin/members/${id}`;
    const member = summary.name || email;
    const tasks = [];
    if (deletionRequestedAt) tasks.push({ member, priority: 1, at: deletionRequestedAt,
      title: 'Yêu cầu xóa tài khoản', action: 'Kiểm tra yêu cầu', href });
    if (status === 'invited') tasks.push({ member, priority: 4, at: createdAt,
      title: 'Chưa kích hoạt tài khoản', action: 'Xem lời mời', href });
    if (status !== 'active' || !summary.shareCare) return tasks;
    if (summary.conflict) tasks.push({ member, priority: 0, at: undefined,
      title: `Trùng lịch lúc ${clock(summary.conflict.minute)} · ${formatDay(summary.conflict.day, true)}`,
      action: 'Xem ngày này', href: `${href}?tab=schedule&day=${summary.conflict.day}` });
    if (summary.pending) tasks.push({ member, priority: 1, at: summary.pendingSince,
      title: `${summary.pending} đề xuất BANA chờ duyệt`, action: 'So sánh và duyệt', href: `${href}?tab=program` });
    const signals = summary.attention.filter(reason => !['Có hoạt động trùng giờ', 'Có đề xuất BANA chờ duyệt', 'Chưa có chương trình hôm nay'].includes(reason));
    if (signals.length) tasks.push({ member, priority: 2, at: summary.checkInAt, title: signals.join(' · '),
      action: 'Xem tiến trình', href: `${href}?tab=progress` });
    if (summary.onboarded && !summary.hasProgram && !summary.pending) tasks.push({ member, priority: 3, at: summary.lastActive,
      title: 'Hôm nay chưa có kế hoạch', action: 'Xem chương trình', href: `${href}?tab=program` });
    return tasks;
  }).sort((a, b) => a.priority - b.priority || (a.at ?? 0) - (b.at ?? 0));

  const item = (task: typeof tasks[number]) => <li key={task.href + task.action} data-priority={task.priority}>
    <Link prefetch={false} href={task.href}>
      <strong>{task.member}</strong>
      <span>{task.title}{Boolean(task.at) && <small>{task.priority === 3 ? 'Hoạt động gần nhất · ' : ''}{formatAt(task.at)}</small>}</span>
      <b>{task.action} <span aria-hidden="true">→</span></b>
    </Link>
  </li>;
  return <section className={`card ${styles.panel}`}>
    <header><h2>Việc cần xử lý · {tasks.length}</h2><Link href="/admin/members">Tất cả thành viên</Link></header>
    {tasks.length ? <ul className={styles.queue}>{tasks.slice(0, 8).map(item)}</ul>
      : <p className={styles.empty}>Đã xử lý hết các đề xuất và yêu cầu hiện có.</p>}
    {tasks.length > 8 && <details><summary>Xem thêm {tasks.length - 8} việc</summary><ul className={styles.queue}>{tasks.slice(8).map(item)}</ul></details>}
  </section>;
}
