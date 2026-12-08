import { Title } from '../../../../components/admin/admin-ui';
import { LogBrowser } from '../../../../components/admin/log-browser';
import { assignedMembers } from '../../../../lib/server/admin-auth';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { listMembers } from '../../../../lib/server/admin-service';
import { readLogs } from '../../../../lib/server/audit';

export const dynamic = 'force-dynamic';

export default async function Logs() {
  const admin = await requireAdmin();
  const members = await listMembers(admin);
  const logs = await readLogs({ members: await assignedMembers(admin), limit: 100 });
  return <>
    <Title title="Nhật ký hệ thống" detail="Thay đổi của thành viên, BANA và quản trị viên; truy cập dữ liệu nhạy cảm. Nhật ký không chứa mật khẩu, mã truy cập hay nội dung ảnh." />
    <LogBrowser initial={logs} names={Object.fromEntries(members.map(member => [member.id, member.summary.name || member.email]))} />
  </>;
}
