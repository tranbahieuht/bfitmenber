import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { currentStep, totp } from '../lib/server/admin-auth';
import { planFor, type MemberAccount } from '../lib/member-data';

const today = '2026-12-16';
const at = Date.parse(today + 'T07:30:00+07:00');

test('Member → BANA → coach review at 07:30, with independent browser sessions', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bfit-review-'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert(address && typeof address === 'object');
  socket.close();
  await once(socket, 'close');
  const site = 'http://localhost:' + address.port;
  const headers = { origin: site };
  const env = { ...process.env, BFIT_DATA_DIR: dir, BFIT_POSTGRES_URL: '', DATABASE_URL: '', VERCEL: '',
    BFIT_APP_ORIGIN: site, BFIT_BANA_URL: '', BFIT_OPENAI_API_KEY: '', BFIT_RESET_MAIL_KEY: '', BFIT_RESET_MAIL_FROM: '' };
  // Only the test server process sees this clock. There is no runtime switch in the app.
  const preload = join(dir, 'clock.cjs');
  await writeFile(preload, `const RealDate = Date;
    global.Date = new Proxy(RealDate, {
      construct(target, args) { return Reflect.construct(target, args.length ? args : [${at}]) },
      apply() { return new RealDate(${at}).toString() },
      get(target, key) { return key === 'now' ? () => ${at} : Reflect.get(target, key) }
    });`);
  const email = 'review@example.test';
  const password = randomUUID();
  const createdOwner = execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/create-admin.mts', '--email', email],
    { env: { ...env, BFIT_ADMIN_PASSWORD: password }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const secret = JSON.parse(createdOwner.slice(createdOwner.indexOf('{'), createdOwner.lastIndexOf('}') + 1)).totpSecret;
  const app = spawn(process.execPath, ['--require', preload, 'node_modules/next/dist/bin/next', 'start',
    '--hostname', '127.0.0.1', '--port', String(address.port)], { env, stdio: 'inherit' });
  const browser = await chromium.launch({ executablePath: process.env.BFIT_TEST_BROWSER || undefined });
  const errors: string[] = [];
  const makePage = async () => {
    const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(at));
    page.on('pageerror', error => errors.push(error.message));
    return page;
  };
  const inspect = async (page: Page, screen: string) => {
    for (const width of [320, 390, 768, 1366, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(150);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), screen + ' overflow at ' + width);
      if (process.env.BFIT_QA_SHOTS && [390, 1440].includes(width)) {
        await page.screenshot({ path: join(process.env.BFIT_QA_SHOTS, screen + '-' + width + '.png'), animations: 'disabled' });
      }
    }
  };
  const admin = await makePage();
  const page = await makePage();
  try {
    for (let i = 0; i < 80; i++) {
      if ((await fetch(site).catch(() => undefined))?.ok) break;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    await admin.goto(site + '/admin/login');
    await admin.getByLabel('Tên đăng nhập hoặc email').fill(email);
    await admin.getByLabel('Mật khẩu').fill(password);
    const signIn = admin.getByRole('button', { name: 'Đăng nhập' });
    await signIn.click();
    await admin.getByLabel('Mã xác thực 6 số').fill(totp(secret, currentStep(at)));
    await signIn.click();
    await admin.getByRole('heading', { name: 'Tổng quan' }).waitFor();
    const username = 'an-thu';
    const otherPassword = randomUUID();
    const created = await admin.request.post(site + '/api/admin/members', { headers, data: { name: 'Minh An', username, password: otherPassword } });
    assert.equal(created.status(), 201);
    const memberPassword = randomUUID();
    const res = await admin.request.post(site + '/api/admin/members', { headers, data: { username: 'ha-thu', name: 'Hà Anh', password: memberPassword } });
    assert.equal(res.status(), 201);
    const id = (await res.json()).id;
    const member = async (): Promise<MemberAccount> => (await (await page.request.get(site + '/api/member')).json()).account;
    const patch = async (params: object) => page.request.patch(site + '/api/member', { headers, data: { accountId: id, revision: (await member()).revision, requestId: randomUUID(), ...params } });
    const manage = async (params: object) => admin.request.patch(site + '/api/admin/members/' + id, { headers, data: { expectedRevision: (await member()).revision, ...params } });
    await page.goto(site);
    await page.getByLabel('Tên đăng nhập hoặc email').fill('ha-thu');
    await page.getByLabel(/Mật khẩu/).fill(memberPassword);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.waitForURL('**/#bat-dau');
    await page.getByLabel('Mục tiêu cụ thể').waitFor();
    await inspect(page, 'onboarding');
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await click('Tiếp tục');
    await click('22:00 – 06:00');
    await click('07:00 · 12:00 · 19:00');
    await click('Xem trước tuần đầu');
    await click('Xác nhận kế hoạch tuần');
    await page.waitForURL('**/#hom-nay');
    await page.reload();
    await page.getByRole('heading', { name: 'Hôm nay', exact: true }).waitFor();
    await page.locator('#bana-input').waitFor();
    await inspect(page, 'today');
    const start = (await member()).state;
    assert(start.weeks?.[today] && !start.sample && !start.support?.shareCare && !start.profile?.shareAiContext);
    const plan = planFor(start, today);
    assert(plan.activities.length);
    assert((await patch({ action: 'support.consent', share: true })).ok());
    const detail = async () => (await (await admin.request.get(site + '/api/admin/members/' + id)).json()).member;
    assert.deepEqual(planFor((await detail()).state, today), plan);
    assert((await manage({ action: 'mode', mode: 'MANUAL' })).ok());
    await page.goto(site + '/#bana');
    await page.reload();
    const send = async (message: string) => {
      await page.locator('#bana-input').fill(message);
      await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/bana')), click('Gửi tin nhắn')]);
      await page.getByText(message, { exact: true }).first().waitFor();
      return (await member()).state.chats[today].at(-1)!;
    };
    assert.match((await send('hn t hop 8h30')).text, /kết thúc lúc mấy giờ/);
    const old = (await send('đến 9h30')).proposal;
    assert(old);
    const draft = (await send('à 10h mới xong')).proposal;
    assert(draft);
    assert.equal(draft.changes[0].after.start, 510);
    assert.equal(draft.changes[0].after.duration, 90);
    await page.reload();
    await page.getByRole('button', { name: 'Gửi duyệt', exact: true }).waitFor();
    assert.equal((await (await patch({ action: 'decide', id: old.id, accept: true })).json()).decision, 'duplicate');
    assert.equal((await member()).state.decisions[old.id], 'dismissed');
    await inspect(page, 'chat');
    await click('Gửi duyệt');
    await page.getByText(/Chờ người phụ trách duyệt/).first().waitFor();
    const queued = (await member()).state;
    assert.equal(queued.decisions[draft.id], 'pending');
    assert.deepEqual(planFor(queued, today), plan);
    const record = await detail();
    assert(!JSON.stringify(record).includes('hn t hop') && !record.state.coach.proposals[0].schedule);
    await admin.goto(site + '/admin');
    const open = admin.getByRole('link', { name: /So sánh và duyệt/ });
    await open.waitFor();
    await inspect(admin, 'admin');
    await open.click();
    await admin.getByText(/Trước và sau/).first().waitFor();
    await inspect(admin, 'review');
    await admin.getByRole('button', { name: 'Duyệt', exact: true }).click();
    await admin.getByText('Đã duyệt và áp dụng cho thành viên.').waitFor();
    await page.reload();
    await page.getByText('Đã áp dụng vào lịch trình', { exact: true }).waitFor();
    const approved = (await member()).state;
    assert.equal(approved.decisions[draft.id], 'applied');
    assert.deepEqual(approved.weeks, start.weeks);
    const meetings = planFor(approved, today).activities.filter(item => item.kind === 'meeting');
    assert.deepEqual(meetings.map(item => [item.start, item.duration]), [[510, 90]]);
    assert.deepEqual(planFor((await detail()).state, today), planFor(approved, today));
    assert((await (await patch({ action: 'undo', day: today })).json()).pendingReview);
    const undo = (await member()).state.coach!.proposals[0];
    assert.equal(undo.operation, 'undo');
    assert((await manage({ action: 'proposal.decide', id: undo.id, approve: true })).ok());
    await page.reload();
    await page.getByText('Đã hoàn tác', { exact: true }).waitFor();
    assert.deepEqual(planFor((await member()).state, today), plan);
    // The page still has a valid-looking card when the coach locks the day.
    assert((await manage({ action: 'mode', mode: 'HYBRID' })).ok());
    await page.reload();
    const candidate = (await send('Hôm nay họp từ 15h đến 16h')).proposal;
    assert(candidate);
    await page.getByRole('button', { name: 'Áp dụng', exact: true }).waitFor();
    assert((await manage({ action: 'lock.add', scope: 'day', day: today, reason: 'Kiểm tra khóa lịch' })).ok());
    await click('Áp dụng');
    await page.getByText(/Chưa thể áp dụng/).first().waitFor();
    await click('Xem lại yêu cầu');
    const input = page.locator('#bana-input');
    assert.match(await input.inputValue(), /15:00/);
    const lock = (await member()).state.coach!.locks.find(item => item.scope === 'day')!;
    assert((await manage({ action: 'lock.remove', id: lock.id })).ok());
    assert.equal((await patch({ action: 'decide', id: candidate.id, accept: true })).status(), 409);
    await page.reload();
    assert.deepEqual(planFor((await member()).state, today), plan);

    // Lose the response *after* the write. A retry must reuse the same message id.
    await page.setViewportSize({ width: 390, height: 500 });
    await page.route('**/api/bana', async route => {
      const response = await route.fetch();
      assert(response.ok());
      await new Promise(resolve => setTimeout(resolve, 500));
      await route.abort('failed');
    }, { times: 1 });
    const message = 'Mình bận quá';
    await input.fill(message);
    await input.press('Enter');
    await click('Thử lại');
    await page.getByText(message, { exact: true }).waitFor();
    await page.reload();
    await page.getByText(message, { exact: true }).waitFor();
    const retried = (await member()).state;
    const sent = retried.chats[today].filter(item => item.text === message);
    assert.equal(sent.length, 1);
    assert.equal(retried.chats[today].filter(item => item.replyTo === sent[0].id).length, 1);
    assert.deepEqual(planFor(retried, today), plan);
    // End the session in a second tab. The old draft must never pass to another account.
    await input.fill('Bản nháp riêng');
    const other = await page.context().newPage();
    other.setDefaultTimeout(8000);
    await other.clock.setFixedTime(new Date(at));
    await other.goto(site + '/#tai-khoan');
    await other.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await page.getByLabel('Tên đăng nhập hoặc email').waitFor();
    assert.equal(await page.getByText(message, { exact: true }).count(), 0);
    await other.getByLabel('Tên đăng nhập hoặc email').fill(username);
    await other.getByLabel(/Mật khẩu/).fill(otherPassword);
    await other.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await other.getByLabel('Mục tiêu cụ thể').waitFor();
    await input.waitFor();
    const switched = await member();
    assert.notEqual(switched.id, id);
    assert.deepEqual(switched.state.chats, {});
    assert.equal(await input.inputValue(), '');
    assert.equal(await page.getByText(message, { exact: true }).count(), 0);
    const choose = (name: string) => other.getByRole('button', { name, exact: true }).click();
    await choose('09:00 – 17:00');
    await choose('Tiếp tục');
    await choose('Quay lại');
    assert.equal(await other.getByLabel('Bắt đầu làm việc').inputValue(), '09:00');
    await choose('Tiếp tục');
    await choose('22:00 – 06:00');
    await choose('07:00 · 12:00 · 19:00');
    await choose('Xem trước tuần đầu');
    await choose('Xác nhận kế hoạch tuần');
    await other.waitForURL('**/#hom-nay');
    await other.reload();
    await other.locator('#bana-input').waitFor();
    assert.equal((await member()).state.profile?.workStart, '09:00');
    await inspect(other, 'today-work');
    await page.context().clearCookies();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByLabel('Tên đăng nhập hoặc email').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    app.kill();
    if (app.exitCode === null && app.signalCode === null) await once(app, 'exit');
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
