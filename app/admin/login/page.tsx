import { redirect } from 'next/navigation';
import { AdminLogin } from '../../../components/admin/admin-login';
import { optionalAdmin } from '../../../lib/server/admin-page';

export default async function AdminLoginPage() {
  if (await optionalAdmin()) redirect('/admin');
  return <AdminLogin />;
}
