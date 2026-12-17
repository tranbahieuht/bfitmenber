// End-to-end coverage for body tracking, BFit Admin and BANA governance.
// Every run uses a fresh temporary database (SQLite file or in-process PGlite); no real member data is touched.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
import { chromium, type APIRequestContext, type Browser, type Page } from 'playwright';
import { bodyWeek } from '../lib/body';
import { planFor, type MemberState } from '../lib/member-data';
import { nextProgramStart } from '../lib/onboarding';
import { localDay, mondayOf, shiftDay, type Activity, type DayPlan } from '../lib/plan';
import { currentStep, totp } from '../lib/server/admin-auth';

const memberPassword = 'BFit-isolated-member-2026';
const ownerEmail = 'owner@example.test';
const ownerPassword = 'Owner-isolated-testing-2026';
const today = localDay();
const week = bodyWeek();
const profile = {
  goal: 'Khỏe và bền hơn', routine: '', workStart: '09:00', workEnd: '17:00', fixed: '', movement: '', meals: '',
  sleepStart: '22:30', sleepEnd: '06:30', limits: '', rhythm: 'fixed', workDays: [1, 2, 3, 4, 5],
  breakfast: '07:00', lunch: '12:00', dinner: '19:00', movementStyle: 'bodyweight', movementDays: 3, equipment: 'none', goalFocus: 'move', shareAiContext: false,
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

async function noHorizontalOverflow(page: Page) {
  const [scroll, width, culprit] = await page.evaluate(() => {
    window.scrollTo(0, window.scrollY);
    const limit = window.innerWidth;
    // The deepest element that reaches past the viewport, to make a failure actionable.
    const wide = [...document.querySelectorAll<HTMLElement>('body *')].filter(element => element.getBoundingClientRect().right > limit + 1);
    const deep = [...document.querySelectorAll<HTMLElement>('body *')].filter(element => element.scrollWidth > limit + 1);
    const last = wide.at(-1) ?? deep.at(-1);
    const chain: string[] = [];
    for (let node: HTMLElement | null = last ?? null; node && chain.length < 8; node = node.parentElement) {
      const box = node.getBoundingClientRect();
      chain.push(`${node.tagName}.${String(node.className).slice(0, 40)}[${Math.round(box.left)}..${Math.round(box.right)} sw${node.scrollWidth}]`);
    }
    return [document.documentElement.scrollWidth, limit, chain.join(' < ')] as const;
  });
  assert(scroll <= width + 1, `page overflows horizontally: ${scroll} > ${width} at ${page.url()} — ${culprit}`);
}

for (const backend of ['SQLite', 'PostgreSQL'] as const) test(`Body tracking, BFit Admin and BANA governance on ${backend}`, { timeout: 240_000 }, async () => {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, 'bfit-admin-e2e-'));
  const postgres = backend === 'PostgreSQL';
  const db = postgres ? await PGlite.create(join(dir, 'pg')) : undefined;
  const dbPort = postgres ? await port() : 0;
  const socket = db ? new PGLiteSocketServer({ db, port: dbPort, host: '127.0.0.1', maxConnections: 4 }) : undefined;
  const postgresUrl = postgres ? `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres` : '';
  const assignedPort = await port();
  const site = `http://localhost:${assignedPort}`;
  const headers = { origin: site };
  const mail: { to: string[]; text: string; subject?: string }[] = [];
  const mailServer = createMailServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => { mail.push(JSON.parse(body)); response.writeHead(202).end(); });
  }).listen(0, '127.0.0.1');
  await once(mailServer, 'listening');
  const mailAddress = mailServer.address();
  assert(mailAddress && typeof mailAddress === 'object');
  const env = { ...process.env, BFIT_DATA_DIR: dir, BFIT_POSTGRES_URL: '', DATABASE_URL: postgresUrl, BFIT_POSTGRES_POOL_SIZE: '1', VERCEL: postgres ? '1' : '',
    BFIT_APP_ORIGIN: site, BFIT_BANA_URL: '', BFIT_BANA_TOKEN: '', BFIT_OPENAI_API_KEY: '', BFIT_OPENAI_MODEL: '', BFIT_MEDIA_SECRET: '',
    BFIT_RESET_MAIL_KEY: 'fixture-key', BFIT_RESET_MAIL_FROM: 'BFit Test <bfit@example.test>',
    BFIT_RESET_MAIL_TEST_URL: `http://127.0.0.1:${mailAddress.port}/send` };
  let child: ReturnType<typeof spawn> | undefined;
  let browser: Browser | undefined;
  let startup = '';
  // The page under test, printed when an assertion fails to make CI failures readable.
  let active: Page | undefined;

  async function run(args: string[], extra: Record<string, string> = {}) {
    const job = spawn(process.execPath, args, { env: { ...env, ...(postgres ? { BFIT_POSTGRES_URL: postgresUrl } : {}), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    job.stdout.on('data', chunk => { output += String(chunk); });
    job.stderr.on('data', chunk => { output += String(chunk); });
    const [code] = await once(job, 'exit');
    return { code: code as number, output };
  }
  async function sql(query: string, values: unknown[] = []) {
    if (db) return (await db.query(query, values)).rows as Record<string, unknown>[];
    const local = new DatabaseSync(join(dir, 'members.sqlite'));
    try {
      const statement = local.prepare(query.replaceAll('bfit_member.', '').replace(/\$\d+/g, '?'));
      return /^\s*select/i.test(query) ? statement.all(...values as never[]) as Record<string, unknown>[] : (statement.run(...values as never[]), []);
    } finally { local.close(); }
  }

  try {
    if (socket) {
      await socket.start();
      const migrated = await run(['scripts/migrate-postgres.mjs'], { BFIT_POSTGRES_URL: postgresUrl });
      assert.equal(migrated.code, 0, migrated.output);
      const repeated = await run(['scripts/migrate-postgres.mjs'], { BFIT_POSTGRES_URL: postgresUrl });
      assert.equal(repeated.code, 0, repeated.output);
      assert.match(repeated.output, /0 applied, 5 tracked/);
    }

    // §12 First admin: created from the command line, never from source code. Credentials are printed once.
    const tsx = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const ownerScript = await run([tsx, 'scripts/create-admin.mts', '--email', ownerEmail], { BFIT_ADMIN_PASSWORD: ownerPassword });
    assert.equal(ownerScript.code, 0, ownerScript.output);
    const owner = JSON.parse(ownerScript.output.slice(ownerScript.output.indexOf('{'), ownerScript.output.lastIndexOf('}') + 1));
    assert.equal(owner.password, undefined, 'a password given through the environment is never echoed');
    assert.match(owner.totpSecret, /^[A-Z2-7]{32}$/);
    const secondOwner = await run([tsx, 'scripts/create-admin.mts', '--email', 'another@example.test'], { BFIT_ADMIN_PASSWORD: ownerPassword });
    assert.equal(secondOwner.code, 1, 'a second owner needs an explicit flag');
    const stored = await sql(`SELECT verifier, mfa FROM bfit_member.admin_users WHERE email = $1`, [ownerEmail]);
    assert.equal(stored.length, 1);
    assert(!JSON.stringify(stored).includes(ownerPassword), 'admin password is never stored in plain text');

    const app = spawn(process.execPath, [join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'start',
      '--hostname', '127.0.0.1', '--port', String(assignedPort)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = app;
    app.stdout.on('data', chunk => { startup = (startup + String(chunk)).slice(-6000); });
    app.stderr.on('data', chunk => { startup = (startup + String(chunk)).slice(-6000); });
    for (let i = 0; i < 100; i++) {
      if (app.exitCode !== null) assert.fail(startup);
      if ((await fetch(site).catch(() => undefined))?.ok) break;
      await delay(150);
    }

    browser = await chromium.launch({ executablePath: process.env.BFIT_TEST_BROWSER || undefined, headless: true });
    const errors: string[] = [];
    const context = async (viewport = { width: 1440, height: 900 }) => {
      const created = await browser!.newContext({ locale: 'vi-VN', viewport, reducedMotion: 'reduce' });
      created.setDefaultTimeout(15_000);
      return created;
    };
    const anonymous = await context();
    const memberA = await context();
    const memberB = await context({ width: 390, height: 844 });
    const ownerContext = await context();
    const coachContext = await context();
    const account = async (http: APIRequestContext) => (await (await http.get(site + '/api/member')).json()).account as { id: string; revision: number; state: MemberState } | null;
    const detail = async (id: string, http = ownerContext.request) => {
      const response = await http.get(`${site}/api/admin/members/${id}`);
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const adminPatch = (id: string, data: object, http = ownerContext.request) => http.patch(`${site}/api/admin/members/${id}`, { headers, data });

    // §9 Unauthenticated and ordinary users cannot reach the admin area.
    const anonymousPage = await anonymous.newPage();
    await anonymousPage.goto(site + '/admin');
    await anonymousPage.waitForURL('**/admin/login');
    assert.equal((await anonymous.request.get(site + '/api/admin/members')).status(), 401);
    assert.equal((await anonymous.request.post(site + '/api/admin/members', { headers, data: { email: 'x@example.test', name: 'X' } })).status(), 401);
    const robots = await anonymous.request.get(site + '/admin/login');
    assert.match(await robots.text(), /noindex/);
    assert.equal(robots.headers()['x-frame-options'], 'DENY');
    assert.equal(robots.headers()['referrer-policy'], 'no-referrer');

    const emailA = `${randomUUID()}@example.test`;
    const registered = await memberA.request.post(site + '/api/session', { headers, data: { action: 'register', email: emailA, name: 'Thành viên A', password: memberPassword } });
    assert.equal(registered.status(), 200, await registered.text());
    assert.equal((await memberA.request.get(site + '/api/admin/members')).status(), 401);
    assert.equal((await memberA.request.get(site + '/api/admin/logs')).status(), 401);
    const memberPage = await memberA.newPage();
    memberPage.on('pageerror', error => errors.push(error.message));
    await memberPage.goto(site + '/#hom-nay');
    await memberPage.locator('.account-sidebar a').waitFor();
    assert.equal(await memberPage.locator('a[href^="/admin"]').count(), 0, 'the member interface never links to admin');
    await memberPage.goto(site + '/admin/members');
    await memberPage.waitForURL('**/admin/login');
    const accountA = (await account(memberA.request))!;

    // §4 Owner signs in with password and TOTP. A wrong code is refused.
    const ownerPage = await ownerContext.newPage();
    active = ownerPage;
    ownerPage.on('pageerror', error => errors.push(error.message));
    await ownerPage.goto(site + '/admin/login');
    await ownerPage.getByLabel('Tên đăng nhập hoặc email').fill(ownerEmail);
    await ownerPage.getByLabel('Mật khẩu').fill(ownerPassword);
    assert.equal(await ownerPage.getByLabel('Mã xác thực 6 số').count(), 0);
    await ownerPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await ownerPage.getByLabel('Mã xác thực 6 số').waitFor();
    assert.equal((await ownerContext.request.get(site + '/api/admin/members')).status(), 401);
    const step = currentStep();
    await ownerPage.getByLabel('Mã xác thực 6 số').fill(totp(owner.totpSecret, step + 9));
    await ownerPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await ownerPage.getByText('Thông tin đăng nhập hoặc mã xác thực chưa đúng.').waitFor();
    assert.equal(ownerPage.url(), site + '/admin/login');
    await ownerPage.getByLabel('Mã xác thực 6 số').fill(totp(owner.totpSecret, step));
    await ownerPage.getByRole('button', { name: 'Đăng nhập' }).click();
    await ownerPage.getByRole('heading', { name: 'Tổng quan' }).waitFor();
    const cookie = (await ownerContext.cookies()).find(item => item.name === 'bfit_admin');
    assert(cookie?.httpOnly && cookie.sameSite === 'Strict');
    for (const title of ['Tổng quan', 'Thành viên', 'Chương trình', 'Tiến trình', 'BANA Monitoring', 'Nhật ký hệ thống', 'Cài đặt']) {
      await ownerPage.getByRole('navigation', { name: 'Quản trị' }).getByRole('link', { name: title }).waitFor();
    }
    await ownerPage.goto(site + '/admin/programs');
    await ownerPage.getByText('Không có đề xuất nào chờ duyệt.').waitFor();

    // §4 Admin creates a member. A network failure shows an error and creates nothing.
    const invited = `${randomUUID()}@example.test`;
    await ownerPage.goto(site + '/admin/members');
    await ownerPage.getByRole('link', { name: 'Thành viên A' }).waitFor();
    await ownerPage.getByRole('button', { name: 'Tạo thành viên' }).click();
    await ownerPage.getByLabel('Email').fill(invited);
    await ownerPage.getByLabel('Tên hiển thị').fill('Thành viên B');
    await ownerPage.getByLabel('Nghề nghiệp').fill('Kế toán');
    await ownerPage.getByLabel('Chiều cao (cm)').fill('170');
    await ownerPage.getByLabel('Cân nặng (kg)').fill('70.5');
    await ownerPage.route('**/api/admin/members', route => route.request().method() === 'POST' ? route.abort() : route.continue());
    await ownerPage.getByRole('button', { name: 'Tạo và gửi lời mời' }).click();
    await ownerPage.getByText('Không kết nối được máy chủ', { exact: false }).waitFor();
    await ownerPage.unroute('**/api/admin/members');
    await ownerPage.getByRole('button', { name: 'Tạo và gửi lời mời' }).click();
    await ownerPage.getByText('Lời mời kích hoạt đã được gửi tới email thành viên.').waitFor();
    assert.equal(mail.length, 1);
    assert.deepEqual(mail[0].to, [invited]);
    const link = mail[0].text.match(/http:\/\/localhost[^\s]+/)?.[0];
    assert(link, mail[0].text);
    const listResponse = await ownerContext.request.get(site + '/api/admin/members');
    assert.equal(listResponse.status(), 200);
    const list = await listResponse.json();
    const rowB = list.members.find((row: { email: string }) => row.email === invited);
    assert.equal(rowB.status, 'invited');
    assert(!JSON.stringify(list).includes('verifier') && !JSON.stringify(list).includes('salt'), 'admins never receive password material');

    // A username-only account can also sign in immediately with an initial password.
    const directUsername = 'member-with-password';
    const directInput = { username: directUsername, name: 'Thành viên đăng nhập ngay', password: memberPassword };
    const invalid = await ownerContext.request.post(site + '/api/admin/members', { headers, data: { ...directInput, password: 'short' } });
    assert.equal(invalid.status(), 400);
    await ownerPage.getByRole('button', { name: 'Tạo thành viên' }).click();
    await ownerPage.getByLabel('Tên đăng nhập', { exact: true }).fill(directUsername);
    await ownerPage.getByLabel('Tên hiển thị').fill(directInput.name);
    await ownerPage.getByLabel('Cách kích hoạt').selectOption('password');
    const initialPassword = ownerPage.getByLabel('Mật khẩu ban đầu', { exact: true });
    assert.equal(await initialPassword.getAttribute('type'), 'password');
    await initialPassword.fill(memberPassword);
    const directResponse = ownerPage.waitForResponse(response => response.url() === site + '/api/admin/members' && response.request().method() === 'POST');
    await ownerPage.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    const directCreated = await directResponse;
    assert.equal(directCreated.status(), 201);
    const direct = await directCreated.json();
    assert.deepEqual(direct, { id: direct.id, status: 'active' });
    await ownerPage.getByText('Thành viên có thể đăng nhập ngay.', { exact: true }).waitFor();
    await ownerPage.getByRole('row').filter({ hasText: directUsername }).getByText('Đang hoạt động', { exact: true }).waitFor();
    assert.equal(mail.length, 1);
    assert.equal((await ownerContext.request.post(site + '/api/admin/members', { headers, data: directInput })).status(), 409);
    const directMember = await context();
    const directPage = await directMember.newPage();
    await directPage.goto(site + '/#tai-khoan');
    await directPage.getByLabel('Tên đăng nhập hoặc email').fill(directUsername);
    await directPage.getByLabel(/Mật khẩu/).fill(memberPassword);
    await directPage.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await directPage.waitForURL('**/#bat-dau');
    assert.equal((await account(directMember.request))?.id, direct.id);
    assert.equal((await directMember.request.get(site + '/api/admin/members')).status(), 401);
    await directMember.close();

    // §11 Member activation and sign-in.
    assert.equal((await memberB.request.post(site + '/api/session', { headers, data: { action: 'login', email: invited, password: memberPassword } })).status(), 401);
    const pageB = await memberB.newPage();
    active = pageB;
    pageB.on('pageerror', error => errors.push(error.message));
    await pageB.goto(link);
    await pageB.getByLabel('Mật khẩu mới', { exact: true }).fill(memberPassword);
    await pageB.getByLabel('Nhập lại mật khẩu mới').fill(memberPassword);
    await pageB.getByRole('button', { name: 'Đổi mật khẩu' }).click();
    await pageB.getByText('Đã đổi mật khẩu. Bạn có thể đăng nhập lại.').waitFor();
    const login = await memberB.request.post(site + '/api/session', { headers, data: { action: 'login', email: invited, password: memberPassword } });
    assert.equal(login.status(), 200, await login.text());
    let b = (await account(memberB.request))!;
    assert.equal(b.state.name, 'Thành viên B');
    assert.equal(b.state.life?.profile?.weightKg, 70.5);
    assert.equal(b.state.body?.weeks?.[week]?.weightKg, 70.5);
    const programmed = await memberB.request.patch(site + '/api/member', { headers, data: {
      action: 'program', accountId: b.id, revision: b.revision, expectedRevision: b.revision, start: today, profile } });
    assert.equal(programmed.status(), 200, await programmed.text());
    b = (await account(memberB.request))!;
    assert(b.state.weeks?.[today], 'first programme created');

    // §2 Account page opened from the account entry at the bottom left (mobile viewport here).
    await pageB.goto(site + '/#hom-nay');
    await pageB.reload();
    await pageB.locator('a[href="#cai-dat?muc=ho-so"]:visible').first().click();
    await pageB.getByRole('heading', { name: 'Body Profile' }).waitFor();
    assert.equal(await pageB.getByLabel('Chiều cao (cm)').inputValue(), '170');
    await pageB.getByLabel('Ngày sinh').fill('1994-05-01');
    await pageB.getByLabel('Cân nặng mục tiêu (nếu có)').fill('66');
    await pageB.getByRole('button', { name: 'Lưu hồ sơ' }).click();
    await pageB.getByText('Đã lưu hồ sơ.', { exact: false }).waitFor();
    b = (await account(memberB.request))!;
    assert.equal(b.state.body?.profile?.targetKg, 66);
    assert.equal(b.state.body?.profile?.birthDate, '1994-05-01');
    const privateDetail = await detail(b.id);
    assert.equal(privateDetail.member.state.profile, undefined);
    assert.equal(privateDetail.member.state.body, undefined);
    assert.deepEqual(privateDetail.member.state.days, {});
    assert.deepEqual(privateDetail.versions, []);
    assert.equal((await adminPatch(b.id, { action: 'mode', expectedRevision: b.revision, mode: 'MANUAL' })).status(), 403);
    await Promise.all([
      pageB.waitForResponse(response => response.url().endsWith('/api/member') && response.request().method() === 'PATCH' && response.ok()),
      pageB.getByRole('checkbox', { name: /Cho phép đội ngũ phụ trách xem hồ sơ sức khỏe/ }).click(),
    ]);
    b = (await account(memberB.request))!;
    assert.equal(b.state.support?.shareCare, true);
    await noHorizontalOverflow(pageB);

    // §3 Weekly progress: weight, photo, energy and note in one update.
    const jpeg = Buffer.from(await pageB.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 360; canvas.height = 480;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#4b5563'; context.fillRect(0, 0, 360, 480);
      context.fillStyle = '#9ca3af'; context.fillRect(130, 60, 100, 360);
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    }), 'base64');
    await pageB.goto(site + '/#tien-do');
    await pageB.getByRole('button', { name: 'Cập nhật tiến trình tuần này' }).click();
    const dialog = pageB.getByRole('dialog', { name: 'Cập nhật tiến trình' });
    await dialog.getByLabel('Cân nặng hiện tại').fill('69.8');
    await dialog.locator('input[type="file"]').first().setInputFiles({ name: 'front.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await dialog.getByText('Đã lưu ảnh.').waitFor();
    await dialog.getByRole('group', { name: 'Năng lượng' }).getByRole('radio', { name: '2', exact: true }).check();
    await dialog.getByRole('group', { name: 'Giấc ngủ' }).getByRole('radio', { name: '2', exact: true }).check();
    await dialog.getByRole('group', { name: 'Chương trình' }).getByRole('radio', { name: '3', exact: true }).check();
    await dialog.getByLabel('Khó khăn trong tuần').fill('Nhiều việc cuối tháng');
    await dialog.getByRole('button', { name: 'Lưu tiến trình' }).click();
    await dialog.getByText(/^Đã lưu(\. | tiến trình)/).waitFor();
    b = (await account(memberB.request))!;
    const entry = b.state.body!.weeks![week];
    assert.equal(entry.weightKg, 69.8);
    assert.equal(b.state.life?.profile?.weightKg, 69.8, 'weight is one value shared by profile, progress and BANA');
    assert.equal(entry.energy, 2);
    assert(entry.review && entry.review.findings.length > 0, 'BANA reviewed the weekly check-in');
    assert.equal(Object.keys(b.state.body!.weeks!).length, 1, 'updating the same week never duplicates it');
    await pageB.keyboard.press('Escape');
    await noHorizontalOverflow(pageB);

    // Weight sync reaches the admin summary.
    const synced = (await (await ownerContext.request.get(site + '/api/admin/members')).json()).members.find((row: { id: string }) => row.id === b!.id);
    assert.equal(synced.summary.currentKg, 69.8);
    assert.equal(synced.summary.checkInWeek, week);
    assert.equal(synced.summary.heightCm, 170);
    assert(synced.summary.age >= 30);
    assert.equal(synced.summary.goal, profile.goal);
    assert(synced.summary.lastActive > 0);

    // §3 Photo history: a previous week stays untouched when this week's photo is replaced.
    const timeline = async (http: APIRequestContext) => (await (await http.get(site + '/api/body')).json()).photos as { id: string; week: string; angle: string; url: string }[];
    const first = (await timeline(memberB.request))[0];
    assert.equal(first.week, week);
    assert(!first.url.startsWith('http') && first.url.includes('sig='), 'photos use short-lived signed URLs');
    const previous = shiftDay(week, -7);
    const previousId = randomUUID();
    await sql(`INSERT INTO bfit_member.body_photos (id, member_id, week, angle, at, size, bytes)
      SELECT $1, member_id, $2, angle, at - 604800000, size, bytes FROM bfit_member.body_photos WHERE id = $3`, [previousId, previous, first.id]);
    const form = { angle: 'front', photo: { name: 'front.jpg', mimeType: 'image/jpeg', buffer: jpeg } };
    const replaced = await memberB.request.post(site + '/api/body', { headers, multipart: form });
    assert.equal(replaced.status(), 200, await replaced.text());
    const photos = await timeline(memberB.request);
    assert.equal(photos.filter(photo => photo.week === week && photo.angle === 'front').length, 1);
    assert(photos.some(photo => photo.id === previousId && photo.week === previous), 'previous week photo kept');
    assert(!photos.some(photo => photo.id === first.id), 'this week photo replaced');
    const rejected = await memberB.request.post(site + '/api/body', { headers, multipart: { angle: 'front', photo: { name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') } } });
    assert.equal(rejected.status(), 400, 'file type is verified from content, not the name');

    await pageB.reload();
    await pageB.getByRole('button', { name: 'So sánh hai tuần' }).click();
    const comparison = pageB.getByRole('region', { name: 'So sánh', exact: true });
    assert.equal(await comparison.getByLabel('Tuần trước').inputValue(), previous);
    assert.equal(await comparison.getByLabel('Tuần sau').inputValue(), week);
    await comparison.getByRole('img', { name: /Mặt trước tuần/ }).last().waitFor();
    assert.equal(await comparison.getByRole('img', { name: /Mặt trước tuần/ }).count(), 2);
    await comparison.getByRole('button', { name: 'Mặt sau' }).click();
    assert.equal(await comparison.getByText(/chưa có ảnh mặt sau/).count(), 2);
    await noHorizontalOverflow(pageB);
    await pageB.getByRole('button', { name: 'Đóng so sánh' }).click();

    // §9 Photo access: owner only; admin only with consent; other members never.
    const current = photos.find(photo => photo.week === week)!;
    assert.equal((await memberB.request.get(site + current.url)).status(), 200);
    assert.equal((await memberB.request.get(site + current.url)).headers()['cache-control'], 'private, no-store, max-age=0');
    assert.equal((await memberA.request.get(site + current.url)).status(), 404);
    assert.equal((await anonymous.request.get(site + current.url)).status(), 404);
    assert.equal((await ownerContext.request.get(site + current.url)).status(), 404, 'no admin access before consent');
    assert.equal((await memberB.request.get(site + current.url.replace(/sig=[^&]+/, 'sig=' + 'a'.repeat(43)))).status(), 404);
    assert.equal((await detail(b.id)).photos.length, 0);
    const consent = await memberB.request.patch(site + '/api/member', { headers, data: { action: 'profile', accountId: b.id, revision: b.revision,
      profile: b.state.profile, body: { birthDate: '1994-05-01', targetKg: 66, sharePhotos: true } } });
    assert.equal(consent.status(), 200, await consent.text());
    const shared = await detail(b.id);
    assert.equal(shared.photos.length, 2);
    assert.equal((await ownerContext.request.get(site + shared.photos[0].url)).status(), 200);
    assert.equal(shared.member.state.chats, undefined, 'private BANA conversations are never sent to admins');
    assert.equal(shared.member.state.reflections, undefined);

    // §4 Member detail page with tabs.
    await ownerPage.goto(`${site}/admin/members/${b.id}`);
    await ownerPage.getByRole('heading', { name: 'Thành viên B' }).waitFor();
    assert.deepEqual(await ownerPage.getByRole('tab').allTextContents(), ['Tổng quan', 'Lịch trình', 'Chương trình', 'Tiến trình', 'Hồ sơ cá nhân']);
    await ownerPage.getByRole('tab', { name: 'Tiến trình' }).click();
    await ownerPage.locator('img[alt^="Mặt trước"]').first().waitFor();
    await ownerPage.getByText('Nhiều việc cuối tháng').waitFor();
    await ownerPage.getByRole('button', { name: 'So sánh ảnh theo tuần' }).click();
    await ownerPage.getByRole('region', { name: 'So sánh', exact: true }).waitFor();
    await ownerPage.getByRole('button', { name: 'Đóng so sánh' }).click();
    await ownerPage.getByRole('tab', { name: 'Hồ sơ cá nhân' }).click();
    await ownerPage.getByRole('tab', { name: 'Hồ sơ cá nhân', selected: true }).waitFor();
    await ownerPage.getByText('69.8 kg', { exact: true }).waitFor();
    await ownerPage.getByText('70.5 kg', { exact: true }).waitFor();
    await ownerPage.getByLabel('Nghề nghiệp').fill('Điều phối dự án');
    await ownerPage.getByLabel('Lý do đề xuất').fill('Cập nhật theo trao đổi với thành viên');
    await ownerPage.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await ownerPage.getByText('Đã gửi đề xuất để thành viên xác nhận.').waitFor();
    b = (await account(memberB.request))!;
    assert.notEqual(b.state.life?.profile?.occupation, 'Điều phối dự án');
    assert.equal(b.state.support?.profileChange?.fields.occupation, 'Điều phối dự án');
    await pageB.goto(site + '/#cai-dat?muc=ho-so');
    await pageB.getByRole('button', { name: 'Xác nhận cập nhật' }).click();
    await pageB.getByRole('button', { name: 'Xác nhận cập nhật' }).waitFor({ state: 'hidden' });
    b = (await account(memberB.request))!;
    assert.equal(b.state.life?.profile?.occupation, 'Điều phối dự án');
    await ownerPage.reload();
    await ownerPage.getByRole('tab', { name: 'Tiến trình' }).click();
    await ownerPage.getByLabel('Hướng dẫn gửi thành viên').fill('Giữ nhịp tập nhẹ trong tuần này.');
    await ownerPage.getByRole('button', { name: 'Gửi hướng dẫn' }).click();
    await ownerPage.getByText('Đã gửi hướng dẫn đến hồ sơ của thành viên.').waitFor();
    await pageB.reload();
    await pageB.getByText('Giữ nhịp tập nhẹ trong tuần này.', { exact: true }).waitFor();
    const workDay = shiftDay(today, 1);
    await pageB.goto(`${site}/#lich-trinh?ngay=${workDay}`);
    await pageB.getByLabel('Công việc', { exact: true }).fill('Họp với khách hàng');
    await pageB.getByLabel('Từ giờ').fill('10:00');
    await pageB.getByLabel('Đến giờ').fill('11:00');
    const [work] = await Promise.all([
      pageB.waitForResponse(response => response.url() === site + '/api/member' && response.request().method() === 'PATCH'),
      pageB.getByRole('button', { name: 'Lưu và xếp lịch' }).click(),
    ]);
    assert.equal(work.status(), 200, await work.text());
    await ownerPage.reload();
    await ownerPage.getByRole('tab', { name: 'Lịch trình' }).click();
    await ownerPage.getByLabel('Ngày hiển thị').fill(workDay);
    await ownerPage.getByText('Họp với khách hàng', { exact: true }).waitFor();
    await ownerPage.getByRole('button', { name: 'Theo tuần', exact: true }).click();
    await ownerPage.getByText('Họp với khách hàng', { exact: true }).waitFor();
    await ownerPage.getByRole('tab', { name: 'Chương trình' }).click();
    for (const pillar of ['Dinh dưỡng', 'Vận động', 'Tinh thần', 'Phục hồi']) {
      await ownerPage.getByRole('heading', { name: pillar, exact: true }).waitFor();
    }
    const workDetail = (await detail(b.id)).member;
    const workPlan = planFor(workDetail.state, workDay);
    const personalEdit = await adminPatch(b.id, { action: 'program.save', expectedRevision: workDetail.revision, reason: 'Kiểm tra quyền sửa việc riêng',
      days: { [workDay]: { ...workPlan, activities: workPlan.activities.map(item => item.title === 'Họp với khách hàng' ? { ...item, title: 'Việc đã bị sửa' } : item) } } });
    assert.equal(personalEdit.status(), 422);
    const accessLogs = await (await ownerContext.request.get(`${site}/api/admin/logs?member=${b.id}`)).json();
    assert(accessLogs.logs.some((row: { event: string }) => row.event === 'access.member'));
    assert(accessLogs.logs.some((row: { event: string }) => row.event === 'access.photo'));
    assert(!JSON.stringify(accessLogs).includes(memberPassword) && !JSON.stringify(accessLogs).includes('sig='), 'logs never contain secrets');

    // §5 Admin edits today's programme; unsafe edits are refused with reasons.
    let state = (await detail(b.id)).member;
    const todayPlan: DayPlan = planFor(state.state, today);
    const target = todayPlan.activities.find(item => item.category === 'movement' && item.start > 0) ?? todayPlan.activities.find(item => item.category === 'nutrition')!;
    const unsafe = await adminPatch(b.id, { action: 'program.save', expectedRevision: state.revision, reason: 'Thử bỏ giấc ngủ',
      days: { [today]: { ...todayPlan, activities: todayPlan.activities.filter(item => item.protection !== 'sleep') } } });
    assert.equal(unsafe.status(), 422);
    assert((await unsafe.json()).details.some((text: string) => text.includes('ngủ')));
    const edited: Activity = { ...target, title: `${target.title} cùng HLV`, detail: { note: 'Giữ nhịp thở đều', ...(target.category === 'movement' ? { sets: 3, reps: '10', intensity: 'light' } : {}) } };
    const meal = todayPlan.activities.find(item => item.category === 'nutrition' && item.id !== target.id)!;
    const menu = { menu: 'Cơm gạo lứt, cá hấp, rau luộc', calories: 540, nutrients: 'Đạm 28 g' };
    const saved = await adminPatch(b.id, { action: 'program.save', expectedRevision: state.revision, reason: 'Điều chỉnh theo phản hồi tuần',
      days: { [today]: { ...todayPlan, activities: todayPlan.activities.map(item => item.id === target.id ? edited : item.id === meal.id ? { ...item, detail: menu } : item) } } });
    assert.equal(saved.status(), 200, await saved.text());
    const afterSave = await saved.json();
    assert(afterSave.versions.some((version: { source: string }) => version.source === 'BANA'), 'initial programme was also versioned');
    assert.equal(afterSave.versions[0].source, 'ADMIN');
    b = (await account(memberB.request))!;
    const received = planFor(b.state, today).activities.find(item => item.id === target.id)!;
    assert.equal(received.detail?.note, 'Giữ nhịp thở đều', 'member receives the admin change');
    assert.deepEqual(planFor(b.state, today).activities.find(item => item.id === meal.id)?.detail, menu);
    assert(received.adminLock, 'a saved intervention is protected immediately');
    assert.equal(b.state.coach?.mode, 'HYBRID', 'supervised members default to HYBRID');

    // §8 Concurrency: an admin save based on an older revision never overwrites a newer member/BANA change.
    state = (await detail(b.id)).member;
    const note = await memberB.request.post(site + '/api/life', { headers, data: { accountId: b.id, revision: b.revision, requestId: randomUUID(),
      action: { type: 'body.checkin', values: { note: 'Cập nhật cùng lúc' } } } });
    assert.equal(note.status(), 200, await note.text());
    const stale = await adminPatch(b.id, { action: 'mode', expectedRevision: state.revision, mode: 'MANUAL' });
    assert.equal(stale.status(), 409);
    assert.equal((await stale.json()).member.state.body.weeks[week].note, 'Cập nhật cùng lúc');

    // §5 Locks: the member and BANA cannot change locked items; MANUAL turns BANA into a proposer.
    state = (await detail(b.id)).member;
    const locked = await adminPatch(b.id, { action: 'lock.add', expectedRevision: state.revision, scope: 'activity', day: today, activityId: target.id, reason: 'Giữ buổi tập đã thống nhất' });
    assert.equal(locked.status(), 200, await locked.text());
    b = (await account(memberB.request))!;
    const lockedItem = planFor(b.state, today).activities.find(item => item.id === target.id)!;
    assert(lockedItem.locked && lockedItem.adminLock);
    const moved = structuredClone(b.state);
    moved.days[today] = { ...planFor(b.state, today), activities: planFor(b.state, today).activities.map(item => item.id === target.id ? { ...item, adminLock: undefined, locked: false } : item) };
    const tamper = await memberB.request.put(site + '/api/member', { headers, data: { accountId: b.id, revision: b.revision, state: moved } });
    assert.equal(tamper.status(), 422, 'a member cannot remove a coach lock');
    state = (await detail(b.id)).member;
    const regenerated = await adminPatch(b.id, { action: 'bana.regenerate', expectedRevision: state.revision, week: mondayOf(today) });
    assert.equal(regenerated.status(), 200, await regenerated.text());
    const draft = (await regenerated.json()).member.state.coach.proposals.find((item: { status: string }) => item.status === 'pending');
    assert(draft, 'BANA prepared a preview');
    if (draft.days[today]) {
      const kept = draft.days[today].activities.find((item: Activity) => item.id === target.id);
      assert.deepEqual({ start: kept.start, duration: kept.duration, title: kept.title }, { start: edited.start, duration: edited.duration, title: edited.title }, 'BANA keeps locked items');
    }
    b = (await account(memberB.request))!;
    assert.equal(planFor(b.state, today).activities.find(item => item.id === target.id)!.title, edited.title, 'a preview never changes the live schedule');
    state = (await detail(b.id)).member;
    assert.equal((await adminPatch(b.id, { action: 'proposal.decide', expectedRevision: state.revision, id: draft.id, approve: false })).status(), 200);
    state = (await detail(b.id)).member;
    assert.equal((await adminPatch(b.id, { action: 'mode', expectedRevision: state.revision, mode: 'MANUAL' })).status(), 200);
    b = (await account(memberB.request))!;
    const next = nextProgramStart(b.state, today);
    const requested = await memberB.request.patch(site + '/api/member', { headers, data: { action: 'program', accountId: b.id, revision: b.revision, expectedRevision: b.revision, start: next } });
    assert.equal(requested.status(), 200, await requested.text());
    assert.equal((await requested.json()).pendingReview, true);
    b = (await account(memberB.request))!;
    assert.equal(b.state.weeks?.[next], undefined, 'in MANUAL mode BANA only proposes');
    state = (await detail(b.id)).member;
    const pending = state.state.coach.proposals.find((item: { status: string }) => item.status === 'pending');
    const approved = await adminPatch(b.id, { action: 'proposal.decide', expectedRevision: state.revision, id: pending.id, approve: true });
    assert.equal(approved.status(), 200, await approved.text());
    b = (await account(memberB.request))!;
    assert(Object.keys(pending.days).every(day => planFor(b!.state, day).activities.length > 0), 'approved proposal reaches the member');

    // §7 A BANA failure keeps the last valid schedule: a member without data gets no empty programme.
    const accountBefore = (await account(memberA.request))!;
    const careA = await memberA.request.patch(site + '/api/member', { headers, data: { action: 'support.consent', share: true, accountId: accountA.id, revision: accountBefore.revision } });
    assert.equal(careA.status(), 200, await careA.text());
    const detailA = await detail(accountA.id);
    const failed = await adminPatch(accountA.id, { action: 'bana.regenerate', expectedRevision: detailA.member.revision, week: mondayOf(today) });
    assert.equal(failed.status(), 422);
    assert.equal((await detail(accountA.id)).member.revision, detailA.member.revision);
    const banaLogs = await (await ownerContext.request.get(`${site}/api/admin/logs?source=BANA`)).json();
    assert(banaLogs.logs.some((row: { outcome: string; member_id: string }) => row.member_id === accountA.id && ['rejected', 'error'].includes(row.outcome)));

    // §5 Restore: the version written by the admin edit restores the original activity.
    state = (await detail(b.id)).member;
    const versions = (await detail(b.id)).versions as { id: string; reason: string }[];
    const edit = versions.find(version => version.reason === 'Điều chỉnh theo phản hồi tuần')!;
    const blockedRestore = await adminPatch(b.id, { action: 'version.restore', expectedRevision: state.revision, versionId: edit.id, reason: 'Kiểm tra khóa còn hiệu lực' });
    assert.equal(blockedRestore.status(), 422);
    const hold = state.state.coach.locks.find((entry: { scope: string }) => entry.scope === 'activity');
    assert.equal((await adminPatch(b.id, { action: 'lock.remove', expectedRevision: state.revision, id: hold.id })).status(), 200);
    state = (await detail(b.id)).member;
    const restored = await adminPatch(b.id, { action: 'version.restore', expectedRevision: state.revision, versionId: edit.id, reason: 'Quay lại lịch ban đầu' });
    assert.equal(restored.status(), 200, await restored.text());
    b = (await account(memberB.request))!;
    assert.equal(planFor(b.state, today).activities.find(item => item.id === target.id)!.title, target.title);

    // §4 Coach accounts see assigned members only.
    const coachCreated = await ownerContext.request.post(site + '/api/admin/admins', { headers, data: { action: 'create', email: 'coach@example.test' } });
    assert.equal(coachCreated.status(), 200, await coachCreated.text());
    const coach = await coachCreated.json();
    const coachLogin = await coachContext.request.post(site + '/api/admin/session', { headers, data: { action: 'login', email: 'coach@example.test', password: coach.password, code: totp(coach.secret, currentStep()) } });
    assert.equal(coachLogin.status(), 200, await coachLogin.text());
    assert.equal((await (await coachContext.request.get(site + '/api/admin/members')).json()).members.length, 0);
    assert.equal((await coachContext.request.get(`${site}/api/admin/members/${b.id}`)).status(), 404);
    assert.equal((await coachContext.request.get(`${site}/api/admin/logs?member=${b.id}`)).status(), 404);
    assert.equal((await coachContext.request.post(site + '/api/admin/admins', { headers, data: { action: 'create', email: 'other@example.test' } })).status(), 403);
    assert.equal((await coachContext.request.patch(`${site}/api/admin/members/${b.id}`, { headers, data: { action: 'status', status: 'locked' } })).status(), 404);
    assert.equal((await ownerContext.request.post(site + '/api/admin/admins', { headers, data: { action: 'assign', adminId: coach.id, memberId: b.id, assigned: true } })).status(), 200);
    const coachView = await detail(b.id, coachContext.request);
    assert.equal(coachView.photos.length, 2);
    const assignedPage = await coachContext.newPage();
    await assignedPage.goto(site + '/admin/members');
    await assignedPage.getByRole('link', { name: 'Thành viên B' }).click();
    await assignedPage.getByRole('heading', { name: 'Thành viên B' }).waitFor();
    assert.equal((await coachContext.request.get(site + coachView.photos[0].url)).status(), 200);
    const assign = async (assigned: boolean) => {
      const response = await ownerContext.request.post(site + '/api/admin/admins', { headers, data: {
        action: 'assign', adminId: coach.id, memberId: b!.id, assigned,
      } });
      assert.equal(response.status(), 200);
    };
    await assign(false);
    assert.equal((await coachContext.request.get(site + coachView.photos[0].url)).status(), 404);
    assert.equal((await coachContext.request.get(site + '/api/admin/members/' + b.id)).status(), 404);
    await assignedPage.evaluate(() => window.dispatchEvent(new Event('focus')));
    await assignedPage.waitForURL(site + '/admin/members');
    assert.equal(await assignedPage.getByRole('link', { name: 'Thành viên B' }).count(), 0);
    await assignedPage.close();
    await assign(true);
    await ownerPage.goto(site + '/admin/members');
    const search = ownerPage.getByLabel('Tìm thành viên');
    await search.fill('thanh vien b');
    await ownerPage.getByLabel('Lọc thành viên').selectOption('active');
    await ownerPage.getByLabel('Người phụ trách', { exact: true }).selectOption(coach.id);
    await ownerPage.getByRole('link', { name: 'Thành viên B' }).click();
    await ownerPage.getByRole('link', { name: /Danh sách thành viên/ }).click();
    await ownerPage.getByRole('link', { name: 'Thành viên B' }).waitFor();
    assert.equal(await search.inputValue(), 'thanh vien b');
    assert.equal(await ownerPage.getByLabel('Lọc thành viên').inputValue(), 'active');
    assert.equal(await ownerPage.getByLabel('Người phụ trách', { exact: true }).inputValue(), coach.id);
    assert.equal((await coachContext.request.patch(`${site}/api/admin/members/${accountA.id}`, { headers, data: { action: 'status', status: 'locked' } })).status(), 404);
    const forged = await coachContext.request.patch(`${site}/api/admin/members/${b.id}`, { headers: { origin: 'https://unrelated.example.test' }, data: { action: 'status', status: 'locked' } });
    assert.equal(forged.status(), 403, 'admin writes check the request origin');

    // §4 Lock, reactivate and safe deletion of an account.
    assert.equal((await adminPatch(accountA.id, { action: 'status', status: 'locked' })).status(), 200);
    assert.equal(await account(memberA.request), null, 'locking ends member sessions');
    assert.equal((await memberA.request.post(site + '/api/session', { headers, data: { action: 'login', email: emailA, password: memberPassword } })).status(), 401);
    assert.equal((await adminPatch(accountA.id, { action: 'status', status: 'active' })).status(), 200);
    assert.equal((await memberA.request.post(site + '/api/session', { headers, data: { action: 'login', email: emailA, password: memberPassword } })).status(), 200);
    assert.equal((await adminPatch(accountA.id, { action: 'delete', confirmEmail: emailA })).status(), 409, 'deletion needs a recorded request');
    assert.equal((await adminPatch(accountA.id, { action: 'deletion', requested: true })).status(), 200);
    assert.equal((await adminPatch(accountA.id, { action: 'delete', confirmEmail: 'wrong@example.test' })).status(), 422);
    assert.equal((await adminPatch(accountA.id, { action: 'delete', confirmEmail: emailA })).status(), 200);
    assert.equal((await memberA.request.post(site + '/api/session', { headers, data: { action: 'login', email: emailA, password: memberPassword } })).status(), 401);
    const audit = await (await ownerContext.request.get(`${site}/api/admin/logs?source=ADMIN`)).json();
    assert(audit.logs.some((row: { event: string; member_id: string | null }) => row.event === 'member.delete' && row.member_id === null));

    // §10 Responsive admin pages.
    const mobileAdmin = await ownerContext.newPage();
    await mobileAdmin.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/admin', '/admin/members', `/admin/members/${b.id}`, '/admin/bana', '/admin/logs', '/admin/settings']) {
      await mobileAdmin.goto(site + path);
      await mobileAdmin.getByRole('heading', { level: 1 }).waitFor();
      await noHorizontalOverflow(mobileAdmin);
    }
    for (const width of [320, 390, 768, 1366, 1440]) {
      await mobileAdmin.setViewportSize({ width, height: 844 });
      await mobileAdmin.goto(`${site}/admin/members/${b.id}`);
      for (const tab of ['Lịch trình', 'Chương trình', 'Tiến trình', 'Hồ sơ cá nhân']) {
        await mobileAdmin.getByRole('tab', { name: tab, exact: true }).click();
        await noHorizontalOverflow(mobileAdmin);
      }
    }

    const revoked = await memberB.request.patch(site + '/api/member', { headers, data: { action: 'support.consent', share: false, accountId: b.id, revision: b.revision } });
    assert.equal(revoked.status(), 200, await revoked.text());
    const privateAgain = await detail(b.id, coachContext.request);
    assert.equal(privateAgain.member.state.profile, undefined);
    assert.deepEqual(privateAgain.versions, []);
    assert.equal(privateAgain.photos.length, 2, 'photo permission is separate from care permission');
    assert.equal((await adminPatch(b.id, { action: 'support.note', expectedRevision: privateAgain.member.revision, text: 'Ghi chú sau khi rút quyền' }, coachContext.request)).status(), 403);
    b = (await account(memberB.request))!;
    assert.equal(b.state.coach?.mode, 'HYBRID');
    assert.equal(planFor(b.state, today).activities.find(item => item.id === target.id)?.title, target.title);
    const stopPhotos = await memberB.request.patch(site + '/api/member', { headers, data: { action: 'profile', accountId: b.id, revision: b.revision,
      profile: b.state.profile, body: { ...b.state.body?.profile, startingAt: undefined, photoConsentAt: undefined, sharePhotos: false } } });
    assert.equal(stopPhotos.status(), 200, await stopPhotos.text());
    assert.equal((await coachContext.request.get(site + privateAgain.photos[0].url)).status(), 404, 'revocation invalidates previously issued admin photo access');

    await assign(false);
    assert.equal((await coachContext.request.get(site + privateAgain.photos[0].url)).status(), 404);
    assert.equal((await coachContext.request.get(site + '/api/admin/members/' + b.id)).status(), 404);
    assert.deepEqual((await (await coachContext.request.get(site + '/api/admin/members')).json()).members, []);

    // §4 Admin sign-out ends the session on the server.
    await ownerPage.goto(site + '/admin');
    await ownerPage.getByRole('button', { name: 'Đăng xuất' }).click();
    await ownerPage.waitForURL('**/admin/login');
    assert.equal((await ownerContext.request.get(site + '/api/admin/members')).status(), 401);
    assert.deepEqual(errors, []);
  } catch (error) {
    if (startup) console.error(startup.slice(-3000));
    if (active) console.error(active.url(), (await active.locator('body').innerText().catch(() => '')).slice(0, 2000));
    throw error;
  } finally {
    await browser?.close();
    if (child?.exitCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    await socket?.stop();
    await db?.close();
    await new Promise<void>((done, reject) => mailServer.close(error => error ? reject(error) : done()));
    if (dirname(resolve(dir)) === base && basename(dir).startsWith('bfit-admin-e2e-')) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
