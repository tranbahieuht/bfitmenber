// Seeds the initial BFit Member Beta accounts. Safe to run repeatedly: existing
// accounts are left untouched unless a reset flag is given.
//
//   ADMIN_INITIAL_PASSWORD=… npm run db:seed                      super admin only
//   ADMIN_INITIAL_PASSWORD=… npm run db:seed -- --test-accounts   plus test1…test5
//   ADMIN_INITIAL_PASSWORD=… npm run db:seed -- --reset-admin     new password and TOTP for the admin
//   npm run db:seed -- --test-accounts --reset-test-passwords     test passwords back to the default
//
// Target database: BFIT_POSTGRES_URL (run `npm run db:migrate` first), otherwise local SQLite.
// The admin password is read from the environment and never stored in source or printed.
// Test accounts sign in only where the server sets BFIT_ENABLE_TEST_ACCOUNTS=1 and never on production.
import { randomBytes, randomUUID } from 'node:crypto';
import { accountRows, accountTransaction } from '../lib/server/account-storage';
import { derive } from '../lib/server/accounts';
import { createAdmin, resetAdminCredentials } from '../lib/server/admin-auth';
import { placeholderEmail, testAccountsEnabled, usernamePattern } from '../lib/server/identity';
import { writeSummary } from '../lib/server/member-summary';
import { initialMember } from '../lib/member-data';

const args = new Set(process.argv.slice(2));
const report: Record<string, unknown> = {};
const fail = (message: string) => { console.error(message); process.exit(1); };

const adminUsername = (process.env.ADMIN_INITIAL_USERNAME || 'tranbahieu').toLowerCase();
if (!usernamePattern.test(adminUsername)) fail('ADMIN_INITIAL_USERNAME must be 3–32 characters: a–z, 0–9, dot, underscore or hyphen.');
const adminPassword = process.env.ADMIN_INITIAL_PASSWORD ?? '';
if (args.has('--test-accounts') && !testAccountsEnabled()) {
  fail('Test account seeding requires BFIT_ENABLE_TEST_ACCOUNTS=1 on an isolated local database or Preview. It is blocked on Production.');
}

const [existingAdmin] = await accountRows<{ id: string; role: string }>('SELECT id, role FROM bfit_member.admin_users WHERE username = $1', [adminUsername])
  .catch(() => fail('Cannot reach the account database, or migration 004 is missing. Run `npm run db:migrate` for PostgreSQL first.') as never);
if (existingAdmin && existingAdmin.role !== 'owner') fail('The initial username belongs to a different admin role. Use an unused username.');
if (!existingAdmin || args.has('--reset-admin')) {
  if (adminPassword.length < 12) fail('Set ADMIN_INITIAL_PASSWORD (at least 12 characters) to create or reset the super admin.');
  if (existingAdmin) {
    const reset = await resetAdminCredentials(existingAdmin.id, adminPassword);
    report.admin = { username: adminUsername, role: 'super_admin', status: 'credentials reset', totpSecret: reset?.secret, totpUri: reset?.uri };
  } else {
    const email = (process.env.ADMIN_INITIAL_EMAIL || placeholderEmail(adminUsername, 'admin')).toLowerCase();
    const created = await createAdmin(email, adminPassword, 'owner', adminUsername);
    if (!created) fail(`The email ${email} already belongs to another admin. Set ADMIN_INITIAL_EMAIL.`);
    report.admin = { username: adminUsername, role: 'super_admin', status: 'created', totpSecret: created!.secret, totpUri: created!.uri };
  }
} else {
  report.admin = { username: adminUsername, role: 'super_admin', status: 'exists, unchanged' };
}

if (args.has('--test-accounts')) {
  const password = process.env.TEST_ACCOUNT_PASSWORD || 'pass123';
  const reset = args.has('--reset-test-passwords');
  const accounts: Record<string, string> = {};
  for (let index = 1; index <= 5; index++) {
    const username = `test${index}`;
    const salt = randomBytes(16).toString('hex');
    const verifier = (await derive(password, salt)).toString('hex');
    accounts[username] = await accountTransaction(async query => {
      const [existing] = await query<{ id: string; test_account: number }>(`SELECT m.id, a.test_account FROM bfit_member.members m
        LEFT JOIN bfit_member.member_access a ON a.member_id = m.id WHERE m.username = $1`, [username]);
      const now = Date.now();
      if (existing) {
        if (Number(existing.test_account) !== 1) return 'reserved by an existing member; skipped';
        if (reset) {
          await query('UPDATE bfit_member.members SET salt = $1, verifier = $2 WHERE id = $3', [salt, verifier, existing.id]);
          await query('DELETE FROM bfit_member.sessions WHERE member_id = $1', [existing.id]);
          return 'exists, password reset';
        }
        return 'exists, unchanged';
      }
      const id = randomUUID();
      const state = { ...initialMember, name: `Test ${index}`, sample: false as const };
      await query('INSERT INTO bfit_member.members (id, email, username, salt, verifier, state) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, placeholderEmail(username, 'test'), username, salt, verifier, JSON.stringify(state)]);
      await query(`INSERT INTO bfit_member.member_access (member_id, status, created_at, created_by, updated_at, test_account)
        VALUES ($1,'active',$2,'seed',$2,1)`, [id, now]);
      await writeSummary(query, id, state, false);
      return 'created';
    });
  }
  report.testAccounts = accounts;
}

console.log(JSON.stringify(report, null, 2));
if ((report.admin as { totpSecret?: string }).totpSecret) {
  console.log('Add the TOTP secret to an authenticator app now; it is shown only once. Sign in at /admin/login.');
}
process.exit(0);
