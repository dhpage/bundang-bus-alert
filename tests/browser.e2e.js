// npm run build && npm run test:e2e. No production API, credentials or browser profile are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { normalizeArrivals, normalizeRouteStations } from '../netlify/functions/_lib/normalizers.js';
import { createMemoryFeedbackStore } from '../netlify/functions/_lib/feedbackStore.js';
import { executeFeedbackRoom } from '../netlify/functions/feedback-room.js';
import { executeFeedbackTyping, executeFeedbackAdmin } from '../netlify/functions/feedback-typing.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';

const endpoints = {
  'feedback-room': executeFeedbackRoom,
  'feedback-typing': executeFeedbackTyping,
  'feedback-admin': executeFeedbackAdmin,
  'route-plan': (event) => executeRoutePlan(event, { apiKey: '' }),
  'ai-assistant': (event) => executeAiAssistant(event, { geminiApiKey: '' }),
};

test('두 빌드 진입점은 각자의 버전·매니페스트·아이콘과 정적 리소스를 사용한다', async () => {
  const read = path => readFile('dist/' + path, 'utf8');
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  assert.equal(pkg.version, '4.2.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  for (const [entry, prefix, start] of [['index', '', '/'], ['admin', 'admin-', '/admin']]) {
    const html = await read(entry + '.html');
    const manifestPath = prefix + 'manifest.webmanifest';
    const manifest = JSON.parse(await read(manifestPath));
    assert.match(html, /<title>.*v4\.2 Dev<\/title>/);
    assert.match(manifest.description, /v4\.2 Dev/);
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
      assert.doesNotMatch(content, /VITE_[A-Z_]*(?:KEY|TOKEN|PASSWORD)|ADMIN_PASSWORD|DATA_GO_KR_API_KEY|SEOUL_TDATA_API_KEY|GEMINI_API_KEY/);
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
        // A controlled route through a non-stop prefix, near the Seohyeon junction.
        if ((pathname.endsWith('/gbis-station') && searchParams.get('keyword') === '분당시험역') ||
            (pathname.endsWith('/gbis-arrival') && searchParams.get('stationId') === '206099011')) {
          const stops = normalizeRouteStations([
            { stationId: '206099010', stationName: '차고지(미정차)', stationSeq: 1 },
            { stationId: '206099011', stationName: '분당시험역', regionName: '성남', stationSeq: 2, x: 127.1250474, y: 37.3871 },
            { stationId: '206099012', stationName: '서현시험교차로', stationSeq: 3 },
          ]);
          const data = pathname.endsWith('/gbis-station')
            // Search only knows the destination. Arrivals identify the actual next stop.
            ? { mode: 'search', stations: [{ ...stops[1], stationSeq: null, isOrigin: false, nextStationName: '', directionLabel: '종점 방면' }] }
            : normalizeArrivals([{ stationId: '206099011', routeId: 'test-line', routeName: '412', staOrder: 2 }], {
                stationId: '206099011', routeBundle: { stations: stops, routeInfo: { routeName: '412' } },
              });
          return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            ok: true, fetchedAt: new Date().toISOString(), data,
          }));
        }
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

