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
import { chromium, type APIRequestContext, type Browser } from 'playwright';
import { localDay, mondayOf, shiftDay } from '../lib/plan';

const password = 'BFit-isolated-testing-2026';
const today = localDay();

async function port() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  assert(address && typeof address === 'object');
  listener.close();
  await once(listener, 'close');
  return address.port;
}

for (const backend of ['SQLite', 'PostgreSQL'] as const) test(`BANA Beta full Member journey on ${backend}`, { timeout: 130_000 }, async () => {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, 'bfit-beta-e2e-'));
  const legacyId = randomUUID();
  const postgres = backend === 'PostgreSQL';
  const db = postgres ? await PGlite.create(join(dir, 'pg')) : undefined;
  const dbPort = postgres ? await port() : 0;
  const socket = db ? new PGLiteSocketServer({ db, port: dbPort, host: '127.0.0.1', maxConnections: 3 }) : undefined;
  const postgresUrl = postgres ? `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres` : '';
  const source = join(dir, postgres ? 'source.sqlite' : 'members.sqlite');
  const assignedPort = await port();
  const site = `http://localhost:${assignedPort}`;
  const headers = { origin: site };
  const mail: { to: string[]; text: string }[] = [];
  const mailServer = createMailServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      mail.push(JSON.parse(body));
      response.writeHead(202).end();
    });
  }).listen(0, '127.0.0.1');
  await once(mailServer, 'listening');
  const mailAddress = mailServer.address();
  assert(mailAddress && typeof mailAddress === 'object');
  const env = { ...process.env, BFIT_DATA_DIR: dir, BFIT_POSTGRES_URL: '', DATABASE_URL: postgresUrl, BFIT_POSTGRES_POOL_SIZE: '1', VERCEL: postgres ? '1' : '',
    BFIT_APP_ORIGIN: site, BFIT_BANA_URL: '', BFIT_BANA_TOKEN: '', BFIT_OPENAI_API_KEY: '', BFIT_OPENAI_MODEL: '',
    BFIT_RESET_MAIL_KEY: 'fixture-key', BFIT_RESET_MAIL_FROM: 'BFit Test <bfit@example.test>',
    BFIT_RESET_MAIL_TEST_URL: `http://127.0.0.1:${mailAddress.port}/send` };
  let startup = '';
  let child: ReturnType<typeof spawn> | undefined;
  let browser: Browser | undefined;
  async function startApp() {
    const processApp = spawn(process.execPath, [join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'start',
      '--hostname', '127.0.0.1', '--port', String(assignedPort)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = processApp;
    startup = '';
    processApp.stdout.on('data', chunk => { startup = (startup + String(chunk)).slice(-4000); });
    processApp.stderr.on('data', chunk => { startup = (startup + String(chunk)).slice(-4000); });
    for (let i = 0; i < 100; i++) {
      if (processApp.exitCode !== null) assert.fail(startup);
      const response = await fetch(site).catch(() => undefined);
      if (response?.ok) return;
      await delay(150);
    }
    assert.fail(startup);
  }
  async function stopApp() {
    if (child?.exitCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  }
  async function databaseScript(file: string, expectedExit: number) {
    const job = spawn(process.execPath, [file], {
      env: { ...env, BFIT_POSTGRES_URL: postgresUrl, BFIT_SQLITE_IMPORT_FILE: source }, stdio: 'ignore',
    });
    assert.equal((await once(job, 'exit'))[0], expectedExit, file);
  }
  try {
    const legacy = new DatabaseSync(source);
    legacy.exec(`CREATE TABLE members (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, verifier TEXT NOT NULL,
      state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
    ) STRICT`);
    legacy.prepare('INSERT INTO members VALUES (?, ?, ?, ?, ?, ?)').run(legacyId, 'legacy@example.test', 'unused', 'unused',
      JSON.stringify({ name: 'Giữ nguyên hồ sơ cũ' }), 4);
    legacy.close();
    if (db && socket) {
      await socket.start();
      await databaseScript('scripts/migrate-postgres.mjs', 0);
      await databaseScript('scripts/import-sqlite.mjs', 0);
      await databaseScript('scripts/import-sqlite.mjs', 0);
      const imported = await db.query('SELECT revision FROM bfit_member.members WHERE id = $1', [legacyId]);
      assert.deepEqual(imported.rows, [{ revision: 4 }]);
    }
    await startApp();
    browser = await chromium.launch({ executablePath: process.env.BFIT_TEST_BROWSER || undefined, headless: true });
    const first = await browser.newContext({ locale: 'vi-VN', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const second = await browser.newContext();
    first.setDefaultTimeout(12_000);
    second.setDefaultTimeout(12_000);
    const errors: string[] = [];
    const register = async (http: APIRequestContext, name: string) => {
      const response = await http.post(site + '/api/session', { headers, data: {
        action: 'register', email: `${randomUUID()}@example.test`, name, password,
      } });
      assert.equal(response.status(), 200, await response.text());
    };
    const account = async (http = first.request) => (await (await http.get(site + '/api/member')).json()).account;
    const life = async (action: object, options: { http?: APIRequestContext; requestId?: string; revision?: number; id?: string } = {}) => {
      const http = options.http ?? first.request;
      const current = await account(http);
      return http.post(site + '/api/life', { headers, data: { accountId: options.id ?? current.id,
        revision: options.revision ?? current.revision, requestId: options.requestId ?? randomUUID(), action } });
    };
    const page = await first.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const email = `${randomUUID()}@example.test`;
    assert.equal(await account(), null);
    const blockedOrigin = await first.request.post(site + '/api/session', { headers: { origin: 'https://unrelated.example.test' },
      data: { action: 'login', email, password } });
    assert.equal(blockedOrigin.status(), 403);
    await page.goto(site + '/#suc-khoe');
    await page.getByRole('button', { name: 'Tạo tài khoản mới' }).click();
    await page.getByLabel('Tên hiển thị').fill('Thành viên kiểm thử');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel(/Mật khẩu/).fill(password);
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    await page.waitForURL('**/#bat-dau');
    if (!postgres) {
      const migrated = new DatabaseSync(join(dir, 'members.sqlite'), { readOnly: true });
      assert.equal(migrated.prepare('PRAGMA user_version').get()?.user_version, 4);
      assert.equal(migrated.prepare('SELECT revision FROM members WHERE id = ?').get(legacyId)?.revision, 4);
      migrated.close();
    }
    const checkOnboarding = async () => {
      for (const width of [320, 390, 768, 1366, 1440]) {
        await page.setViewportSize({ width, height: 850 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `onboarding overflow at ${width}`);
      }
    };
    await page.getByLabel('Mục tiêu cụ thể').fill('Đi bộ đều và nghỉ đủ');
    await page.getByRole('button', { name: '09:00 – 17:00' }).click();
    assert.equal(await page.getByLabel('Nhịp làm việc').inputValue(), 'fixed');
    await page.getByRole('button', { name: 'Thêm lịch cố định' }).click();
    await page.getByLabel('Tên lịch cố định').fill('Đón con');
    await page.getByLabel('Bắt đầu lịch cố định').fill('16:15');
    await page.getByLabel('Kết thúc lịch cố định').fill('16:45');
    await checkOnboarding();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('button', { name: '22:00 – 06:00' }).click();
    await page.getByRole('button', { name: '07:00 · 12:00 · 19:00' }).click();
    assert.equal(await page.getByLabel('Giờ đi ngủ').inputValue(), '22:00');
    await page.getByRole('button', { name: 'Quay lại' }).click();
    assert.equal(await page.getByLabel('Tên lịch cố định').inputValue(), 'Đón con');
    assert.equal(await page.getByLabel('Bắt đầu làm việc').inputValue(), '09:00');
    assert.equal(await page.getByLabel('Kết thúc làm việc').inputValue(), '17:00');
    await page.getByRole('button', { name: 'Xóa lịch cố định' }).click();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    assert.equal(await page.getByLabel('Giờ thức dậy').inputValue(), '06:00');
    assert.equal(await page.getByLabel('Bữa trưa', { exact: true }).inputValue(), '12:00');
    await page.getByLabel('Bữa sáng', { exact: true }).fill('');
    await page.getByLabel('Giờ đi ngủ').fill('22:15');
    await page.getByLabel('Giờ thức dậy').fill('06:45');
    await page.getByLabel('Bữa trưa', { exact: true }).fill('12:00');
    await page.getByLabel('Bữa tối', { exact: true }).fill('19:00');
    await page.getByText('Thông tin cá nhân hóa thêm', { exact: true }).click();
    const waterGoal = page.getByRole('spinbutton', { name: /Mục tiêu uống nước mỗi ngày/ });
    assert.match(await waterGoal.getAttribute('aria-describedby') ?? '', /hydration-help/);
    await page.getByText('Nhập số mililít (ml). Ví dụ, nếu mục tiêu là 1,5 lít thì nhập 1500.').waitFor();
    await waterGoal.fill('1500');
    await page.getByLabel('Số buổi bạn muốn mỗi tuần').selectOption('4');
    await page.getByLabel('Tuổi', { exact: true }).fill('32');
    await page.getByLabel('Chiều cao (cm)').fill('174');
    await page.getByLabel('Cân nặng (kg)').fill('72');
    await page.getByLabel('Phút có thể tập mỗi buổi').fill('12');
    await page.getByLabel('Cách nghỉ bạn thích').selectOption('music');
    await checkOnboarding();
    await page.getByRole('button', { name: 'Xem trước tuần đầu' }).click();
    await page.getByRole('button', { name: 'Chỉnh thông tin' }).click();
    assert.equal(await waterGoal.inputValue(), '1500');
    await page.getByRole('button', { name: 'Xem trước tuần đầu' }).click();
    await checkOnboarding();
    assert.equal((await account()).state.weeks, undefined);
    await page.getByRole('button', { name: 'Xác nhận kế hoạch tuần' }).click();
    await page.waitForURL('**/#hom-nay');
    await page.getByRole('heading', { name: 'Lịch trình tiếp theo' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Lịch trình tiếp theo' }).waitFor();
    assert.equal((await account()).state.profile.shareAiContext, false);
    await page.goto(site + '/#suc-khoe');
    await page.getByText('Đi bộ đều và nghỉ đủ', { exact: true }).waitFor();
    assert.equal(await page.locator('#program-day-schedule button[aria-haspopup="dialog"]').count(), 4);
    const firstApproved = await account();
    assert.equal(firstApproved.state.profile.hydrationMl, 1500);
    assert(firstApproved.state.weeks[today].days[today].activities.some((item: { protection?: string }) => item.protection === 'sleep'));
    assert.equal(firstApproved.state.life.profile.weightKg, 72);
    await page.getByRole('button', { name: /Chi tiết Dinh dưỡng/ }).click();
    const hydrate = page.getByRole('dialog').getByRole('button', { name: /Bổ sung nước đều trong ngày/ });
    await hydrate.click();
    await hydrate.and(page.locator('[aria-pressed="true"]')).waitFor();
    assert.equal((await account()).state.days[today].habits.find((habit: { id: string }) => habit.id === 'program-hydration').completed, true);
    await page.keyboard.press('Escape');
    await page.goto(site + '/#hom-nay');
    await page.getByRole('heading', { name: 'Hôm nay', exact: true }).waitFor();
    await page.goto(site + '/#tien-do');
    await page.getByRole('heading', { name: 'Tiến trình', exact: true, level: 1 }).waitFor();
    await page.getByRole('button', { name: 'Cập nhật tiến trình tuần này' }).waitFor();
    await page.getByRole('region', { name: 'Nhịp sống của bạn' }).waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByText('Cài đặt').count(), 0);
    // The account entry at the bottom left opens the account page directly.
    const accountEntry = page.locator('.account-sidebar a');
    await accountEntry.getByText('Tài khoản và hồ sơ').waitFor();
    await accountEntry.click();
    await page.getByRole('heading', { name: 'Tài khoản', exact: true, level: 1 }).waitFor();
    await page.getByRole('heading', { name: 'Body Profile' }).waitFor();
    await page.getByRole('navigation', { name: 'Các mục cài đặt' }).getByRole('link', { name: 'BANA', exact: true }).waitFor();
    await page.goto(site + '/#tien-do');
    await page.getByRole('heading', { name: 'Tiến trình', exact: true, level: 1 }).waitFor();
    await page.getByRole('button', { name: '30 ngày' }).click();
    assert.equal(await page.getByRole('region', { name: 'Xu hướng thực hiện' }).getByRole('button').count(), 32);
    await page.getByText('Hôm nay bạn cảm thấy thế nào?', { exact: true }).click();
    await page.getByLabel('Năng lượng', { exact: true }).selectOption('4');
    await page.getByLabel('Chương trình phù hợp', { exact: true }).selectOption('4');
    await page.getByLabel('Ghi thêm nếu muốn').fill('Khung giờ hiện tại vừa sức.');
    await page.getByRole('button', { name: 'Lưu ghi nhận' }).click();
    await page.getByText('Đã lưu ghi nhận hôm nay.', { exact: true }).waitFor();
    assert.equal((await account()).state.life.checkIns[today].energy, 4);
    assert.equal((await account()).state.reflections[today], 'Khung giờ hiện tại vừa sức.');

    const next = shiftDay(mondayOf(today), 7);
    const postCompletion = await account();
    const nextProgram = await first.request.patch(site + '/api/member', { headers, data: {
      action: 'program', accountId: firstApproved.id, revision: postCompletion.revision, expectedRevision: postCompletion.revision, start: next,
    } });
    assert.equal(nextProgram.status(), 200, await nextProgram.text());

    const memoryRequest = randomUUID();
    const remember = { type: 'memory.save', kind: 'movement', value: 'tránh buổi sáng', scope: 'planning', active: true };
    assert.equal((await life(remember, { requestId: memoryRequest })).status(), 200);
    const retry = await life(remember, { requestId: memoryRequest, revision: firstApproved.revision });
    assert.equal((await retry.json()).duplicate, true);
    assert.equal((await account()).state.life.memories.length, 1);
    assert.equal((await life({ ...remember, value: 'nội dung khác' }, { requestId: memoryRequest })).status(), 409);

    await register(second.request, 'Tài khoản độc lập');
    assert.equal((await account(second.request)).state.life, undefined);
    assert.equal((await life(remember, { http: second.request, id: firstApproved.id })).status(), 403);
    const secondAccount = await account(second.request);
    const secondProgram = await second.request.patch(site + '/api/member', { headers, data: {
      action: 'program', accountId: secondAccount.id, revision: secondAccount.revision, expectedRevision: secondAccount.revision, start: today,
      profile: { ...firstApproved.state.profile, goal: 'Phục hồi sau ca làm', goalFocus: 'recover', movementStyle: 'rest',
        rhythm: 'variable', workStart: '13:00', workEnd: '19:00', sleepStart: '00:00', sleepEnd: '08:30', dinner: '20:00' },
      lifeProfile: { age: 47, heightCm: 158, weightKg: 59, relaxation: 'journal', commuteMinutes: 20, movementLimits: 'Đang hồi phục cổ chân' },
    } });
    assert.equal(secondProgram.status(), 200, await secondProgram.text());
    const secondSaved = await account(second.request);
    assert.equal(secondSaved.state.life.profile.weightKg, 59);
    const secondDay = secondSaved.state.weeks[today].days[today].activities as { id: string; start: number; category?: string }[];
    assert(!secondDay.some(item => item.category === 'movement'));
    assert.equal(secondDay.find(item => item.id === 'meal-dinner')?.start, 1200);
    assert.equal(secondDay.find(item => item.id === 'night-rest')?.start, 0);
    const secondPage = await second.newPage();
    await secondPage.goto(`${site}/#lich-trinh?ngay=${next}`);
    await secondPage.getByLabel('Công việc', { exact: true }).fill('Chăm gia đình');
    await secondPage.getByLabel('Từ giờ', { exact: true }).fill('09:00');
    await secondPage.getByLabel('Đến giờ', { exact: true }).fill('10:15');
    await secondPage.getByRole('button', { name: 'Lưu và xếp lịch' }).click();
    await secondPage.getByText('Ghi vài dòng về ngày hôm nay', { exact: true }).waitFor();
    const secondUpcoming = await account(second.request);
    assert(secondUpcoming.state.weeks[next]);
    assert.match(await secondPage.locator('[data-activity="meal-dinner"]').innerText(), /20:00/);
    assert.equal((await account()).state.days[next], undefined);
    const revision = (await account()).revision;
    const changes = await Promise.all([life({ type: 'learning', enabled: true }, { revision }),
      life({ type: 'learning', enabled: false }, { revision })]);
    assert.deepEqual(changes.map(response => response.status()).sort(), [200, 409]);

    const chat = async (message: string, entryId = randomUUID(), day = next) => first.request.post(site + '/api/bana', {
      headers, data: { accountId: firstApproved.id, entryId, day, thread: day, message },
    });
    await page.goto(`${site}/#bana?ngay=${next}`);
    await page.reload();
    const send = async (message: string) => {
      await page.locator('#bana-input').fill(message);
      await page.getByRole('button', { name: 'Gửi tin nhắn', exact: true }).click();
    };
    await send('Làm thêm từ 11h50 đến 12h10');
    await page.getByRole('button', { name: 'Áp dụng', exact: true }).waitFor();
    const proposed = (await account()).state.chats[next].at(-1);
    assert(proposed.proposal);
    assert.equal((await (await chat('Làm thêm từ 11h50 đến 12h10', proposed.replyTo)).json()).reply.proposal.id, proposed.proposal.id);
    const [applied] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/member') && response.request().method() === 'PATCH'),
      page.getByRole('button', { name: 'Áp dụng', exact: true }).click(),
    ]);
    assert.equal(applied.status(), 200);
    assert.equal((await applied.json()).decision, 'applied');
    await page.getByText(/Đã áp dụng vào lịch trình/).waitFor();
    await page.goto(`${site}/#lich-trinh?ngay=${next}`);
    await page.getByText('Làm thêm', { exact: true }).waitFor();
    assert.match(await page.locator('[data-activity="meal-lunch"]').innerText(), /12:10/);
    await page.getByRole('button', { name: 'Hoàn tác lần xếp lịch gần nhất' }).click();
    await page.getByText('Làm thêm', { exact: true }).waitFor({ state: 'hidden' });
    assert.match(await page.locator('[data-activity="meal-lunch"]').innerText(), /12:00/);

    await page.getByLabel('Công việc', { exact: true }).fill('Soạn báo cáo');
    await page.getByLabel('Từ giờ', { exact: true }).fill('20:00');
    await page.getByLabel('Đến giờ', { exact: true }).fill('21:15');
    await page.getByRole('button', { name: 'Lưu và xếp lịch' }).click();
    await page.getByText('Nghe một bài nhạc bạn thích', { exact: true }).waitFor();
    assert.match(await page.locator('[data-activity="care-1275"]').innerText(), /21:15/);
    assert.match(await page.locator('[data-activity="night-rest"]').innerText(), /22:15/);

    await page.goto(`${site}/#suc-khoe?ngay=${next}`);
    await page.getByRole('button', { name: /Chi tiết Vận động/ }).click();
    const movement = page.getByRole('dialog', { name: 'Vận động' });
    await movement.getByRole('button', { name: 'Tìm ngày tập khác trong tuần' }).click();
    await movement.getByRole('button', { name: 'Xác nhận chuyển ngày' }).click();
    await movement.getByText(/Đã dời sang/).waitFor();
    const deferred = (await account()).state.life.deferred[0];
    assert.equal(deferred.sourceDay, next);
    assert(deferred.targetDay > next);
    await movement.getByRole('button', { name: 'Hoàn tác chuyển ngày' }).click();
    await movement.getByText('Đã hoàn tác chuyển ngày.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');

    await page.goto(`${site}/#bana?ngay=${today}`);
    await send('Ngày mai tôi học từ 7h đến 11h30, làm việc 3 tiếng, tối muốn đi chơi với người yêu.');
    await page.getByRole('button', { name: 'Lưu các công việc' }).click();
    await page.getByRole('link', { name: 'Mở TimeLife' }).click();
    assert.equal((await account()).state.life.tasks.length, 3);
    await page.getByText('Lịch chưa khả thi', { exact: true }).waitFor();
    const pendingTask = (await account()).state.life.tasks[2];
    assert.equal(pendingTask.kind, 'personal');
    assert.equal(pendingTask.title, 'Đi chơi');
    assert.equal(pendingTask.duration, undefined);
    await page.getByText('Đi chơi · Cần nhập thời lượng', { exact: true }).waitFor();

    const reviewDay = shiftDay(next, 1);
    await page.goto(`${site}/#bana?ngay=${reviewDay}`);
    await send(`Ngày ${reviewDay} tôi học từ 7h15 đến 8h, làm việc 30 phút.`);
    const beforePreview = await account();
    await page.getByRole('button', { name: 'Xem lịch đề xuất', exact: true }).click();
    await page.getByRole('button', { name: 'Áp dụng lịch', exact: true }).waitFor();
    assert.deepEqual((await account()).state.life.tasks, beforePreview.state.life.tasks);
    await page.getByRole('button', { name: 'Áp dụng lịch', exact: true }).click();
    await page.getByText('Đã áp dụng vào lịch trình', { exact: true }).waitFor();
    const inline = await account();
    const inlineSchedule = Object.values(inline.state.life.taskSchedules)[0];
    assert(inline.state.history.some((entry: { proposal: { id: string; day: string } }) =>
      entry.proposal.id === inlineSchedule && entry.proposal.day === reviewDay));
    await page.reload();
    await page.getByText('Đã áp dụng vào lịch trình', { exact: true }).waitFor();

    const meetingDay = shiftDay(next, 2);
    await page.goto(`${site}/#bana?ngay=${meetingDay}`);
    await send('Tôi có cuộc họp đột xuất từ 17h đến 20h.');
    const [meetingSave] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/member') && response.request().method() === 'PATCH'),
      page.getByRole('button', { name: 'Áp dụng', exact: true }).click(),
    ]);
    assert.equal((await meetingSave.json()).decision, 'applied');
    await page.getByText('Đã áp dụng vào lịch trình', { exact: true }).waitFor();
    await page.goto(`${site}/#lich-trinh?ngay=${meetingDay}`);
    assert.match(await page.locator('[data-activity="meal-dinner"]').innerText(), /20:00/);
    assert.match(await page.locator('[data-activity="night-rest"]').innerText(), /22:15/);

    await page.goto(site + '/#cai-dat?muc=ho-so');
    await page.getByLabel('Cân nặng hiện tại (kg)').fill('68');
    await page.getByRole('button', { name: 'Lưu hồ sơ', exact: true }).click();
    await page.getByText('Đã lưu hồ sơ.', { exact: false }).waitFor();
    assert.equal((await account()).state.life.profile.weightKg, 68);
    await page.getByText('Dinh dưỡng, tập luyện và nhịp sống', { exact: true }).click();
    await page.getByRole('group', { name: 'Dị ứng thực phẩm' }).getByLabel('Cá', { exact: true }).check();
    await page.getByRole('button', { name: 'Lưu dinh dưỡng và nhịp sống', exact: true }).click();
    await page.getByText('Đã lưu thay đổi.', { exact: true }).waitFor();
    assert.equal((await account()).state.life.profile.weightKg, 68, 'saving lifestyle settings keeps the measured weight');
    assert.deepEqual((await account()).state.life.profile.allergies, ['fish']);
    const screens = { 'hom-nay': 'Hôm nay', bana: 'BANA', 'lich-trinh': 'Lịch trình',
      'suc-khoe': 'Chương trình cá nhân', 'tien-do': 'Tiến trình', 'cai-dat': 'Tài khoản' };
    for (const [screen, heading] of Object.entries(screens)) {
      await page.goto(`${site}/#${screen}`);
      await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor();
      for (const width of [320, 375, 390, 768, 1024, 1280, 1366, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${screen} overflow at ${width}`);
      }
    }
    assert.deepEqual(errors, []);

    const logout = await first.request.post(site + '/api/session', { headers, data: { action: 'logout' } });
    assert.equal(logout.status(), 200);
    assert.equal(await account(), null);
    await stopApp();
    await startApp();
    const otherDevice = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const login = await otherDevice.request.post(site + '/api/session', { headers, data: { action: 'login', email, password } });
    assert.equal(login.status(), 200, await login.text());
    const restored = await account(otherDevice.request);
    assert.equal(restored.id, firstApproved.id);
    assert.equal(restored.state.days[today].habits.find((habit: { id: string }) => habit.id === 'program-hydration').completed, true);
    assert.deepEqual(restored.state.life.profile.allergies, ['fish']);
    assert.equal(restored.state.life.memories[0].value, 'tránh buổi sáng');
    const mobile = await otherDevice.newPage();
    await mobile.goto(site + '/#tien-do');
    await mobile.reload();
    await mobile.getByRole('heading', { name: 'Tiến trình', exact: true }).waitFor();
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await mobile.locator('.account-compact a').click();
    await mobile.getByRole('heading', { name: 'Tài khoản', exact: true, level: 1 }).waitFor();
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    const rejected = await second.request.post(site + '/api/session', { headers, data: { action: 'delete-account', password: 'wrong' } });
    assert.equal(rejected.status(), 403);
    const deleted = await second.request.post(site + '/api/session', { headers, data: { action: 'delete-account', password } });
    assert.equal(deleted.status(), 200);
    assert.equal(await account(second.request), null);
    assert.equal((await account(otherDevice.request)).id, firstApproved.id);

    const recovery = await browser.newContext();
    recovery.setDefaultTimeout(12_000);
    const resetPage = await recovery.newPage();
    await resetPage.goto(site + '/#tai-khoan');
    await resetPage.getByRole('button', { name: 'Quên mật khẩu?' }).click();
    await resetPage.getByLabel('Email', { exact: true }).fill(email);
    await resetPage.getByRole('button', { name: 'Gửi liên kết đặt lại' }).click();
    await resetPage.getByText(/Nếu email có tài khoản/).waitFor();
    for (let i = 0; i < 40 && !mail.length; i++) await delay(100);
    assert.equal(mail.length, 1);
    assert.deepEqual(mail[0].to, [email]);
    const link = mail[0].text.match(/http:\/\/localhost[^\s]+/)?.[0];
    assert(link && new URL(link).origin === site);
    const absent = await recovery.request.post(site + '/api/session', { headers,
      data: { action: 'forgot-password', email: 'does-not-exist@example.test' } });
    assert.equal(absent.status(), 202);
    await resetPage.goto(link);
    const newPassword = 'Alternate-local-verified-password-2026';
    await resetPage.getByLabel('Mật khẩu mới', { exact: true }).fill(newPassword);
    await resetPage.getByLabel('Nhập lại mật khẩu mới').fill(newPassword);
    await resetPage.getByRole('button', { name: 'Đổi mật khẩu' }).click();
    await resetPage.getByText('Đã đổi mật khẩu. Bạn có thể đăng nhập lại.').waitFor();
    assert.equal(await account(otherDevice.request), null);
    const replay = await recovery.request.post(site + '/api/session', { headers,
      data: { action: 'reset-password', token: new URLSearchParams(new URL(link).hash.split('?')[1]).get('ma'), password: newPassword } });
    assert.equal(replay.status(), 400);
    const oldLogin = await recovery.request.post(site + '/api/session', { headers, data: { action: 'login', email, password } });
    assert.equal(oldLogin.status(), 401);
    const newLogin = await recovery.request.post(site + '/api/session', { headers, data: { action: 'login', email, password: newPassword } });
    assert.equal(newLogin.status(), 200, await newLogin.text());
    assert.equal((await account(recovery.request)).id, firstApproved.id);
    assert.equal(mail.length, 1);
  } catch (error) {
    // Report the real failure; on Windows a cleanup error could otherwise replace it.
    console.error(error);
    throw error;
  } finally {
    await browser?.close();
    await stopApp();
    await socket?.stop();
    await db?.close();
    await new Promise<void>((resolve, reject) => mailServer.close(error => error ? reject(error) : resolve()));
    if (dirname(resolve(dir)) === base && basename(dir).startsWith('bfit-beta-e2e-')) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
