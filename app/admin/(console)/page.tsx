import Link from 'next/link';
import { Badge, LogTable, MemberList, Panel, Title } from '../../../components/admin/admin-ui';
import styles from '../../../components/admin/admin.module.css';
import { requireAdmin } from '../../../lib/server/admin-page';
import { dashboard } from '../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';

export default async function Overview() {
  const admin = await requireAdmin();
  const data = await dashboard(admin);
  const names = new Map(data.members.map(member => [member.id, member.summary.name || member.email]));
  const tiles = [
    { value: data.total, label: 'Tổng thành viên', href: '/admin/members' },
    { value: data.active, label: 'Hoạt động trong 7 ngày' },
    { value: data.fresh, label: 'Thành viên mới (14 ngày)' },
    { value: data.noCheckIn.length, label: 'Chưa cập nhật tuần này', href: '/admin/progress' },
    { value: data.attention.length, label: 'Cần hỗ trợ', href: '/admin/members?loc=attention' },
    { value: data.review.length, label: 'Chương trình chờ duyệt', href: '/admin/programs' },
    { value: data.banaErrors.length, label: 'Lỗi BANA (7 ngày)', href: '/admin/bana?outcome=error' },
    { value: data.adjusting.length, label: 'Lịch đang được điều chỉnh', href: '/admin/programs' },
  ];
  return <>
    <Title title="Tổng quan" detail={admin.role === 'owner' ? 'Toàn bộ thành viên BFit Member Beta.' : 'Các thành viên được phân công cho bạn.'} />
    <div className={styles.tiles}>{tiles.map(tile => <div key={tile.label} className={`glass-surface ${styles.tile}`}>
      <span>{tile.label}</span><strong>{tile.value}</strong>{tile.href && <Link href={tile.href}>Xem</Link>}
    </div>)}</div>
    <div className={styles.grid2}>
      <Panel title="Cần hỗ trợ">
        <MemberList rows={data.attention} empty="Không có thành viên nào cần hỗ trợ lúc này." detail={row => row.summary.attention.join(' · ')} />
      </Panel>
      <Panel title="Chương trình cần duyệt">
        <MemberList rows={data.review} empty="Không có đề xuất BANA nào đang chờ." detail={row => `${row.summary.pending} đề xuất · ${row.summary.mode}`} />
      </Panel>
      <Panel title="Chưa cập nhật tiến trình tuần này">
        <MemberList rows={data.noCheckIn} empty="Mọi thành viên đã cập nhật tuần này." detail={row => row.summary.checkInWeek ? `Lần gần nhất: tuần ${row.summary.checkInWeek}` : 'Chưa có lần cập nhật nào'} />
      </Panel>
      <Panel title="BANA trong 7 ngày" action={<Link href="/admin/bana">Mở BANA Monitoring</Link>}>
        <ul className={styles.list}>
          <li>Lỗi xử lý <Badge tone={data.banaErrors.length ? 'bad' : 'good'}>{data.banaErrors.length}</Badge></li>
          <li>Thay đổi bị từ chối vì khóa hoặc an toàn <Badge tone={data.rejected.length ? 'warn' : undefined}>{data.rejected.length}</Badge></li>
          <li>Lịch đang do người phụ trách điều chỉnh <Badge>{data.adjusting.length}</Badge></li>
        </ul>
      </Panel>
    </div>
    <Panel title="Hoạt động gần đây" action={<Link href="/admin/logs">Toàn bộ nhật ký</Link>}>
      <LogTable rows={data.recent} names={names} />
    </Panel>
  </>;
}