test('PC·태블릿·모바일 화면, 정류장, 양방향 대화와 두 PWA를 독립 브라우저 환경에서 확인한다', { timeout: 240000 }, async t => {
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
  await t.test('Dev 공지, 테마 저장·새로고침, 시스템 색상 변경과 관리자·지도 동기화', async () => {
    const other = await userContext.newPage();
    await other.goto('/admin');
    await visible(other.locator('input[type=password]'));
    await user.emulateMedia({ colorScheme: 'light' });
    await tab(user, '공지사항');
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.2 Dev', { exact: true }));
    await visible(user.getByText('v4.1 (Dev 승격)'));
    await tab(user, '설정');
    const theme = async (page, name) => {
      await page.locator('html[data-theme="' + name + '"]').waitFor({ state: 'attached' });
      assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), name);
    };
    const choose = mode => user.locator('input[name=theme-mode][value=' + mode + ']').check();
    await choose('dark');
    await theme(other, 'dark');
    await user.reload();
    await theme(user, 'dark');
    assert.equal(await user.evaluate(() => localStorage.getItem('bundang-theme')), 'dark');
    const canvas = user.locator('.bundang-map-root[data-theme=dark] .maplibregl-canvas');
    await visible(canvas);
    assert.match(await canvas.evaluate(el => getComputedStyle(el).filter), /invert/);
    await tab(user, '설정');
    await choose('light');
    await theme(other, 'light');
    await user.emulateMedia({ colorScheme: 'dark' });
    await theme(user, 'light');
    await choose('system');
    await theme(user, 'dark');
    await user.emulateMedia({ colorScheme: 'light' });
    await theme(user, 'light');
    await other.close();
    await tab(user, '홈');
    await visible(user.locator('.bundang-map-root[data-theme=light] .maplibregl-canvas'));
  });
  const input = user.getByLabel('버스 노선 또는 정류장 검색');
  const results = user.getByLabel('노선 및 정류장 검색 결과');
  async function submit(query) {
    await input.fill(query);
    await input.press('Enter');
  }
  await t.test('오탈자 후보로 한 번에 검색하고 목적지·번호·거리·광역 조건을 구별한다', async () => {
    for (const name of ['야탑', '미금']) {
      await input.fill(name + '여');
      await user.getByRole('button', { name: '혹시 ' + name + '역 찾으시나요?', exact: true }).click();
      assert.equal(await input.inputValue(), name + '역');
      await visible(results.getByRole('button').filter({ hasText: name + '역.' }));
    }
    await submit('야탑역 가는 버스');
    await visible(results.getByText(/야탑역.*정차하는/));
    await visible(results.getByText('380번 노선', { exact: true }));
    await submit('미금역 380번');
    // In the controlled catalogue 380 does not call at Migeum.
    await visible(results.getByText(/경유 노선을 찾지 못했습니다/));
    await results.getByRole('button', { name: '380번 노선 확인' }).click();
    await visible(results.getByRole('button').filter({ hasText: /380.*↔/ }));
    assert.equal(await input.inputValue(), '380');
    const all = user.getByRole('tab', { name: '통합', exact: true });
    await all.click();
    await submit('미금역 380번');
    await results.getByRole('button', { name: /미금역.*정류장 확인/ }).click();
    await visible(results.getByRole('button').filter({ hasText: '미금역.' }));
    await all.click();
    await submit('야탑고교 8번');
    await visible(results.getByText(/경유 노선을 찾지 못했습니다/));
    assert.equal(await results.getByText('8번 노선', { exact: true }).count(), 0);
    await submit('서현역 근처 정류장');
    await visible(results.getByText(/직선거리 1km/));
    await visible(results.getByRole('button').filter({ hasText: '서현역.AK플라자' }));
    await submit('판교 가는 광역버스');
    await visible(results.getByText(/판교.*광역 노선/));
    await visible(results.getByText('1500-2번 노선', { exact: true }));
    assert.doesNotMatch(await results.innerText(), /시내버스|마을버스/);
  });
  const panel = user.locator('section[aria-labelledby=station-arrival-heading]');
  await t.test('정류장 검색·도착·지도 방면과 미정차 뒤 시점 시간표의 자동 선택·해제 방지', async () => {
    await user.setViewportSize({ width: 1024, height: 768 });
    await user.getByRole('tab', { name: '통합', exact: true }).click();
    await submit('분당시험역');
    await results.getByRole('button').filter({ hasText: /분당시험역.*종점 방면/ }).click();
    await visible(panel.getByText('다음 정류장: 서현시험교차로'));
    await visible(user.locator('.maplibregl-marker').getByText('분당시험역 · 서현시험교차로 방면'));
    await visible(panel.getByText('시점', { exact: true }));
    const timetable = panel.getByRole('checkbox', { name: '시간표 ON' });
    assert.ok(await timetable.isChecked());
    await timetable.click();
    await visible(panel.getByText(/시점 정류장은 시간표 기준만/));
    assert.ok(await timetable.isChecked());
  });
  await t.test('교차로 신호 중심은 줌을 바꿔도 도로 좌표의 투영 위치와 일치한다', async () => {
    const zoom = user.locator('.maplibregl-ctrl-zoom-in');
    const marker = user.locator('[data-signal-id="SN-SIG-01"]');
    // Let the selection animation centre the camera on the fixture stop.
    await user.waitForFunction(() => {
      const pin = document.querySelector('.maplibregl-marker[aria-label*="분당시험역"]')?.getBoundingClientRect();
      const map = document.querySelector('.maplibregl-canvas')?.getBoundingClientRect();
      return pin && map && Math.abs(pin.y + pin.height / 2 - map.y - map.height / 2) < 1;
    });
    for (const level of [15.4, 16.4]) {
      await zoom.click();
      await visible(marker);
      // Web Mercator offset, relative to the known map centre (same longitude).
      const mercator = lat => Math.asinh(Math.tan(lat * Math.PI / 180));
      const offset = (mercator(37.3878266) - mercator(37.3871)) * 512 * 2 ** level / (2 * Math.PI);
      await user.waitForFunction(dy => {
        const signal = document.querySelector('[data-signal-id="SN-SIG-01"]')?.getBoundingClientRect();
        const map = document.querySelector('.maplibregl-canvas').getBoundingClientRect();
        return signal && Math.abs(signal.x + signal.width / 2 - map.x - map.width / 2) < 1.5 &&
          Math.abs(signal.y + signal.height / 2 + dy - map.y - map.height / 2) < 1.5;
      }, offset);
      assert.match(await marker.getAttribute('title'), /서현로·황새울로.*주기 추정/);
    }
  });
  await t.test('390·820·1024·1180·1366px에서 도착 카드, 지도 분할, 터치 크기와 하단 여백', async () => {
    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1180, 820], [1366, 850]]) {
      await user.setViewportSize({ width, height });
      await fits(user);
      await visible(panel);
      const frame = await user.locator('.bus-map-frame').boundingBox();
      const card = await panel.boundingBox();
      if (width >= 1024) {
        assert.ok(frame.x + frame.width <= card.x + 1 && card.width >= 420);
        assert.ok(frame.width / card.width >= 1 && frame.width / card.width <= 1.5);
      } else assert.ok(frame.y + frame.height <= card.y + 1);
      if (width >= 768 && width <= 1280) {
        const button = await user.locator('.maplibregl-ctrl-zoom-in').boundingBox();
        assert.ok(button.height >= 44 && button.width >= 44);
        assert.ok((await user.locator('.maplibregl-ctrl-zoom-in .maplibregl-ctrl-icon').boundingBox()).height > 0);
        assert.ok((await user.getByLabel('내 위치 복귀').first().boundingBox()).height >= 44);
        assert.ok((await user.locator('nav:visible button').first().boundingBox()).height >= 40);
      }
      await user.evaluate(() => scrollTo(0, document.body.scrollHeight));
      const bottom = await panel.boundingBox();
      const footer = await user.locator('footer').last().boundingBox();
      assert.ok(bottom.y + bottom.height <= footer.y + 1, '푸터 겹침 ' + width);
      assert.ok(bottom.y + bottom.height <= height - 64, '하단 고정 배지 여백 부족 ' + width);
      if (width === 390) assert.ok(bottom.y + bottom.height <= (await user.locator('nav:visible').boundingBox()).y);
    }
    await user.setViewportSize({ width: 390, height: 844 });
  });
  await t.test('Wave 2 경로 찾기·지도 오버레이·택시비 비교·경로 즐겨찾기·4단계 AI 교통 비서 검증', async () => {
    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1366, 850]]) {
      await user.setViewportSize({ width, height });
      await fits(user);
    }
    await user.setViewportSize({ width: 1366, height: 850 });
    await user.getByLabel('경로 찾기 모드 열기').first().click();
    const routeSection = user.getByRole('region', { name: '경로 찾기 및 택시비 비교' });
    await visible(routeSection);

    // 출발지·도착지 설정 (검색 드롭다운 선택)
    const originInput = routeSection.getByLabel('출발지 정류장 또는 장소 검색');
    await originInput.fill('야탑역');
    await routeSection
      .getByRole('region', { name: '출발지 정류장 검색 결과' })
      .getByRole('button')
      .filter({ hasText: '야탑역.종합버스터미널' })
      .first()
      .click();

    const destInput = routeSection.getByLabel('도착지 정류장 또는 장소 검색');
    await destInput.fill('미금역');
    await routeSection
      .getByRole('region', { name: '도착지 정류장 검색 결과' })
      .getByRole('button')
      .filter({ hasText: '미금역.청솔마을' })
      .first()
      .click();

    const candidateList = routeSection.getByRole('list', { name: '추천 경로 목록' });
    await visible(candidateList);
    await visible(candidateList.getByText(/택시 약/));
    await visible(candidateList.getByText(/절약/));

    // 지도 위 경로 오버레이 마커 렌더링 확인
    await visible(user.locator('[data-route-marker="origin"]'));
    await visible(user.locator('[data-route-marker="destination"]'));

    // 정렬 전환 및 출발↔도착 스왑 확인
    await routeSection.getByRole('tab', { name: '최소 환승' }).click();
    await routeSection.getByRole('tab', { name: '최저 요금' }).click();
    await routeSection.getByLabel('출발지와 도착지 바꾸기').click();
    assert.match(await originInput.inputValue(), /미금역/);
    assert.match(await destInput.inputValue(), /야탑역/);
    await visible(candidateList);

    // 경로 즐겨찾기 저장 및 localStorage 영속성 확인
    const saveBtn = routeSection.getByLabel('현재 경로 즐겨찾기');
    await saveBtn.click();
    assert.equal(await saveBtn.getAttribute('aria-pressed'), 'true');
    const savedRaw = await user.evaluate(() => localStorage.getItem('bundang-bus:favorites:route-plans:v1'));
    assert.ok(savedRaw && JSON.parse(savedRaw).length === 1);

    // 경로 찾기 닫기 시 지도 경로 마커 복원 확인
    await routeSection.getByLabel('경로 찾기 닫기').click();
    assert.equal(await user.locator('[data-route-marker]').count(), 0);

    // 새로고침 후 기존 즐겨찾기 패널에서 저장된 경로 원클릭 재탐색 확인
    await user.reload();
    await user.getByRole('button', { name: '즐겨찾기 열기' }).first().click();
    const favRouteBtn = user.getByRole('region', { name: '즐겨찾기' }).getByRole('button').filter({ hasText: /미금역.*야탑역/ }).first();
    await visible(favRouteBtn);
    await favRouteBtn.click();
    await visible(user.getByRole('region', { name: '경로 찾기 및 택시비 비교' }));
    await visible(user.locator('[data-route-marker="origin"]'));
    await user.getByLabel('경로 찾기 닫기').click();

    // 4단계 AI 교통 비서 활성화·스마트 로컬 분석 모드·액션 버튼 동작 확인
    await user.getByRole('button', { name: /AI 교통 비서.*4단계 활성/ }).click();
    const aiPanel = user.locator('section[aria-labelledby="ai-assistant-panel-title"]');
    await visible(aiPanel);
    await visible(aiPanel.getByText('스마트 로컬 분석 모드'));
    await aiPanel.getByLabel('AI 교통 비서 질문 입력').fill('야탑역에서 판교역 제일 빨리 가는 법 알려줘');
    await aiPanel.getByLabel('AI 질문 전송').click();
    const planActionBtn = aiPanel.getByRole('button', { name: /야탑역.*판교역.*경로 찾기/ }).first();
    await visible(planActionBtn);
    await planActionBtn.click();
    await visible(user.getByRole('region', { name: '경로 찾기 및 택시비 비교' }));
    await visible(user.locator('[data-route-marker="origin"]'));

    // 모바일(390px)·태블릿(820px)·다크모드 가독성 및 가로 넘침 0건 확인
    await user.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1366, 850]]) {
      await user.setViewportSize({ width, height });
      await fits(user);
    }
    await user.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await user.getByLabel('경로 찾기 닫기').click();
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
