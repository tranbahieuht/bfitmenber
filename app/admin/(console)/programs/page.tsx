import { MemberLink, Panel, Title } from '../../../../components/admin/admin-ui';
import styles from '../../../../components/admin/admin.module.css';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { dashboard } from '../../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';

export default async function Programs() {
  const admin = await requireAdmin();
  const data = await dashboard(admin);
  const supervised = data.members.filter(member => member.summary.supervised);
  const missing = data.members.filter(member => member.summary.shareCare && member.summary.onboarded && !member.summary.hasProgram);
  return <>
    <Title title="Chương trình" detail="Duyệt đề xuất BANA, theo dõi chế độ vận hành và các lịch đang được điều chỉnh. Chỉnh chi tiết trong hồ sơ từng thành viên." />
    <Panel title={`Chờ duyệt (${data.review.length})`}>
      {data.review.length ? <ul className={styles.list}>{data.review.map(row => <li key={row.id}>
        <MemberLink id={row.id} name={row.summary.name} email={row.email} /><small>{row.summary.pending} đề xuất · chế độ {row.summary.mode}</small>
      </li>)}</ul> : <p className={styles.empty}>Không có đề xuất nào chờ duyệt.</p>}
    </Panel>
    <Panel title={`Thành viên có người phụ trách (${supervised.length})`}>
      {supervised.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Thành viên</th><th>Chế độ</th><th>Khóa đang áp dụng</th><th>Chương trình tuần này</th></tr></thead>
        <tbody>{supervised.map(row => <tr key={row.id}><td><MemberLink id={row.id} name={row.summary.name} email={row.email} /></td>
          <td>{row.summary.mode}</td><td>{row.summary.locks}</td><td>{row.summary.hasProgram ? 'Có' : 'Chưa có'}</td></tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Chưa có thành viên nào được điều chỉnh thủ công. Mọi thành viên đang ở chế độ AUTO.</p>}
    </Panel>
    <Panel title={`Chưa có chương trình tuần này (${missing.length})`}>
      {missing.length ? <ul className={styles.list}>{missing.map(row => <li key={row.id}>
        <MemberLink id={row.id} name={row.summary.name} email={row.email} /><small>Mở Chương trình để tạo bản xem trước</small>
      </li>)}</ul> : <p className={styles.empty}>Mọi thành viên đã thiết lập đều có chương trình tuần này.</p>}
    </Panel>
  </>;
}
