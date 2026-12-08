// Creates a BFit admin account with a mandatory TOTP second factor.
//   npm run admin:create -- --email owner@example.com [--username name] [--role coach|super_admin] [--allow-additional-owner]
// For the initial super admin of BFit Member Beta, prefer `npm run db:seed`.
// The password is read from BFIT_ADMIN_PASSWORD or generated. Credentials are printed
// once to this terminal and are never stored in source code or logs.
import { randomBytes } from 'node:crypto';
import { accountRows } from '../lib/server/account-storage';
import { createAdmin } from '../lib/server/admin-auth';
import { usernamePattern } from '../lib/server/identity';

const args = process.argv.slice(2);
const value = (name: string) => args[args.indexOf(name) + 1];
const email = value('--email')?.trim().toLowerCase();
const role = value('--role') === 'coach' ? 'coach' : 'owner';
const username = args.includes('--username') ? value('--username')?.trim().toLowerCase() : undefined;
if (username !== undefined && !usernamePattern.test(username)) {
  console.error('--username must be 3–32 characters: a–z, 0–9, dot, underscore or hyphen.');
  process.exit(1);
}
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run admin:create -- --email owner@example.com [--role coach]');
  process.exit(1);
}
const password = process.env.BFIT_ADMIN_PASSWORD || randomBytes(18).toString('base64url');
if (password.length < 12) {
  console.error('BFIT_ADMIN_PASSWORD must contain at least 12 characters.');
  process.exit(1);
}
const owners = await accountRows<{ id: string }>(`SELECT id FROM bfit_member.admin_users WHERE role = 'owner'`);
if (role === 'owner' && owners.length && !args.includes('--allow-additional-owner')) {
  console.error('An owner already exists. Create coaches from /admin/settings, or pass --allow-additional-owner.');
  process.exit(1);
}
const created = await createAdmin(email, password, role, username);
if (!created) {
  console.error('This email or username already has an admin account.');
  process.exit(1);
}
console.log(JSON.stringify({ email, username, role: role === 'owner' ? 'super_admin' : role, ...(process.env.BFIT_ADMIN_PASSWORD ? {} : { password }), totpSecret: created.secret, totpUri: created.uri }, null, 2));
console.log('Add the TOTP secret to an authenticator app, then sign in at /admin/login.');
process.exit(0);
