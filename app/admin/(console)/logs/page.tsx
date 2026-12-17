import { Title } from '../../../../components/admin/admin-ui';
import { LogBrowser } from '../../../../components/admin/log-browser';
import { DirectoryWatch } from '../../../../components/admin/directory-watch';
import { assignedMembers } from '../../../../lib/server/admin-auth';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { directoryVersion, listMembers } from '../../../../lib/server/admin-service';
import { readLogs } from '../../../../lib/server/audit';

export const dynamic = 'force-dynamic';

export default async function Logs() {
  const admin = await requireAdmin();
  const members = await listMembers(admin);
  const version = directoryVersion(admin, members);
  const logs = await readLogs({ members: await assignedMembers(admin), limit: 100 });
  return <>
    <DirectoryWatch adminId={admin.id} version={version} />
    <Title title="Nhật ký hệ thống" detail="Các thay đổi và lượt truy cập dữ liệu nhạy cảm. Nhật ký không chứa mật khẩu, mã truy cập hay nội dung ảnh." />
    <LogBrowser key={version} initial={logs} names={Object.fromEntries(members.map(member => [member.id, member.summary.name || member.email]))} />
  </>;
}
