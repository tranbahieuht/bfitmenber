import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminCookie, findAdmin } from './admin-auth';

// For Server Components. Authorisation is always checked on the server: an admin page
// without a valid admin session redirects to sign-in before any data is read.
export async function requireAdmin() {
  const admin = await findAdmin((await cookies()).get(adminCookie)?.value);
  if (!admin) redirect('/admin/login');
  return admin;
}

export async function optionalAdmin() {
  return findAdmin((await cookies()).get(adminCookie)?.value);
}
