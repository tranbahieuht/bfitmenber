// Sign-in identifiers. A value containing "@" is an email; anything else is a username.
export const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export type Identifier = { kind: 'email'; value: string } | { kind: 'username'; value: string };

export function parseIdentifier(input: string): Identifier | undefined {
  const value = input.trim().toLowerCase();
  if (value.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254 ? { kind: 'email', value } : undefined;
  return usernamePattern.test(value) ? { kind: 'username', value } : undefined;
}

// Test accounts work only where explicitly enabled, and never on the production deployment.
export function testAccountsEnabled(env: Record<string, string | undefined> = process.env) {
  return env.BFIT_ENABLE_TEST_ACCOUNTS === '1' && env.VERCEL_ENV !== 'production';
}

// The SQL condition (on member_access alias `a`) that blocks sign-in and sessions.
// Constant text only: no request value is ever interpolated.
export function blockedAccess(env: Record<string, string | undefined> = process.env) {
  return testAccountsEnabled(env) ? "a.status = 'locked'" : "(a.status = 'locked' OR a.test_account = 1)";
}

// Placeholder mailbox for accounts that sign in with a username only. The reserved
// .invalid domain can never receive mail, so no message leaves the system.
export function placeholderEmail(username: string, scope: 'member' | 'admin' | 'test') {
  return `${username}@${scope}.bfit.invalid`;
}

export function deliverableEmail(email: string) {
  return !email.endsWith('.invalid');
}
