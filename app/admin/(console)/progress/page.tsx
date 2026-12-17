import { MemberLink, Panel, Title } from '../../../../components/admin/admin-ui';
import { DirectoryWatch } from '../../../../components/admin/directory-watch';
import styles from '../../../../components/admin/admin.module.css';
import { bodyWeek, formatWeek } from '../../../../lib/body';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { directoryVersion, listMembers } from '../../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';

function change(current?: number, starting?: number) {
  if (current === undefined || starting === undefined) return '—';
  const value = Math.round((current - starting) * 10) / 10;
  return `${value > 0 ? '+' : ''}${value} kg`;
}

export default async function Progress() {
  const admin = await requireAdmin();
  const all = await listMembers(admin);
  const members = all.filter(member => member.status === 'active' && member.summary.shareCare);
  const week = bodyWeek();
  const done = members.filter(member => (member.summary.checkInWeek ?? '') >= week);
  const pending = members.filter(member => (member.summary.checkInWeek ?? '') < week);
  return <>
    <DirectoryWatch adminId={admin.id} version={directoryVersion(admin, all)} />
    <Title title="Tiến trình" detail={`Tuần ${formatWeek(week)} (giờ Việt Nam, bắt đầu thứ Hai). Thay đổi cân nặng không đồng nghĩa với thành công — hãy xem cùng năng lượng và giấc ngủ.`} />
    <Panel title={`Chưa cập nhật tuần này (${pending.length})`}>
      {pending.length ? <ul className={styles.list}>{pending.map(row => <li key={row.id}>
        <MemberLink id={row.id} name={row.summary.name} email={row.email} tab="progress" /><small>{row.summary.checkInWeek ? `Lần gần nhất tuần ${formatWeek(row.summary.checkInWeek)}` : 'Chưa cập nhật lần nào'}</small>
      </li>)}</ul> : <p className={styles.empty}>Mọi thành viên đang hoạt động đã cập nhật tuần này.</p>}
    </Panel>
    <Panel title={`Đã cập nhật (${done.length})`}>
      {done.length ? <div className={styles.scroll}><table className={styles.table}>
        <thead><tr><th>Thành viên</th><th>Cân nặng</th><th>Thay đổi từ ban đầu</th><th>Mục tiêu</th><th>Lưu ý</th></tr></thead>
        <tbody>{done.map(row => <tr key={row.id}><td><MemberLink id={row.id} name={row.summary.name} email={row.email} tab="progress" /></td>
          <td>{row.summary.currentKg !== undefined ? `${row.summary.currentKg} kg` : '—'}</td><td>{change(row.summary.currentKg, row.summary.startingKg)}</td>
          <td>{row.summary.targetKg !== undefined ? `${row.summary.targetKg} kg` : '—'}</td><td>{row.summary.attention.join(' · ') || '—'}</td></tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Chưa có thành viên nào cập nhật tuần này.</p>}
    </Panel>
  </>;
}
