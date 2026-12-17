import { Title } from '../../../../components/admin/admin-ui';
import { MemberDirectory } from '../../../../components/admin/member-directory';
import { DirectoryWatch } from '../../../../components/admin/directory-watch';
import { listAdmins } from '../../../../lib/server/admin-auth';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { directoryVersion, listMembers } from '../../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';
export default async function Members() {
  const admin = await requireAdmin();
  const members = await listMembers(admin);
  const coaches = admin.role === 'owner' ? (await listAdmins()).filter(item => item.role === 'coach' && item.status === 'active')
    .map(({ id, email }) => ({ id, email })) : undefined;
  return <>
    <DirectoryWatch adminId={admin.id} version={directoryVersion(admin, members)} />
    <Title title="Thành viên" detail="Tạo, tìm kiếm và quản lý tài khoản thành viên." />
    <MemberDirectory rows={members} coaches={coaches} />
  </>;
}
