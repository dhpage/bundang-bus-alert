// npm run build && npm run test:e2e. No production API, credentials or browser profile are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { createMemoryFeedbackStore } from '../netlify/functions/_lib/feedbackStore.js';
import { executeFeedbackRoom } from '../netlify/functions/feedback-room.js';
import { executeFeedbackTyping, executeFeedbackAdmin } from '../netlify/functions/feedback-typing.js';

const endpoints = {
  'feedback-room': executeFeedbackRoom,
  'feedback-typing': executeFeedbackTyping,
  'feedback-admin': executeFeedbackAdmin,
};

test('두 빌드 진입점은 각자의 버전·매니페스트·아이콘과 정적 리소스를 사용한다', async () => {
  const read = path => readFile('dist/' + path, 'utf8');
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  assert.equal(pkg.version, '4.0.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  for (const [entry, prefix, start] of [['index', '', '/'], ['admin', 'admin-', '/admin']]) {
    const html = await read(entry + '.html');
    const manifestPath = prefix + 'manifest.webmanifest';
    const manifest = JSON.parse(await read(manifestPath));
    assert.match(html, /<title>.*v4\.0<\/title>/);
    assert.ok(html.includes('href="/' + manifestPath + '"'));
    assert.deepEqual([manifest.id, manifest.start_url, manifest.scope], [start, start, start]);
    assert.equal(manifest.display, 'standalone');
    for (const size of [192, 512]) {
      const icon = manifest.icons.find(i => i.sizes === size + 'x' + size);
      const png = await readFile('dist' + icon.src);
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
    }
    const worker = await read(prefix + 'sw.js');
    const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1]);
    assert.ok(assets.length > 0);
    for (const path of assets) {
      assert.ok(worker.includes(path));
      const content = await read(path.slice(1));
      assert.doesNotMatch(content, /VITE_[A-Z_]*(?:KEY|TOKEN|PASSWORD)|ADMIN_PASSWORD|DATA_GO_KR_API_KEY/);
    }
  }
});

function testFunctions(deps) {
  return {
    name: 'test-only-functions',
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const { pathname, searchParams } = new URL(req.url, 'http://localhost');
        if (!/^\/(?:api|\.netlify\/functions)\//.test(pathname)) return next();
        const execute = endpoints[pathname.split('/').at(-1)];
        if (pathname.endsWith('/gbis-location') && searchParams.get('routeId') === '241221002') {
          const data = ['1001', '1002', '1003'].map(vehicleNo => ({
            busId: vehicleNo, vehicleNo: '테스트' + vehicleNo, routeId: '241221002',
            routeName: '8', routeType: 'VILLAGE', position: { lat: 37.4058667, lng: 127.1553833 },
          }));
          return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            ok: true, fetchedAt: new Date().toISOString(), data,
          }));
        }
        // Exercise the app's local bus fallback without sending real credentials.
        if (!execute) return res.writeHead(503).end();
        try {
          let body = '';
          req.setEncoding('utf8');
          for await (const chunk of req) body += chunk;
          const response = await execute({
            httpMethod: req.method, headers: req.headers, body,
            queryStringParameters: Object.fromEntries(searchParams),
          }, deps);
          res.writeHead(response.statusCode, response.headers).end(response.body);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

const visible = locator => locator.first().waitFor({ state: 'visible' });
const hidden = locator => locator.first().waitFor({ state: 'hidden' });
const tab = (page, name) => page.locator('nav:visible').getByRole('button', { name }).click();
async function fits(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, '가로 넘침 ' + overflow + 'px, 너비 ' + page.viewportSize().width);
}

