import Link from 'next/link';
import { Badge, LogTable, MemberList, Panel, Title } from '../../../components/admin/admin-ui';
import styles from '../../../components/admin/admin.module.css';
import { DirectoryWatch } from '../../../components/admin/directory-watch';
import { ReviewQueue } from '../../../components/admin/review-queue';
import { requireAdmin } from '../../../lib/server/admin-page';
import { dashboard, directoryVersion } from '../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';

export default async function Overview() {
  const admin = await requireAdmin();
  const data = await dashboard(admin);
  const names = new Map(data.members.map(member => [member.id, member.summary.name || member.email]));
  const pending = data.review.reduce((count, member) => count + member.summary.pending, 0);
  const tiles = [
    { value: pending, label: 'Đề xuất chờ duyệt', href: '/admin/programs', tone: pending ? 'warn' : undefined },
    { value: data.noCheckIn.length, label: 'Chưa cập nhật tuần này', href: '/admin/progress', tone: data.noCheckIn.length ? 'warn' : undefined },
    { value: data.active, label: 'Hoạt động trong 7 ngày' },
    { value: data.total, label: 'Tổng thành viên', href: '/admin/members' },
    { value: data.fresh, label: 'Thành viên mới (14 ngày)' },
  ];
  return <>
    <DirectoryWatch adminId={admin.id} version={directoryVersion(admin, data.members)} />
    <Title title="Tổng quan" detail={admin.role === 'owner' ? 'Toàn bộ thành viên BFit' : 'Thành viên được phân công cho bạn'} />
    <div className={styles.tiles}>{tiles.map(tile => <div key={tile.label} className={styles.tile} data-tone={tile.tone}>
      <span>{tile.href ? <Link href={tile.href}>{tile.label}</Link> : tile.label}</span><strong>{tile.value}</strong>
    </div>)}</div>
    <div className={styles.split}>
    <ReviewQueue members={data.members} />
    <div className={styles.stack}>
      <Panel title={`Chưa cập nhật tuần này · ${data.noCheckIn.length}`} action={<Link href="/admin/progress">Xem tiến trình</Link>}>
        <MemberList rows={data.noCheckIn} tab="progress" empty="Không còn cập nhật nào cần theo dõi." detail={row => row.summary.checkInWeek ? `Lần gần nhất · tuần ${row.summary.checkInWeek}` : 'Chưa có lần cập nhật nào'} />
      </Panel>
      <Panel title="BANA trong 7 ngày" action={<Link href="/admin/bana">Mở BANA Monitoring</Link>}>
        <ul className={styles.list}>
          <li><Link href="/admin/bana?outcome=error">Lỗi xử lý</Link> <Badge tone={data.banaErrors.length ? 'bad' : 'good'}>{data.banaErrors.length}</Badge></li>
          <li>Thay đổi bị từ chối vì khóa hoặc an toàn <Badge tone={data.rejected.length ? 'warn' : undefined}>{data.rejected.length}</Badge></li>
          <li>Lịch đang do người phụ trách điều chỉnh <Badge>{data.adjusting.length}</Badge></li>
        </ul>
      </Panel>
    </div>
    </div>
    <Panel title="Hoạt động gần đây" action={<Link href="/admin/logs">Toàn bộ nhật ký</Link>}>
      <LogTable rows={data.recent} names={names} />
    </Panel>
  </>;
}
