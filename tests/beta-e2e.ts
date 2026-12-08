import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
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

test('BANA Beta runs against real SQLite, from onboarding through consent, planning, chat and account isolation', { timeout: 120_000 }, async () => {
  const base = resolve(tmpdir());
  const dir = await mkdtemp(join(base, 'bfit-beta-e2e-'));
  const legacy = new DatabaseSync(join(dir, 'members.sqlite'));
  const legacyId = randomUUID();
  legacy.exec(`CREATE TABLE members (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, verifier TEXT NOT NULL,
    state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  legacy.prepare('INSERT INTO members VALUES (?, ?, ?, ?, ?, ?)').run(legacyId, 'legacy@example.test', 'unused', 'unused',
    JSON.stringify({ name: 'Giữ nguyên hồ sơ cũ' }), 4);
  legacy.close();
  const assignedPort = await port();
  const site = `http://localhost:${assignedPort}`;
  const child = spawn(process.execPath, [join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'start',
    '--hostname', '127.0.0.1', '--port', String(assignedPort)], {
    env: { ...process.env, BFIT_DATA_DIR: dir, BFIT_APP_ORIGIN: site, BFIT_BANA_URL: '', BFIT_BANA_TOKEN: '',
      BFIT_OPENAI_API_KEY: '', BFIT_OPENAI_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let startup = '';
  child.stdout.on('data', chunk => { startup = (startup + String(chunk)).slice(-4000); });
  child.stderr.on('data', chunk => { startup = (startup + String(chunk)).slice(-4000); });
  let browser: Browser | undefined;
  const headers = { origin: site };
  try {
    browser = await chromium.launch({ executablePath: process.env.BFIT_TEST_BROWSER || undefined, headless: true });
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) assert.fail(startup);
      const response = await fetch(site).catch(() => undefined);
      if (response?.ok) break;
      if (i === 99) assert.fail(startup);
      await delay(150);
    }
    const first = await browser.newContext({ locale: 'vi-VN', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const second = await browser.newContext();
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
    await register(first.request, 'Thành viên kiểm thử');
    const migrated = new DatabaseSync(join(dir, 'members.sqlite'), { readOnly: true });
    assert.equal(migrated.prepare('PRAGMA user_version').get()?.user_version, 1);
    assert.equal(migrated.prepare('SELECT revision FROM members WHERE id = ?').get(legacyId)?.revision, 4);
    migrated.close();
    const page = await first.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(site + '/#bat-dau');
    await page.getByLabel('Mục tiêu cụ thể').fill('Đi bộ đều và nghỉ đủ');
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByLabel('Nhịp làm việc').selectOption('fixed');
    await page.getByLabel('Bắt đầu làm việc').fill('09:00');
    await page.getByLabel('Kết thúc làm việc').fill('17:00');
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByLabel('Giờ đi ngủ').fill('22:15');
    await page.getByLabel('Giờ thức dậy').fill('06:45');
    await page.getByLabel('Bữa trưa', { exact: true }).fill('12:00');
    await page.getByLabel('Bữa tối', { exact: true }).fill('19:00');
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByLabel('Số buổi bạn muốn mỗi tuần').selectOption('4');
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('button', { name: 'Xác nhận kế hoạch tuần' }).click();
    await page.waitForURL('**/#suc-khoe');
    await page.getByText('Đi bộ đều và nghỉ đủ', { exact: true }).waitFor();
    assert.equal(await page.locator('#program-day-schedule button[aria-haspopup="dialog"]').count(), 4);
    const firstApproved = await account();
    assert(firstApproved.state.weeks[today].days[today].activities.some((item: { protection?: string }) => item.protection === 'sleep'));

    const next = shiftDay(mondayOf(today), 7);
    const nextProgram = await first.request.patch(site + '/api/member', { headers, data: {
      action: 'program', accountId: firstApproved.id, revision: firstApproved.revision, expectedRevision: firstApproved.revision, start: next,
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
    await page.getByText('Việc linh hoạt và định kỳ', { exact: true }).click();
    await page.getByRole('button', { name: 'Xem trước lịch ngày này' }).click();
    await page.getByText('Lịch chưa khả thi', { exact: true }).waitFor();
    await page.getByText(/Việc cá nhân · Cần nhập thời lượng/).waitFor();

    await page.goto(site + '/#cai-dat');
    await page.getByText('Hồ sơ lối sống', { exact: true }).click();
    await page.getByLabel('Cân nặng (kg)').fill('68');
    await page.getByRole('group', { name: 'Dị ứng thực phẩm' }).getByLabel('Cá', { exact: true }).check();
    await page.getByRole('button', { name: 'Lưu hồ sơ', exact: true }).click();
    await page.getByText('Đã lưu thay đổi.', { exact: true }).waitFor();
    assert.deepEqual((await account()).state.life.profile.allergies, ['fish']);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `overflow at ${width}`);
    }
    assert.deepEqual(errors, []);

    const rejected = await second.request.post(site + '/api/session', { headers, data: { action: 'delete-account', password: 'wrong' } });
    assert.equal(rejected.status(), 403);
    const deleted = await second.request.post(site + '/api/session', { headers, data: { action: 'delete-account', password } });
    assert.equal(deleted.status(), 200);
    assert.equal(await account(second.request), null);
    assert.equal((await account()).id, firstApproved.id);
  } finally {
    await browser?.close();
    if (child.exitCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    if (dirname(resolve(dir)) === base && basename(dir).startsWith('bfit-beta-e2e-')) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
