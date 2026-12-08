import { Title } from '../../../../components/admin/admin-ui';
import { MemberDirectory } from '../../../../components/admin/member-directory';
import { requireAdmin } from '../../../../lib/server/admin-page';
import { listMembers } from '../../../../lib/server/admin-service';

export const dynamic = 'force-dynamic';
const filters = ['all', 'attention', 'active', 'invited', 'locked', 'supervised', 'deletion'] as const;

export default async function Members({ searchParams }: { searchParams: Promise<{ loc?: string }> }) {
  const admin = await requireAdmin();
  const { loc } = await searchParams;
  const filter = filters.find(item => item === loc) ?? 'all';
  return <>
    <Title title="Thành viên" detail="Tạo, tìm kiếm và quản lý tài khoản. Mật khẩu không bao giờ hiển thị cho quản trị viên." />
    <MemberDirectory initial={await listMembers(admin)} initialFilter={filter} />
  </>;
}
