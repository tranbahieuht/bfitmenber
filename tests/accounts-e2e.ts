// Initial accounts: seeded super admin and test members, username sign-in, roles,
// per-member isolation and the production guard for test accounts.
// Each run uses a new temporary database; no real member data is involved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createServer as createMailServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { chromium, type APIRequestContext, type Browser, type BrowserContext, type Page } from 'playwright';
import { localDay } from '../lib/plan';
import { currentStep, totp } from '../lib/server/admin-auth';

const adminPassword = 'Hieu-isolated-admin-2026';
const testPassword = 'pass123';
const today = localDay();
const profile = {
  goal: 'Khỏe hơn', routine: '', workStart: '09:00', workEnd: '17:00', fixed: '', movement: '', meals: '',
  sleepStart: '22:30', sleepEnd: '06:30', limits: '', rhythm: 'fixed', workDays: [1, 2, 3, 4, 5],
  breakfast: '07:00', lunch: '12:00', dinner: '19:00', movementStyle: 'walk', movementDays: 2, equipment: 'none', goalFocus: 'balance', shareAiContext: false,
};

async function port() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  assert(address && typeof address === 'object');
  listener.close();
  await once(listener, 'close');
  return address.port;
}

for (const backend of ['SQLite', 'PostgreSQL'] as const) test(`Initial accounts, roles and isolation on ${backend}`, { timeout: 240_000 }, async () => {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, 'bfit-accounts-e2e-'));
  const postgres = backend === 'PostgreSQL';
  const db = postgres ? await PGlite.create(join(dir, 'pg')) : undefined;
  const dbPort = postgres ? await port() : 0;
  const socket = db ? new PGLiteSocketServer({ db, port: dbPort, host: '127.0.0.1', maxConnections: 4 }) : undefined;
  const postgresUrl = postgres ? `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres` : '';
  const assignedPort = await port();
  const site = `http://localhost:${assignedPort}`;
  const headers = { origin: site };
  const mail: unknown[] = [];
  const mailServer = createMailServer((request, response) => {
    request.resume();
    request.on('end', () => { mail.push(request.url); response.writeHead(202).end(); });
  }).listen(0, '127.0.0.1');
  await once(mailServer, 'listening');
  const mailAddress = mailServer.address();
  assert(mailAddress && typeof mailAddress === 'object');
  const env = { ...process.env, BFIT_DATA_DIR: dir, BFIT_POSTGRES_URL: '', DATABASE_URL: postgresUrl, BFIT_POSTGRES_POOL_SIZE: '1',
    VERCEL: postgres ? '1' : '', VERCEL_ENV: '', BFIT_APP_ORIGIN: site, BFIT_BANA_URL: '', BFIT_BANA_TOKEN: '', BFIT_OPENAI_API_KEY: '',
    BFIT_OPENAI_MODEL: '', BFIT_ENABLE_TEST_ACCOUNTS: '1', ADMIN_INITIAL_PASSWORD: '', TEST_ACCOUNT_PASSWORD: '',
    BFIT_RESET_MAIL_KEY: 'fixture-key', BFIT_RESET_MAIL_FROM: 'BFit Test <bfit@example.test>',
    BFIT_RESET_MAIL_TEST_URL: `http://127.0.0.1:${mailAddress.port}/send` };
  let child: ReturnType<typeof spawn> | undefined;
  let browser: Browser | undefined;
  let startup = '';
  let active: Page | undefined;

  async function run(args: string[], extra: Record<string, string> = {}) {
    const job = spawn(process.execPath, args, { env: { ...env, ...(postgres ? { BFIT_POSTGRES_URL: postgresUrl } : {}), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    job.stdout.on('data', chunk => { output += String(chunk); });
    job.stderr.on('data', chunk => { output += String(chunk); });
    const [code] = await once(job, 'exit');
    return { code: code as number, output, json: () => JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)) };
  }
  async function sql(query: string, values: unknown[] = []) {
    if (db) return (await db.query(query, values)).rows as Record<string, unknown>[];
    const local = new DatabaseSync(join(dir, 'members.sqlite'));
    try { return local.prepare(query.replaceAll('bfit_member.', '').replace(/\$\d+/g, '?')).all(...values as never[]) as Record<string, unknown>[]; }
    finally { local.close(); }
  }
  async function start(extra: Record<string, string> = {}) {
    const app = spawn(process.execPath, [join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'start',
      '--hostname', '127.0.0.1', '--port', String(assignedPort)], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    child = app;
    startup = '';
    app.stdout.on('data', chunk => { startup = (startup + String(chunk)).slice(-6000); });
    app.stderr.on('data', chunk => { startup = (startup + String(chunk)).slice(-6000); });
    for (let i = 0; i < 100; i++) {
      if (app.exitCode !== null) assert.fail(startup);
      if ((await fetch(site).catch(() => undefined))?.ok) return;
      await delay(150);
    }
    assert.fail(startup);
  }
  async function stop() {
    if (child?.exitCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }

  try {
    if (socket) {
      await socket.start();
      // Mirror a database deployed before migrations 003+: only 001 and 002 applied, no ledger.
      // The seed and the server must bring it up to date on their own, without `db:migrate`.
      for (const file of ['001_member_postgres.sql', '002_password_resets.sql']) await db!.exec(readFileSync(join('migrations', file), 'utf8'));
    }
    // The seed refuses to create the admin without a password from the environment.
    const tsx = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const seed = (args: string[] = [], extra: Record<string, string> = {}) => run([tsx, 'scripts/seed-accounts.mts', ...args], extra);
    const productionSeed = await seed(['--test-accounts'], { VERCEL_ENV: 'production', ADMIN_INITIAL_PASSWORD: adminPassword });
    assert.equal(productionSeed.code, 1);
    assert.match(productionSeed.output, /blocked on Production/);
    const missing = await seed(['--test-accounts']);
    assert.equal(missing.code, 1, missing.output);
    assert.match(missing.output, /ADMIN_INITIAL_PASSWORD/);
    assert.equal((await seed([], { ADMIN_INITIAL_PASSWORD: 'short' })).code, 1);

    const unmarked = randomUUID();
    await sql('INSERT INTO bfit_member.members (id, email, username, salt, verifier, state) VALUES ($1,$2,$3,$4,$5,$6)',
      [unmarked, 'unmarked@example.test', 'test1', 'test-salt', 'test-verifier', '{}']);
    const first = await seed(['--test-accounts'], { ADMIN_INITIAL_PASSWORD: adminPassword });
    assert.equal(first.code, 0, first.output);
    const seeded = first.json();
    assert.equal(seeded.admin.status, 'created');
    assert.equal(seeded.admin.username, 'tranbahieu');
    assert.equal(seeded.admin.role, 'super_admin');
    assert.match(seeded.admin.totpSecret, /^[A-Z2-7]{32}$/);
    if (db) {
      const ledger = await db.query<{ name: string }>('SELECT name FROM bfit_member.schema_migrations ORDER BY name');
      assert.deepEqual(ledger.rows.map(row => row.name), ['001_member_postgres.sql', '002_password_resets.sql', '003_body_admin.sql', '004_accounts.sql', '005_migration_ledger.sql']);
    }
    assert.deepEqual(Object.values(seeded.testAccounts), ['reserved by an existing member; skipped', ...Array(4).fill('created')]);
    assert.deepEqual(await sql('SELECT member_id FROM bfit_member.member_access WHERE member_id = $1', [unmarked]), []);
    await sql('DELETE FROM bfit_member.members WHERE id = $1', [unmarked]);
    const finish = await seed(['--test-accounts']);
    assert.equal(finish.code, 0, finish.output);
    assert.equal(finish.json().testAccounts.test1, 'created');
    assert(!first.output.includes(adminPassword), 'the admin password is never printed');

    // Idempotent: a second run creates nothing and changes nothing.
    const again = await seed(['--test-accounts'], { ADMIN_INITIAL_PASSWORD: adminPassword });
    assert.equal(again.code, 0, again.output);
    assert.equal(again.json().admin.status, 'exists, unchanged');
    assert.equal(again.json().admin.totpSecret, undefined);
    assert.deepEqual(Object.values(again.json().testAccounts), Array(5).fill('exists, unchanged'));
    assert.equal(Number((await sql(`SELECT COUNT(*) AS n FROM bfit_member.admin_users WHERE username = 'tranbahieu'`))[0].n), 1);
    assert.equal(Number((await sql(`SELECT COUNT(*) AS n FROM bfit_member.members WHERE username LIKE 'test%'`))[0].n), 5);
    assert.equal(Number((await sql(`SELECT COUNT(*) AS n FROM bfit_member.member_access WHERE test_account = 1`))[0].n), 5);
    const stored = JSON.stringify(await sql('SELECT * FROM bfit_member.members')) + JSON.stringify(await sql('SELECT * FROM bfit_member.admin_users'));
    assert(!stored.includes(testPassword) && !stored.includes(adminPassword), 'passwords are stored only as scrypt verifiers');

    await start();
    browser = await chromium.launch({ executablePath: process.env.BFIT_TEST_BROWSER || undefined, headless: true });
    const errors: string[] = [];
    const context = async (viewport = { width: 1280, height: 860 }) => {
      const created = await browser!.newContext({ locale: 'vi-VN', viewport, reducedMotion: 'reduce' });
      created.setDefaultTimeout(15_000);
      return created;
    };
    const account = async (http: APIRequestContext) => (await (await http.get(site + '/api/member')).json()).account;
    const memberLogin = (http: APIRequestContext, email: string, password = testPassword) =>
      http.post(site + '/api/session', { headers, data: { action: 'login', email, password } });

    // Super admin signs in with the username, password and TOTP.
    const adminContext = await context();
    const adminPage = await adminContext.newPage();
    active = adminPage;
    adminPage.on('pageerror', error => errors.push(error.message));
    await adminPage.goto(site + '/admin/login');
    await adminPage.getByLabel('Tên đăng nhập hoặc email').fill('TranBaHieu');
    await adminPage.getByLabel('Mật khẩu').fill(adminPassword);
    await adminPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await adminPage.getByLabel('Mã xác thực 6 số').fill(totp(seeded.admin.totpSecret, currentStep()));
    await adminPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await adminPage.getByRole('heading', { name: 'Tổng quan' }).waitFor();
    await adminPage.getByTitle('tranbahieu').waitFor();
    await adminPage.getByText('Super admin', { exact: true }).waitFor();
    const listed = (await (await adminContext.request.get(site + '/api/admin/members')).json()).members as { id: string; username?: string; testAccount: boolean }[];
    assert.deepEqual(listed.filter(row => row.testAccount).map(row => row.username).sort(), ['test1', 'test2', 'test3', 'test4', 'test5']);
    await adminPage.goto(site + '/admin/members');
    assert.equal(await adminPage.getByText('Thử nghiệm', { exact: true }).count(), 5);

    // Only an explicitly configured owner may complete the form with a password alone.
    const [identity] = await sql("SELECT id FROM bfit_member.admin_users WHERE username = 'tranbahieu'");
    const passwordOnlyKey = 'admin-password-only:' + identity.id;
    await sql('INSERT INTO bfit_member.app_keys (name, value) VALUES ($1,$2)', [passwordOnlyKey, 'enabled']);
    const passwordOnly = await context();
    const passwordOnlyPage = await passwordOnly.newPage();
    await passwordOnlyPage.goto(site + '/admin/login');
    await passwordOnlyPage.getByLabel('Tên đăng nhập hoặc email').fill('tranbahieu');
    await passwordOnlyPage.getByLabel('Mật khẩu').fill(adminPassword);
    await passwordOnlyPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await passwordOnlyPage.getByRole('heading', { name: 'Tổng quan' }).waitFor();
    assert.equal((await passwordOnly.request.get(site + '/api/admin/members')).status(), 200);
    await passwordOnly.request.post(site + '/api/admin/session', { headers, data: { action: 'logout' } });
    await sql('DELETE FROM bfit_member.app_keys WHERE name = $1', [passwordOnlyKey]);
    const restoredMfa = await passwordOnly.request.post(site + '/api/admin/session', {
      headers, data: { action: 'login', email: 'tranbahieu', password: adminPassword },
    });
    assert.equal(restoredMfa.status(), 428);
    assert.equal((await passwordOnly.request.get(site + '/api/admin/members')).status(), 401);
    await passwordOnly.close();

    // test1 signs in through the form with the username and lands on onboarding.
    const members: BrowserContext[] = [];
    for (let i = 0; i < 5; i++) members.push(await context());
    const page1 = await members[0].newPage();
    active = page1;
    page1.on('pageerror', error => errors.push(error.message));
    await page1.goto(site + '/#tai-khoan');
    await page1.getByLabel('Tên đăng nhập hoặc email').fill('test1');
    await page1.getByLabel(/Mật khẩu/).fill(testPassword);
    await page1.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page1.waitForURL('**/#bat-dau');
    assert.equal((await account(members[0].request)).state.name, 'Test 1');

    // test2–test5 sign in; usernames are case-insensitive. Wrong passwords fail.
    assert.equal((await memberLogin(members[1].request, 'test2', 'wrong-password')).status(), 401);
    for (let i = 2; i <= 5; i++) {
      const response = await memberLogin(members[i - 1].request, i === 2 ? 'TEST2' : `test${i}`);
      assert.equal(response.status(), 200, await response.text());
    }
    const ids = await Promise.all(members.map(async http => (await account(http.request)).id as string));
    assert.equal(new Set(ids).size, 5, 'each tester is a separate account');

    // Members never reach the admin area.
    for (const member of members.slice(0, 2)) {
      assert.equal((await member.request.get(site + '/api/admin/members')).status(), 401);
      assert.equal((await member.request.patch(`${site}/api/admin/members/${ids[2]}`, { headers, data: { action: 'status', status: 'locked' } })).status(), 401);
    }
    await page1.goto(site + '/admin');
    await page1.waitForURL('**/admin/login');
    assert.equal((await members[0].request.post(site + '/api/admin/session', { headers,
      data: { action: 'login', email: 'test1', password: testPassword, code: '000000' } })).status(), 401, 'member credentials are not admin credentials');

    // Data isolation: profile, programme, BANA memory and photos stay with their owner.
    const one = await account(members[0].request);
    const programmed = await members[0].request.patch(site + '/api/member', { headers, data: {
      action: 'program', accountId: one.id, revision: one.revision, expectedRevision: one.revision, start: today, profile } });
    assert.equal(programmed.status(), 200, await programmed.text());
    const afterProgram = await account(members[0].request);
    const memory = await members[0].request.post(site + '/api/life', { headers, data: { accountId: one.id, revision: afterProgram.revision,
      requestId: randomUUID(), action: { type: 'memory.save', kind: 'movement', value: 'chỉ tập buổi tối', scope: 'planning', active: true } } });
    assert.equal(memory.status(), 200, await memory.text());
    const two = await account(members[1].request);
    assert.equal(two.state.weeks, undefined);
    assert.equal(two.state.profile, undefined);
    assert.equal(two.state.life?.memories, undefined);
    assert.equal((await account(members[0].request)).state.life.memories[0].value, 'chỉ tập buổi tối');
    const crossLife = await members[1].request.post(site + '/api/life', { headers, data: { accountId: one.id, revision: afterProgram.revision + 1,
      requestId: randomUUID(), action: { type: 'memory.save', kind: 'movement', value: 'ghi đè', scope: 'planning', active: true } } });
    assert.equal(crossLife.status(), 403);
    const crossPut = await members[1].request.put(site + '/api/member', { headers, data: { accountId: one.id, revision: two.revision, state: two.state } });
    assert.equal(crossPut.status(), 403);
    const jpeg = Buffer.from(await page1.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 200; canvas.height = 260;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#556070'; context.fillRect(0, 0, 200, 260);
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    }), 'base64');
    const upload = await members[0].request.post(site + '/api/body', { headers, multipart: { angle: 'front', photo: { name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg } } });
    assert.equal(upload.status(), 200, await upload.text());
    const photo = (await upload.json()).photos[0];
    assert.equal((await (await members[1].request.get(site + '/api/body')).json()).photos.length, 0);
    assert.equal((await members[1].request.get(site + photo.url)).status(), 404);
    assert.equal((await members[0].request.get(site + photo.url)).status(), 200);
    assert.equal((await account(members[0].request)).id, one.id);

    // Admin creates a username-only member, locks and unlocks, and resets a password.
    // Undeliverable addresses never produce mail; the single-use link is shown once instead.
    const createdResponse = await adminContext.request.post(site + '/api/admin/members', { headers, data: { username: 'member6', name: 'Thành viên 6' } });
    assert.equal(createdResponse.status(), 201, await createdResponse.text());
    const created = await createdResponse.json();
    assert.equal(created.delivered, false);
    assert.match(created.link, /#dat-lai-mat-khau\?ma=/);
    assert.equal((await adminContext.request.post(site + '/api/admin/members', { headers, data: { username: 'member6', name: 'Trùng' } })).status(), 409);
    const token = (link: string) => new URLSearchParams(new URL(link, site).hash.split('?')[1]).get('ma');
    const sixth = await context();
    assert.equal((await memberLogin(sixth.request, 'member6', 'Member6-new-password')).status(), 401, 'invited accounts need activation');
    const activated = await sixth.request.post(site + '/api/session', { headers, data: { action: 'reset-password', token: token(created.link), password: 'Member6-new-password' } });
    assert.equal(activated.status(), 200, await activated.text());
    assert.equal((await memberLogin(sixth.request, 'member6', 'Member6-new-password')).status(), 200);
    const memberSix = await account(sixth.request);
    assert.equal(memberSix.state.name, 'Thành viên 6');

    const adminPatch = (id: string, data: object) => adminContext.request.patch(`${site}/api/admin/members/${id}`, { headers, data });
    assert.equal((await adminPatch(ids[2], { action: 'status', status: 'locked' })).status(), 200);
    assert.equal(await account(members[2].request), null, 'locking ends the session');
    assert.equal((await memberLogin(members[2].request, 'test3')).status(), 401);
    assert.equal((await adminPatch(ids[2], { action: 'status', status: 'active' })).status(), 200);
    assert.equal((await memberLogin(members[2].request, 'test3')).status(), 200);

    const reset = await adminPatch(ids[3], { action: 'reset' });
    assert.equal(reset.status(), 200, await reset.text());
    const resetLink = (await reset.json()).reset;
    assert.equal(resetLink.delivered, false);
    const redeemed = await members[3].request.post(site + '/api/session', { headers, data: { action: 'reset-password', token: token(resetLink.link), password: 'Test4-renewed-password' } });
    assert.equal(redeemed.status(), 200, await redeemed.text());
    assert.equal((await memberLogin(members[3].request, 'test4')).status(), 401, 'the old password stops working');
    assert.equal((await memberLogin(members[3].request, 'test4', 'Test4-renewed-password')).status(), 200);
    assert.equal(mail.length, 0, 'no mail is sent to placeholder addresses');
    const audit = await (await adminContext.request.get(`${site}/api/admin/logs?member=${ids[3]}`)).json();
    assert(audit.logs.some((row: { event: string }) => row.event === 'member.reset'));
    assert(!JSON.stringify(audit).includes('ma='), 'reset tokens are not logged');
    assert.deepEqual(errors, []);

    // Test accounts are refused on production and without the explicit flag; real members are not affected.
    for (const blocked of [{ VERCEL_ENV: 'production' }, { BFIT_ENABLE_TEST_ACCOUNTS: '' }] as Record<string, string>[]) {
      await stop();
      await start(blocked);
      assert.equal(await account(members[4].request), null, `existing test sessions end (${JSON.stringify(blocked)})`);
      assert.equal((await memberLogin(members[4].request, 'test5')).status(), 401);
      assert.equal((await memberLogin(sixth.request, 'member6', 'Member6-new-password')).status(), 200);
      assert.equal((await adminContext.request.get(site + '/api/admin/members')).status(), 200);
    }
    if (postgres) {
      await stop();
      const closedPort = await port();
      await start({ BFIT_POSTGRES_URL: `postgres://fixture:fixture@127.0.0.1:${closedPort}/postgres` });
      const unavailable = await memberLogin(sixth.request, 'member6', 'Member6-new-password');
      assert.equal(unavailable.status(), 503, 'database unavailability is handled without an in-memory fallback');
      assert.match(await unavailable.text(), /Dịch vụ lưu dữ liệu/);
      await stop();
      await start();
      assert.equal((await memberLogin(sixth.request, 'member6', 'Member6-new-password')).status(), 200);
      assert.equal((await account(sixth.request)).state.name, memberSix.state.name);
    }
  } catch (error) {
    if (startup) console.error(startup.slice(-3000));
    if (active) console.error(active.url(), (await active.locator('body').innerText().catch(() => '')).slice(0, 1500));
    throw error;
  } finally {
    await browser?.close();
    await stop();
    await socket?.stop();
    await db?.close();
    await new Promise<void>((done, reject) => mailServer.close(error => error ? reject(error) : done()));
    if (dirname(resolve(dir)) === base && basename(dir).startsWith('bfit-accounts-e2e-')) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
