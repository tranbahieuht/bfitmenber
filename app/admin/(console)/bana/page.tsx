import { MemberLink, Panel, Title } from '../../../../components/admin/admin-ui';
import styles from '../../../../components/admin/admin.module.css';
import { LogBrowser } from '../../../../components/admin/log-browser';
import { DirectoryWatch } from '../../../../components/admin/directory-watch';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { dashboard, directoryVersion } from '../../../../lib/server/admin-service';
import { readLogs } from '../../../../lib/server/audit';

export const dynamic = 'force-dynamic';

function weekAgo() {
  return Date.now() - 7 * 86_400_000;
}

export default async function BanaMonitoring({ searchParams }: { searchParams: Promise<{ outcome?: string }> }) {
  const admin = await requireAdmin();
  const { outcome } = await searchParams;
  const data = await dashboard(admin);
  const version = directoryVersion(admin, data.members);
  const ids = admin.role === 'owner' ? undefined : data.members.map(member => member.id);
  const filter = (['ok', 'rejected', 'error', 'pending', 'info'] as const).find(value => value === outcome);
  const logs = await readLogs({ source: 'BANA', outcome: filter, members: ids, limit: 100 });
  const week = weekAgo();
  const recent = (await readLogs({ source: 'BANA', members: ids, limit: 200 })).filter(row => row.at > week);
  const count = (value: string) => recent.filter(row => row.outcome === value).length;
  const names = Object.fromEntries(data.members.map(member => [member.id, member.summary.name || member.email]));
  return <>
    <DirectoryWatch adminId={admin.id} version={version} />
    <Title title="BANA Monitoring" detail="Theo dõi các lần BANA xử lý lịch, đề xuất thay đổi hoặc giữ lại lịch cũ." />
    <div className={styles.tiles}>
      {[['Lượt chạy (7 ngày)', recent.length], ['Thành công', count('ok')], ['Chờ duyệt', count('pending')], ['Bị từ chối vì khóa/an toàn', count('rejected')], ['Lỗi', count('error')]]
        .map(([label, value]) => <div key={label} className={`glass-surface ${styles.tile}`}><span>{label}</span><strong>{value}</strong></div>)}
    </div>
    <Panel title={`Chương trình cần xem xét (${data.review.length})`}>
      {data.review.length ? <ul className={styles.list}>{data.review.map(row => <li key={row.id}>
        <MemberLink id={row.id} name={row.summary.name} email={row.email} tab="program" /><small>{row.summary.pending} đề xuất · {row.summary.mode} · {row.summary.locks} khóa</small>
      </li>)}</ul> : <p className={styles.empty}>Không có chương trình nào cần xem xét.</p>}
    </Panel>
    <LogBrowser key={version} initial={logs} names={names} source="BANA" outcome={filter ?? ''} />
  </>;
}
