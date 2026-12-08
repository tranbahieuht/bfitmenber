import assert from 'node:assert/strict';
import test from 'node:test';
import { blockedAccess, deliverableEmail, parseIdentifier, placeholderEmail, testAccountsEnabled } from '../lib/server/identity';

test('sign-in identifiers are emails or usernames, normalised to lower case', () => {
  assert.deepEqual(parseIdentifier('  TranBaHieu '), { kind: 'username', value: 'tranbahieu' });
  assert.deepEqual(parseIdentifier('Test1'), { kind: 'username', value: 'test1' });
  assert.deepEqual(parseIdentifier('Member@Example.com'), { kind: 'email', value: 'member@example.com' });
  for (const invalid of ['ab', 'a b', '-lead', 'x'.repeat(33), 'name;drop', 'user@', '@host.vn', '']) assert.equal(parseIdentifier(invalid), undefined, invalid);
});

test('test accounts are enabled only by explicit flag and never on production', () => {
  assert.equal(testAccountsEnabled({}), false);
  assert.equal(testAccountsEnabled({ BFIT_ENABLE_TEST_ACCOUNTS: '1' }), true);
  assert.equal(testAccountsEnabled({ BFIT_ENABLE_TEST_ACCOUNTS: '1', VERCEL_ENV: 'preview' }), true);
  assert.equal(testAccountsEnabled({ BFIT_ENABLE_TEST_ACCOUNTS: '1', VERCEL_ENV: 'production' }), false);
  assert.equal(testAccountsEnabled({ BFIT_ENABLE_TEST_ACCOUNTS: 'true' }), false);
  assert.match(blockedAccess({}), /test_account = 1/);
  assert.doesNotMatch(blockedAccess({ BFIT_ENABLE_TEST_ACCOUNTS: '1' }), /test_account/);
});

test('username-only accounts use an undeliverable placeholder address', () => {
  const email = placeholderEmail('test1', 'test');
  assert.equal(email, 'test1@test.bfit.invalid');
  assert.equal(deliverableEmail(email), false);
  assert.equal(deliverableEmail('member@example.com'), true);
  assert.equal(parseIdentifier(email)?.kind, 'email');
});
