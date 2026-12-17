import { AdminShell } from '../../../components/admin/admin-shell';
import { requireAdmin } from '../../../lib/server/admin-page';

// Every console page is rendered only after the admin session is verified on the server.
export default async function AdminConsole({ children }: Readonly<{ children: React.ReactNode }>) {
  const admin = await requireAdmin();
  return <AdminShell key={admin.id} email={admin.email} role={admin.role}>{children}</AdminShell>;
}