test('PC·모바일 화면, 정류장, 양방향 대화와 두 PWA를 독립 브라우저 환경에서 확인한다', { timeout: 150000 }, async t => {
  // Leading and trailing spaces are part of the configured password.
  const deps = { store: createMemoryFeedbackStore(), adminPassword: ' ' + randomUUID() + ' ' };
  const server = await preview({
    plugins: [testFunctions(deps)],
    preview: { host: '127.0.0.1', port: 0, open: false },
  });
  t.after(() => server.close());
  const baseURL = 'http://127.0.0.1:' + server.httpServer.address().port;
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const errors = [];
  async function device(mobile) {
    const context = await browser.newContext({
      baseURL, locale: 'ko-KR', isMobile: mobile, hasTouch: mobile,
      viewport: mobile ? { width: 360, height: 740 } : { width: 1366, height: 850 },
    });
    context.setDefaultTimeout(12000);
    // Keep the real WebGL renderer and remove all dependencies on remote tiles.
    await context.route('https://**/*', route => route.fulfill({
      json: { version: 8, sources: {}, layers: [{ id: 'test', type: 'background' }] },
    }));
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    return context;
  }
  const userContext = await device(true);
  const adminContext = await device(false);
  const user = await userContext.newPage();
  const admin = await adminContext.newPage();
  admin.on('dialog', dialog => dialog.accept());
  await user.goto('/');
  await admin.goto('/admin?from=test');
  await visible(admin.locator('input[type=password]'));
  await visible(user.getByLabel('내 위치 복귀'));
  await t.test('320·390·768·1366px 메뉴 5개와 홈 복귀', async () => {
    for (const width of [320, 390, 768, 1366]) {
      await user.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      assert.equal(await user.locator('nav:visible button').count(), 5);
      for (const name of ['공지사항', '커뮤니티', '설정', '피드백', '홈']) {
        await tab(user, name);
        if (name === '홈') await visible(user.locator('.bus-main'));
        else await hidden(user.locator('.bus-main'));
        if (name === '피드백') await visible(user.locator('textarea'));
        await fits(user);
      }
    }
  });
  await t.test('세 정류장 검색, 8번 연동 카드와 실제 정차 정류장으로 이동', async () => {
    await user.setViewportSize({ width: 390, height: 844 });
    for (const [keyword, message] of [
      ['야탑3치안센터', /무정차 통과/], ['목련마을SK', /야탑고교.*하차/], ['야탑고교', /정차 기준.*도달 시간 거의 동일/],
    ]) {
      await user.getByLabel('버스 노선 또는 정류장 검색').fill(keyword);
      await user.getByLabel('버스 노선 또는 정류장 검색').press('Enter');
      await user.getByLabel('노선 및 정류장 검색 결과').getByRole('button').filter({ hasText: keyword }).first().click();
      await visible(user.locator('.bus-main').getByText(message));
      await fits(user);
    }
    await user.getByTitle('8번 노선 전체 경로·버스 보기').click();
    await visible(user.locator('#station-arrival-heading').filter({ hasText: '목련마을SK' }));
    await fits(user);
    await user.setViewportSize({ width: 1366, height: 900 });
    await tab(user, '설정');
    await tab(user, '홈');
    for (const plate of ['1001', '1002', '1003']) {
      const marker = user.locator('button[aria-label*="차량 테스트' + plate + '"]');
      await marker.click();
      await visible(user.getByLabel('테스트' + plate + ' 실시간 상세 정보'));
      await user.getByLabel('버스 상세 정보 닫기').click();
    }
    await user.setViewportSize({ width: 390, height: 844 });
  });
  await t.test('첫 작성·연속 전송·관리자 인증과 읽음·양방향 입력·차단 및 해제', async () => {
    await tab(user, '피드백');
    const name = user.locator('form:visible input[type=text]');
    const anonymous = user.getByRole('checkbox', { name: '익명' });
    await anonymous.check();
    assert.equal(await name.isDisabled(), true);
    await anonymous.uncheck();
    await name.fill('테스트 승객');
    await user.locator('textarea').fill('첫 문의입니다');
    await user.locator('form:visible button[type=submit]').click();
    await visible(user.getByText('첫 문의입니다', { exact: true }));
    await hidden(anonymous);
    const input = user.locator('form:visible input[type=text]');
    await input.fill('연속 메시지');
    await input.press('Enter');
    await visible(user.getByText('연속 메시지', { exact: true }));
    const one = user.getByText('1', { exact: true }).filter({ visible: true });
    await visible(one);
    const password = admin.locator('input[type=password]');
    await password.fill(deps.adminPassword.trim());
    await password.press('Enter');
    await visible(admin.getByText('비밀번호가 일치하지 않습니다.', { exact: true }));
    await password.fill(deps.adminPassword);
    await password.press('Enter');
    const room = admin.getByRole('button').filter({ hasText: '테스트 승객' });
    await visible(room);
    await admin.reload();
    await room.click();
    await visible(admin.getByText('첫 문의입니다', { exact: true }));
    await hidden(one);
    await input.fill('작성 중인 메시지');
    await visible(admin.getByText(/상대방이 작성 중/));
    await input.fill('');
    const reply = admin.locator('form input[type=text]');
    await reply.fill('관리자 답변입니다');
    await visible(user.getByText(/상대방이 작성 중/));
    await tab(user, '공지사항');
    await reply.press('Enter');
    const receipt = admin.getByText('1', { exact: true });
    await visible(receipt);
    await tab(user, '피드백');
    await visible(user.getByText('관리자 답변입니다', { exact: true }));
    await hidden(receipt);
    await admin.setViewportSize({ width: 320, height: 640 });
    await fits(admin);
    await admin.getByRole('button', { name: '사용자 차단' }).click();
    await visible(user.locator('form:visible input:disabled'));
    await admin.getByRole('button', { name: '차단 해제' }).click();
    await visible(user.locator('form:visible input:enabled'));
    await fits(user);
  });
  await t.test('같은 기기에 두 서비스 워커 활성화, 독립 캐시와 오프라인 재실행', async () => {
    const second = await userContext.newPage();
    await second.goto('/admin');
    for (const [page, script] of [[user, '/sw.js'], [second, '/admin-sw.js']]) {
      await page.waitForFunction(path => navigator.serviceWorker.controller?.scriptURL === location.origin + path, script);
    }
    const cachesByName = await second.evaluate(async () => Promise.all((await caches.keys()).map(async name => {
      const requests = await (await caches.open(name)).keys();
      return requests.map(r => new URL(r.url).pathname);
    })));
    assert.equal(cachesByName.length, 2, JSON.stringify(cachesByName));
    assert.ok(cachesByName.some(paths => paths.includes('/') && !paths.includes('/admin')));
    assert.ok(cachesByName.some(paths => paths.includes('/admin') && !paths.includes('/')), JSON.stringify(cachesByName));
    for (const paths of cachesByName) {
      assert.ok(paths.some(path => path.endsWith('.css')) && paths.some(path => path.endsWith('.js')));
      assert.ok(!paths.some(path => /^\/(?:api|\.netlify)\//.test(path)));
    }
    await userContext.setOffline(true);
    await Promise.all([user.reload(), second.reload()]);
    await visible(user.locator('.bus-main'));
    await visible(second.locator('input[type=password]'));
  });
  assert.deepEqual(errors, []);
});
