import { AdminSettings } from '../../../../components/admin/admin-settings';
import { Title } from '../../../../components/admin/admin-ui';
import { listAdmins } from '../../../../lib/server/admin-auth';
import { requireAdmin } from '../../../../lib/server/admin-page';

export const dynamic = 'force-dynamic';

export default async function Settings() {
  const admin = await requireAdmin();
  const admins = admin.role === 'owner' ? await listAdmins() : [];
  return <>
    <Title title="Cài đặt" detail={admin.email} />
    <AdminSettings role={admin.role} admins={admins} />
  </>;
}
