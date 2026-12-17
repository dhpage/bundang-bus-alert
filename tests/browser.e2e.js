// npm run build && npm run test:e2e. No production API, credentials or browser profile are used.
import test from 'node:test';
import { checkBusProjection50, checkHomeUi50, checkMapUi50 } from './mapUi50.e2e.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { normalizeArrivals, normalizeRouteStations } from '../netlify/functions/_lib/normalizers.js';
import { createMemoryFeedbackStore } from '../netlify/functions/_lib/feedbackStore.js';
import { executeFeedbackRoom } from '../netlify/functions/feedback-room.js';
import { executeFeedbackTyping, executeFeedbackAdmin } from '../netlify/functions/feedback-typing.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';
import { createRouteShapeLookup, executeGbisRouteShape } from '../netlify/functions/gbis-route-shape.js';
import { executeNotices } from '../netlify/functions/notices.js';
import { executeAuth } from '../netlify/functions/auth.js';
import { executeChat } from '../netlify/functions/chat.js';
import { executeChatConfig } from '../netlify/functions/chat-config.js';
import { executeCommunity } from '../netlify/functions/community.js';
import { executeCommunityAdmin } from '../netlify/functions/community-admin.js';
import { createMemoryCommunityStore } from '../netlify/functions/_lib/supabaseMemory.js';

import { gbisFixture, firstStops, lines, originRoutes, yatap, migeum, seohyeon } from './gbis-fixture.js';
import { checkCommunity49 } from './community49.e2e.js';
import { checkLedger49 } from './ledger49.e2e.js';
import { checkChat410, realtimeAnonKey, realtimeUrl } from './chat410.e2e.js';

const WEEKDAY_MORNING = '2026-12-16T10:00:00+09:00';

function browserRouteFixture() {
  const scheduledLines = lines.map(line => ({
    ...line,
    upFirstTime: line.routeName === '704' ? '05:15' : '05:20',
    upLastTime: '22:50', downFirstTime: '05:20', downLastTime: '22:50',
    peekAlloc: 12, nPeekAlloc: 15,
  }));
  const fixture = gbisFixture(scheduledLines);
  return {
    ...fixture,
    now: WEEKDAY_MORNING,
    async fetchImpl(input) {
      const response = await fixture.fetchImpl(input);
      if (!new URL(input).pathname.endsWith('/getBusArrivalListv2')) return response;
      const body = await response.json();
      // 704 runs on a timetable. The other lines have two observed arrivals,
      // so a transfer can still be available after their first bus has passed.
      body.msgBody.busArrivalList = body.msgBody.busArrivalList
        .filter(arrival => arrival.routeName !== '704')
        .map(arrival => ({ ...arrival, predictTime2: 35, locationNo2: 9 }));
      return Response.json(body);
    },
  };
}

const endpoints = {
  'feedback-room': executeFeedbackRoom,
  'feedback-typing': executeFeedbackTyping,
  'feedback-admin': executeFeedbackAdmin,
  auth: executeAuth,
  community: executeCommunity,
  'community-admin': executeCommunityAdmin,
  notices: (event, { directory, adminPassword }) => executeNotices(event, { directory, adminPassword, env: {} }),
  'route-plan': (event) => executeRoutePlan(event, browserRouteFixture()),
  'ai-assistant': (event) => executeAiAssistant(event, browserRouteFixture()),
};

test('두 빌드 진입점은 각자의 버전·매니페스트·아이콘과 정적 리소스를 사용한다', async () => {
  const read = path => readFile('dist/' + path, 'utf8');
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  assert.equal(pkg.version, '5.0.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  for (const [entry, prefix, start] of [['index', '', '/'], ['admin', 'admin-', '/admin']]) {
    const html = await read(entry + '.html');
    const manifestPath = prefix + 'manifest.json';
    const manifest = JSON.parse(await read(manifestPath));
    assert.match(html, /<title>.*v5\.0<\/title>/);
    assert.match(manifest.description, /v5\.0/);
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
      assert.doesNotMatch(content, /VITE_[A-Z_]*(?:KEY|TOKEN|PASSWORD)|ADMIN_PASSWORD|DATA_GO_KR_API_KEY|SEOUL_TDATA_API_KEY|GEMINI_API_KEY|SUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEY)/);
    }
  }
});

function testFunctions(deps) {
  deps.communityStore ??= createMemoryCommunityStore();
  let locationTick = 0;
  let timetableTestMode = 'off';
  return {
    name: 'test-only-functions',
    configurePreviewServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const { pathname, searchParams } = new URL(req.url, 'http://localhost');
        if (!/^\/(?:api|\.netlify\/functions)\//.test(pathname)) return next();
        const endpointName = pathname.split('/').at(-1);
        const execute = deps.endpoints?.[endpointName] || endpoints[endpointName];
        const stationQuery = pathname.endsWith('/gbis-station');
        const keyword = searchParams.get('keyword');
        const sendData = data => res.writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), data }));
        if (pathname.endsWith('/gbis-timetable-test-mode')) {
          timetableTestMode = searchParams.get('mode') || 'off';
          return sendData({ mode: timetableTestMode });
        }
        if (stationQuery && ['야탑역', '미금역'].includes(keyword)) {
          const st = keyword === '야탑역' ? yatap : migeum;
          return sendData({ mode: 'search', stations: [{ ...st, position: { lat: st.y, lng: st.x } }] });
        }
        if (timetableTestMode !== 'off' && pathname.endsWith('/gbis-arrival') && searchParams.get('stationId') === yatap.stationId) {
          const resolved = timetableTestMode === 'resolved';
          const stops = normalizeRouteStations([
            // Keep Yatap between stops so the origin-only timetable lock stays off.
            { ...migeum, stationSeq: 1 },
            { ...yatap, mobileNo: '07155', stationSeq: 3 },
            { ...seohyeon, mobileNo: '07122', stationSeq: 4 },
          ]);
          const normalRoute = {
            routeId: '204000703', routeName: '703', routeType: 'CITY', companyName: '성남시내버스',
            upFirstTime: '05:20', upLastTime: '23:10', peekAlloc: 10, nPeekAlloc: 15, metadataProvider: 'GBIS',
          };
          const delayedRoute = resolved
            ? { routeId: '204000704', routeName: '704', routeType: 'CITY', companyName: '성남시내버스', upFirstTime: '05:40', upLastTime: '22:50', peekAlloc: 12, nPeekAlloc: 18, metadataProvider: 'GBIS_PUBLIC' }
            : { routeId: '204000704', routeName: '704', routeType: 'CITY', companyName: '성남시내버스' };
          const missingRoute = { routeId: '204000705', routeName: '705', routeType: 'CITY', companyName: '성남시내버스' };
          const rows = [
            ...normalizeArrivals([{ routeId: '204000703', routeName: '703', stationId: yatap.stationId, staOrder: 3, predictTime1: 4, locationNo1: 2 }], {
              stationId: yatap.stationId, fetchedAt: '2026-12-16T10:00:00+09:00', routeBundle: { stations: stops, routeInfo: normalRoute },
            }),
            ...normalizeArrivals([{ routeId: '204000704', routeName: '704', stationId: yatap.stationId, staOrder: 3, predictTime1: 7, locationNo1: 3 }], {
              stationId: yatap.stationId, fetchedAt: '2026-12-16T10:00:00+09:00',
              routeBundle: { stations: stops, routeInfo: delayedRoute, metadataIssue: resolved ? null : 'temporary' },
            }),
            ...normalizeArrivals([{ routeId: '204000705', routeName: '705', stationId: yatap.stationId, staOrder: 3 }], {
              stationId: yatap.stationId, fetchedAt: '2026-12-16T10:00:00+09:00', routeBundle: { stations: stops, routeInfo: missingRoute },
            }),
          ];
          return sendData(rows);
        }
        // Use the actual 50/60 stop order at a controlled map centre, close to the test signal.
        if ((stationQuery && keyword === '선경아파트') ||
            (pathname.endsWith('/gbis-arrival') && searchParams.get('stationId') === '206000167')) {
          const stops = normalizeRouteStations(firstStops.map(s => ({
            ...s, regionName: '성남', x: 127.1250474, y: 37.3871 + (s.stationSeq - 2) * .001,
          })));
          if (stationQuery) return sendData({ mode: 'search', stations: [{ ...stops[1], stationSeq: null, isOrigin: false }] });
          return sendData(originRoutes.flatMap(route => normalizeArrivals([
            { ...route, stationId: '206000167', staOrder: 2 },
          ], { stationId: '206000167', routeBundle: { stations: stops, routeInfo: route } })));
        }
        if (pathname.endsWith('/gbis-location') && searchParams.get('routeId') === '241221002') {
          const lat = 37.4058667 + (++locationTick % 2) * 0.0001;
          const data = ['1001', '1002', '1003'].map(vehicleNo => ({
            busId: vehicleNo, vehicleNo: '테스트' + vehicleNo, routeId: '241221002',
            routeName: '8', routeType: 'VILLAGE', position: { lat, lng: 127.1553833 },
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

async function browser49(t, deps) {
  const server = await preview({
    plugins: [testFunctions(deps)],
    preview: { host: '127.0.0.1', port: 0, open: false },
  });
  t.after(() => server.close());

  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());

  const baseURL = 'http://127.0.0.1:' + server.httpServer.address().port;
  const errors = [];
  t.after(() => assert.deepEqual(errors, []));
  return async function createPage() {
    const context = await browser.newContext({
      baseURL, locale: 'ko-KR', viewport: { width: 1366, height: 850 },
      serviceWorkers: 'block',
    });
    context.setDefaultTimeout(10000);
    await context.route(url => url.origin !== baseURL, route => route.fulfill({
      json: { version: 8, sources: {}, layers: [{ id: 'test', type: 'background' }] },
    }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    return page;
  };
}

test('v4.9 커뮤니티 가입, 글·댓글 수정, 신고·차단, 관리자 조치와 회원 탈퇴', { timeout: 110000 }, async t => {
  const deps = {
    store: createMemoryFeedbackStore(),
    communityStore: createMemoryCommunityStore(),
    adminPassword: randomUUID(),
  };
  const createPage = await browser49(t, deps);
  await checkCommunity49({ createPage, adminPassword: deps.adminPassword, visible, hidden, tab, fits });
});

test('v4.9 교통 가계부의 출발지·도착지 노선·정류장과 요금 검증', { timeout: 75000 }, async t => {
  const createPage = await browser49(t, { store: createMemoryFeedbackStore(), adminPassword: randomUUID() });
  const page = await createPage();
  await page.goto('/');
  await checkLedger49(page);
});

test('v5.0 비밀 채팅 실시간 수신·PIN 복구·강퇴·키 교체·차단과 화면 크기별 가로 넘침', { timeout: 110000 }, async t => {
  const createPage = await browser49(t, {
    endpoints: {
      chat: executeChat,
      'chat-config': event => executeChatConfig(event, { env: {
        SUPABASE_URL: realtimeUrl,
        SUPABASE_ANON_KEY: realtimeAnonKey,
      } }),
    },
  });
  await checkChat410({ createPage, visible, hidden, tab, fits });
});

async function openYatapMigeumPlan(page) {
  await page.getByLabel('경로 찾기 모드 열기').click();
  const region = page.getByRole('region', { name: '경로 찾기 및 택시비 비교' });
  for (const [field, text] of [['출발지', '야탑역'], ['도착지', '미금역']]) {
    await region.getByLabel(field + ' 정류장 또는 장소 검색').fill(text);
    await region.getByRole('region', { name: field + ' 정류장 검색 결과' }).getByRole('button').first().click();
  }
  return region;
}

const routeTransfer = region => region.getByRole('list', { name: '추천 경로 목록' })
  .getByRole('listitem').filter({ hasText: /703.*704/ });

const routePlanResponse = response => response.url().endsWith('/route-plan') && response.request().method() === 'POST';

function navigationEndpoints() {
  // The route-shape endpoint authorizes official IDs, independent of fixture display numbers.
  const firstLines = lines.filter(line => ['703', '704'].includes(line.routeName))
    .map((line, index) => ({ ...line, routeId: ['204000012', '204000013'][index] }));
  const newLines = firstLines.map((line, index) => ({
    ...line,
    routeName: String(Number(line.routeName) + 10),
    routeId: ['204000018', '204000022'][index],
  }));
  const roads = new Map([...firstLines, ...newLines, lines.find(line => line.routeName === '701')]
    .map(({ routeId, stops }, roadIndex) => {
      const first = stops[0];
      const last = stops.at(-1);
      const points = Array.from({ length: 9 }, (_, index) => {
        const fraction = index / 8;
        return {
          x: first.x + (last.x - first.x) * fraction + Math.sin(Math.PI * fraction) * .003 * (roadIndex % 2 ? 1 : -1),
          y: first.y + (last.y - first.y) * fraction,
          lineSeq: index + 1,
        };
      });
      return [routeId, points];
    }));
  const shapes = new Map();
  const lookup = createRouteShapeLookup();
  return {
    async 'route-plan'(event) {
      const { origin, destination } = JSON.parse(event.body);
      const isReroute = !origin.stationId && Boolean(origin.position);
      const response = await executeRoutePlan({
        ...event,
        body: JSON.stringify({
          origin: { stationId: yatap.stationId },
          destination,
          departAt: WEEKDAY_MORNING,
        }),
      }, browserRouteFixture());
      const body = JSON.parse(response.body);
      if (!body.ok) return response;
      const candidate = body.data.candidates.find(row => row.type === 'TRANSFER');
      assert.ok(candidate, '테스트에 필요한 환승 경로가 없습니다.');
      const busLegs = candidate.legs.filter(leg => leg.mode === 'BUS');
      busLegs.forEach((leg, index) => { leg.routeId = firstLines[index].routeId; });
      if (isReroute) {
        candidate.id = 'E2E-replacement-transfer';
        busLegs.forEach((leg, index) => {
          leg.routeName = newLines[index].routeName;
          leg.routeId = newLines[index].routeId;
        });
      }
      const firstBus = busLegs[0];
      const board = firstBus.boardStation;
      const midpoint = roads.get(firstBus.routeId)[4];
      firstBus.passStations = [{
        stationId: '206000990',
        stationName: '검증용 중간 정류장',
        stationSeq: board.stationSeq + 1,
        position: { lng: midpoint.x, lat: midpoint.y },
      }];
      firstBus.alightStation.stationSeq += 1;
      firstBus.stopCount += 1;
      candidate.totalStops += 1;
      const from = {
        name: '도보 출발 지점',
        stationName: '도보 출발 지점',
        position: isReroute ? origin.position : { lat: yatap.y + .001, lng: yatap.x },
      };
      candidate.legs.unshift({
        mode: 'WALK', from, to: board, durationSec: 90, distanceMeters: 111,
        coordinates: [[from.position.lng, from.position.lat], [board.position.lng, board.position.lat]],
      });
      candidate.origin = body.data.origin = from;
      candidate.totalWalkSec += 90;
      candidate.totalDurationSec += 90;
      body.data.candidates = [candidate];
      return { ...response, body: JSON.stringify(body) };
    },
    'gbis-route-shape': event => executeGbisRouteShape(event, {
      apiKey: 'test',
      lookup,
      store: {
        async get(key) { return shapes.get(key) ?? null; },
        async setJSON(key, value) { shapes.set(key, value); },
      },
      async fetchImpl(input) {
        const url = new URL(input);
        assert.equal(url.pathname.split('/').at(-1), 'getBusRouteLineListv2');
        const busRouteLineList = roads.get(url.searchParams.get('routeId'));
        assert.ok(busRouteLineList, '테스트에 필요한 GBIS 도로선이 없습니다.');
        return Response.json({ msgHeader: { resultCode: 0 }, msgBody: { busRouteLineList } });
      },
    }),
  };
}

test('주간 2구간 운행과 실시간·시간표 대기, 심야 마지막 운행 이후 첫차와 택시비', { timeout: 65000 }, async t => {
  const server = await preview({
    plugins: [testFunctions({ store: createMemoryFeedbackStore(), adminPassword: randomUUID() })],
    preview: { host: '127.0.0.1', port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1024, height: 768 } });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date(WEEKDAY_MORNING));
  await page.route('https://**/*', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'test', type: 'background' }] },
  }));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  const weekday = page.waitForResponse(routePlanResponse);
  const region = await openYatapMigeumPlan(page);
  const { data: day } = await (await weekday).json();
  assert.equal(day.serviceStatus, 'AVAILABLE');
  const transfer = day.candidates.find(candidate => candidate.legs.filter(leg => leg.mode === 'BUS')
    .map(leg => leg.routeName).join(',') === '703,704');
  assert.ok(transfer, JSON.stringify(day.candidates));
  const legs = transfer.legs.filter(leg => leg.mode === 'BUS');
  assert.deepEqual(legs.map(leg => leg.waitSource), ['REALTIME', 'TIMETABLE']);
  assert.equal(legs[0].waitSec, 240);
  assert.ok(legs[1].waitSec >= 0);
  for (const value of [day.departAt, legs[0].boardingAt, legs[1].boardingAt, transfer.estimatedArrivalAt]) {
    assert.match(value, /\+09:00$/);
  }
  assert.ok(Date.parse(day.departAt) < Date.parse(legs[0].boardingAt));
  assert.ok(Date.parse(legs[0].boardingAt) < Date.parse(legs[1].boardingAt));
  assert.ok(Date.parse(legs[1].boardingAt) < Date.parse(transfer.estimatedArrivalAt));
  const card = routeTransfer(region);
  await card.click();
  await visible(card.getByText(/실시간 대기 약 4분/));
  await visible(card.getByText(/시간표 기준 대기 약 \d+분/));

  await region.getByRole('button', { name: '시간 지정', exact: true }).click();
  const nightTime = '2026-12-16T02:00';
  const late = page.waitForResponse(response => routePlanResponse(response) &&
    response.request().postDataJSON()?.departAt?.startsWith(nightTime));
  await region.getByLabel('출발 시각 (한국 시간)').fill(nightTime);
  const { data: night } = await (await late).json();
  assert.equal(night.serviceStatus, 'OUT_OF_SERVICE');
  assert.deepEqual(night.candidates, []);
  assert.ok(Date.parse(night.firstDeparture.boardingAt) > Date.parse(night.departAt));
  assert.ok(night.taxiAlternative.estimatedTaxiFareKrw > 4800);
  assert.equal(night.taxiAlternative.isLateNight, true);
  const status = region.locator('[data-service-status=OUT_OF_SERVICE]');
  await visible(status.getByText('현재 시각 기준 운행 중인 버스가 없습니다', { exact: true }));
  await visible(region.getByLabel('가장 빠른 첫차').filter({ hasText: night.firstDeparture.boardingAt.slice(11, 16) }));
  await visible(region.getByLabel('택시 대안').getByText(new RegExp(night.taxiAlternative.estimatedTaxiFareKrw.toLocaleString('ko-KR') + '원')));
  await hidden(region.getByRole('list', { name: '추천 경로 목록' }));
  await fits(page);
});

test('PC·태블릿·모바일 화면, 정류장, 양방향 대화와 두 PWA를 독립 브라우저 환경에서 확인한다', { timeout: 240000 }, async t => {
  // Leading and trailing spaces are part of the configured password.
  const directory = await mkdtemp(join(tmpdir(), 'bundang-e2e-notices-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const feedbackStore = createMemoryFeedbackStore();
  const deps = { store: feedbackStore, adminPassword: ' ' + randomUUID() + ' ', directory };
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
  await user.clock.install({ time: new Date(WEEKDAY_MORNING) });
  admin.on('dialog', dialog => dialog.accept());
  await user.goto('/');
  await admin.goto('/admin?from=test');
  await visible(admin.locator('input[type=password]'));
  await visible(user.getByLabel('내 위치 복귀'));
  await t.test('첫 화면의 경로 찾기 진입점은 한 개이고 설정을 열고 닫아도 카드 폭이 같다', async () => {
    assert.equal(await user.getByLabel('경로 찾기 모드 열기').count(), 1);
    assert.equal(await user.getByRole('button', { name: /경로 (찾기|안내)/ }).count(), 1);
    await tab(user, '설정');
    const toggles = user.getByRole('region', { name: '선택된 메뉴 화면' }).locator('button[aria-expanded]');
    await visible(toggles);
    assert.equal(await toggles.count(), 2);
    const widths = () => toggles.evaluateAll(buttons => buttons.flatMap(button => {
      const card = button.closest('section');
      return [card, card.parentElement, document.documentElement].map(el => el.getBoundingClientRect().width);
    }));
    for (const width of [360, 820, 1366]) {
      await user.setViewportSize({ width, height: 540 });
      const before = await widths();
      for (const i of [0, 1, 0, 1]) {
        await toggles.nth(i).click();
        assert.deepEqual(await widths(), before);
        await fits(user);
      }
    }
    await tab(user, '홈');
  });
  await t.test('320·390·768·1366px 메뉴 6개와 홈 복귀', async () => {
    for (const width of [320, 390, 768, 1366]) {
      await user.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      assert.equal(await user.locator('nav:visible button').count(), 6);
      for (const name of ['공지사항', '커뮤니티', '교통 가계부', '설정', '피드백', '홈']) {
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
    const linked = user.locator('article.arrival-card').filter({ has: user.locator('[aria-label^="8번 상세"]') });
    await linked.getByLabel('8번 상세 펼치기').click();
    await linked.getByTitle('8번 노선 전체 경로·버스 보기').click();
    await visible(user.locator('#station-arrival-heading').filter({ hasText: '목련마을SK' }));
    await fits(user);
    await user.setViewportSize({ width: 1366, height: 900 });
    await tab(user, '설정');
    await tab(user, '홈');
    const dispersed = user.locator('[data-bus-marker][data-offset=true]');
    async function checkConnector(expectedPosition) {
      await visible(user.locator('[data-bus-badge]').first());
      await user.waitForFunction(() => document.querySelectorAll('[data-bus-connector]').length >= 2);
      if (expectedPosition) {
        await user.waitForFunction(position => Array.from(document.querySelectorAll('[data-bus-marker]'))
          .every(root => root.dataset.realCoord && JSON.parse(root.dataset.realCoord)[1] === position.lat), expectedPosition);
      }
      assert.equal(await user.locator('[data-bus-marker]').count(), 3);
      assert.equal(await user.locator('[data-bus-connector]').count(), await dispersed.count());
      const anchored = await user.locator('[data-bus-marker][data-offset=false]').evaluateAll(roots => roots.map(root => {
        const anchor = root.getBoundingClientRect();
        const badge = root.querySelector('[data-bus-badge]').getBoundingClientRect();
        return {
          connectors: root.querySelectorAll('[data-bus-connector]').length,
          pixelError: Math.hypot(anchor.x - badge.x - badge.width / 2, anchor.y - badge.y - badge.height / 2),
        };
      }));
      assert.equal(anchored.length, 1);
      assert.ok(anchored.every(marker => marker.connectors === 0 && marker.pixelError < 1));
      const markers = await dispersed.evaluateAll(roots => roots.map(root => {
        const lines = root.querySelectorAll('[data-bus-connector]');
        const line = lines[0];
        const matrix = line.getScreenCTM();
        const start = new DOMPoint(line.x1.baseVal.value, line.y1.baseVal.value).matrixTransform(matrix);
        const end = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value).matrixTransform(matrix);
        const anchor = root.getBoundingClientRect();
        const badge = root.querySelector('[data-bus-badge]').getBoundingClientRect();
        return {
          count: lines.length,
          dash: line.getAttribute('stroke-dasharray'),
          feature: JSON.parse(line.dataset.busConnector),
          real: JSON.parse(root.dataset.realCoord),
          display: JSON.parse(root.dataset.displayCoord),
          startError: Math.hypot(anchor.x - start.x, anchor.y - start.y),
          endError: Math.hypot(badge.x + badge.width / 2 - end.x, badge.y + badge.height / 2 - end.y),
        };
      }));
      assert.ok(markers.length >= 2);
      for (const marker of markers) {
        assert.equal(marker.count, 1);
        assert.match(marker.dash, /\d+[, ]\d+/);
        assert.equal(marker.feature.type, 'Feature');
        assert.equal(marker.feature.geometry.type, 'LineString');
        assert.deepEqual(marker.feature.geometry.coordinates, [marker.real, marker.display]);
        assert.notDeepEqual(marker.real, marker.display);
        assert.equal(marker.real[0], 127.1553833);
        assert.ok(Math.abs(marker.real[1] - 37.4058667) < .00011);
        if (expectedPosition) assert.deepEqual(marker.real, [expectedPosition.lng, expectedPosition.lat]);
        assert.ok(marker.startError < 1 && marker.endError < 1, JSON.stringify(marker));
      }
    }
    await checkConnector();
    await checkBusProjection50(user);
    for (const zoom of ['in', 'out']) {
      const before = await dispersed.first().getAttribute('data-display-coord');
      await user.locator('.maplibregl-ctrl-zoom-' + zoom).click();
      await user.waitForFunction(coord => {
        const marker = document.querySelector('[data-bus-marker][data-offset=true]');
        return marker?.dataset.displayCoord && marker.dataset.displayCoord !== coord;
      }, before);
      await checkConnector();
      const update = user.waitForResponse(response => response.url().includes('/gbis-location?'));
      await user.getByLabel('실시간 위치 및 도착 정보 새로고침').click();
      const { data } = await (await update).json();
      await user.waitForFunction(() => !document.querySelector('[aria-label="실시간 위치 및 도착 정보 새로고침"]:disabled'));
      await checkConnector(data[0].position);
    }
    const poll = user.waitForResponse(response => response.url().includes('/gbis-location?'), { timeout: 30000 });
    await user.clock.runFor(16000);
    const { data } = await (await poll).json();
    await checkConnector(data[0].position);
    for (const colorScheme of ['dark', 'light']) {
      await user.emulateMedia({ colorScheme });
      await visible(user.locator('.bundang-map-root[data-theme=' + colorScheme + '] .maplibregl-canvas'));
      await checkConnector(data[0].position);
    }
    for (const plate of ['1001', '1002', '1003']) {
      const marker = user.locator('button[aria-label*="차량 테스트' + plate + '"]');
      await marker.click();
      await visible(user.getByLabel('테스트' + plate + ' 실시간 상세 정보'));
      await user.getByLabel('버스 상세 정보 닫기').click();
    }
    await user.setViewportSize({ width: 390, height: 844 });
  });
  await t.test('정식 공지, 테마 저장·새로고침, 시스템 색상 변경과 관리자·지도 동기화', async () => {
    const other = await userContext.newPage();
    await other.goto('/admin');
    await visible(other.locator('input[type=password]'));
    await user.emulateMedia({ colorScheme: 'light' });
    await tab(user, '공지사항');
    await visible(user.getByRole('heading', { name: /v5\.0 정식 출시 및 갤럭시 스토어/ }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.10', { exact: true }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.8', { exact: true }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.7', { exact: true }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.6', { exact: true }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.4', { exact: true }));
    await visible(user.getByRole('region', { name: '선택된 메뉴 화면' }).getByText('v4.3', { exact: true }));
    await visible(user.getByText('v4.1 (테마와 검색 개선)'));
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
    const readChipVisual = locator => locator.evaluate(el => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const parseRgb = value => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
      };
      const lin = v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const style = getComputedStyle(el);
      const textRgb = parseRgb(style.color);
      const bgRgb = parseRgb(style.backgroundColor);
      const l1 = lum(textRgb);
      const l2 = lum(bgRgb);
      return {
        text: el.textContent.trim(),
        tone: el.getAttribute('data-suggestion-tone'),
        textRgb,
        bgRgb,
        contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      };
    });

    await input.fill('야탑여');
    const correctionChip = user.locator('[aria-label="검색어 추천"] [data-suggestion-tone="correction"]').filter({ hasText: '야탑역' }).first();
    await visible(correctionChip);
    const greenChip = await readChipVisual(correctionChip);
    assert.equal(greenChip.text, '야탑역');
    assert.equal(greenChip.tone, 'correction');
    assert.ok(greenChip.textRgb[1] > greenChip.textRgb[0] && greenChip.textRgb[1] > greenChip.textRgb[2], JSON.stringify(greenChip));
    assert.ok(greenChip.contrast >= 4.5, JSON.stringify(greenChip));

    await input.fill('야탑역');
    const exactChip = user.locator('[aria-label="검색어 추천"] [data-suggestion-tone="exact"]').first();
    await visible(exactChip);
    for (const themeName of ['light', 'dark']) {
      await user.evaluate(tName => {
        document.documentElement.dataset.theme = tName;
        void getComputedStyle(document.documentElement).color;
        document.getAnimations().forEach(a => a.finish());
      }, themeName);
      const grayChip = await readChipVisual(exactChip);
      assert.equal(grayChip.text, '야탑역');
      assert.equal(grayChip.tone, 'exact');
      assert.ok(grayChip.textRgb[1] <= grayChip.textRgb[2] && grayChip.bgRgb[1] <= grayChip.bgRgb[2], JSON.stringify({ themeName, grayChip }));
      assert.ok(grayChip.contrast >= 4.5, JSON.stringify({ themeName, grayChip }));
    }
    await user.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
      void getComputedStyle(document.documentElement).color;
      document.getAnimations().forEach(a => a.finish());
    });

    for (const name of ['야탑', '미금']) {
      await input.fill(name + '여');
      await user.locator('[aria-label="검색어 추천"]').getByText(name + '역', { exact: true }).first().click();
      assert.equal(await input.inputValue(), name + '역');
      await visible(results.getByRole('button').filter({ hasText: name + '역.' }));
    }
    await submit('야탑역 가는 버스');
    const sentenceExactChip = results.locator('[aria-label="검색어 추천"] [data-suggestion-tone="exact"]').first();
    await visible(sentenceExactChip);
    assert.equal((await sentenceExactChip.innerText()).trim(), '야탑역');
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
    await visible(results.getByText('9003번 노선', { exact: true }));
    assert.doesNotMatch(await results.innerText(), /시내버스|마을버스/);
  });
  const panel = user.locator('section[aria-labelledby=station-arrival-heading]');
  await t.test('정류장 Enter 결과는 통합·정류장 이름 탭에서 방향을 한 줄로 제공한다', async () => {
    for (const mode of ['통합', '정류장 이름']) {
      await user.getByRole('tab', { name: mode, exact: true }).click();
      await input.fill('선경아파트');
      await input.press('Enter');
      const result = results.getByRole('button').filter({ hasText: '선경아파트' }).first();
      const direction = result.locator('[data-station-direction]');
      await visible(direction);
      assert.equal(await direction.count(), 1);
      assert.match((await direction.innerText()).trim(), /^(?:[^\n]+) 방향$/);
      assert.equal(((await result.innerText()).match(/방향/g) || []).length, 1);
    }
  });
  await t.test('50·60번 선경아파트 시점 잠금, 독립 카드 펼침과 지도 이름 전용 표시', async () => {
    await user.setViewportSize({ width: 1024, height: 768 });
    await user.getByRole('tab', { name: '통합', exact: true }).click();
    await submit('선경아파트');
    await results.getByRole('button').filter({ hasText: /선경아파트.*테크노파크/ }).first().click();
    await visible(panel.getByText(/테크노파크.아파트동 방향/));
    assert.doesNotMatch(await panel.innerText(), /다음\s?정류장\s?:|방향\s*방향/);
    const pin = user.locator('.maplibregl-marker[aria-label*="선경아파트"]');
    await visible(pin.getByText('선경아파트', { exact: true }));
    assert.doesNotMatch(await pin.innerText(), /방향|다음|테크노파크/);
    await visible(panel.getByText('시점', { exact: true }));
    assert.equal(await panel.getByText('시점', { exact: true }).count(), 2);
    assert.equal(await panel.locator('article.arrival-card input[type=checkbox]:visible').count(), 0);
    for (const [n, last, alloc] of [[50, '22:30', '7~17분'], [60, '22:00', '15~25분']]) {
      const card = panel.locator('article.arrival-card').filter({ has: user.locator('[aria-label^="' + n + '번 상세"]') });
      const details = card.getByTestId('timetable-details');
      await visible(details);
      await visible(details.getByText('GBIS 공식 보완', { exact: true }));
      await visible(details.getByText('첫차 05:00', { exact: true }));
      await visible(details.getByText('막차 ' + last, { exact: true }));
      await visible(details.getByText('평일 배차 ' + alloc, { exact: true }));
      const toggle = card.locator('button[aria-expanded]').first();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await panel.locator('article.arrival-card button[aria-expanded=true]').count(), 1);
      const timetable = card.getByRole('checkbox', { name: '시간표 ON' });
      assert.ok(await timetable.isChecked());
      await timetable.click();
      await visible(card.getByText(/시점 정류장은 시간표 기준만/));
      assert.ok(await timetable.isChecked());
      await toggle.click();
      await hidden(timetable);
    }
  });
  await t.test('교차로 신호 중심은 줌을 바꿔도 도로 좌표의 투영 위치와 일치한다', async () => {
    const zoom = user.locator('.maplibregl-ctrl-zoom-in');
    const marker = user.locator('[data-signal-id="SN-SIG-01"]');
    // Let the selection animation centre the camera on the fixture stop.
    await user.waitForFunction(() => {
      const pin = document.querySelector('.maplibregl-marker[aria-label*="선경아파트"]')?.getBoundingClientRect();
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
      assert.match(await marker.getAttribute('aria-label'), /서현로·황새울로.*주기 추정/);
    }
  });
  await t.test('390·820·1024·1180·1366px에서 도착 카드, 지도 분할, 터치 크기와 하단 여백', async () => {
    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1180, 820], [1280, 800], [1366, 850], [1920, 1080]]) {
      await user.setViewportSize({ width, height });
      await fits(user);
      await visible(panel);
      const frame = await user.locator('.bus-map-frame').boundingBox();
      const card = await panel.boundingBox();
      if (width >= 768) {
        // 좌우 거대 여백 금지: 지도+카드 묶음이 화면 폭의 90% 이상을 사용
        const used = Math.max(frame.x + frame.width, card.x + card.width) - Math.min(frame.x, card.x);
        assert.ok(used / width >= 0.9, '좌우 여백 과다 ' + JSON.stringify({ width, used }));
      }
      if (width >= 768) {
        assert.ok(frame.x + frame.width <= card.x + 1 && card.width >= 280, JSON.stringify({ width, frame, card }));
        assert.ok(frame.width / card.width >= 1 && frame.width / card.width <= 1.5);
      } else assert.ok(frame.y + frame.height <= card.y + 1);
      if (width >= 768 && width <= 1280) {
        const button = await user.locator('.maplibregl-ctrl-zoom-in').boundingBox();
        assert.ok(button.height >= 44 && button.width >= 44);
        assert.ok((await user.locator('.maplibregl-ctrl-zoom-in .maplibregl-ctrl-icon').boundingBox()).height > 0);
        assert.ok((await user.getByLabel('내 위치 복귀').first().boundingBox()).height >= 44);
        assert.ok((await user.locator('nav:visible button').first().boundingBox()).height >= 40);
      }
      await user.locator('.bus-info').evaluate(el => { el.scrollTop = el.scrollHeight; });
      await user.evaluate(() => scrollTo(0, document.body.scrollHeight));
      const bottom = await panel.boundingBox();
      const footer = await user.locator('footer').last().boundingBox();
      assert.ok(bottom.y + bottom.height <= footer.y + 1, '푸터 겹침 ' + width);
      assert.ok(bottom.y + bottom.height <= height - 64, '하단 고정 배지 여백 부족 ' + width);
      if (width === 390) assert.ok(bottom.y + bottom.height <= (await user.locator('nav:visible').boundingBox()).y);
    }
    await user.setViewportSize({ width: 390, height: 844 });
  });
  await t.test('v4.6 일반 정류장 시간표 ON·조회 지연 재시도·원본 미제공 구분과 3개 화면·테마 가독성 확인', async () => {
    try {
      await user.evaluate(() => fetch('/api/gbis-timetable-test-mode?mode=delayed'));
      await user.setViewportSize({ width: 1366, height: 850 });
      await user.getByRole('tab', { name: '정류장 이름', exact: true }).click();
      await submit('야탑역');
      await results.getByRole('button').filter({ hasText: '야탑역.종합버스터미널' }).first().click();
      await visible(panel.locator('#station-arrival-heading').filter({ hasText: '야탑역.종합버스터미널' }));

      const card703 = panel.locator('article.arrival-card').filter({ has: user.locator('[aria-label^="703번 상세"]') });
      await card703.getByLabel('703번 상세 펼치기').click();
      await card703.getByRole('checkbox', { name: /시간표 OFF/ }).check();
      const details703 = card703.getByTestId('timetable-details');
      await visible(details703.getByText('GBIS 배차 기반 예상', { exact: true }));
      await visible(details703.getByText('첫차 05:20', { exact: true }));
      await visible(details703.getByText('막차 23:10', { exact: true }));
      await visible(details703.getByText('평일 배차 10~15분', { exact: true }));

      const card704 = panel.locator('article.arrival-card').filter({ has: user.locator('[aria-label^="704번 상세"]') });
      await card704.getByRole('checkbox', { name: /시간표 OFF/ }).check();
      const details704 = card704.getByTestId('timetable-details');
      await visible(details704.getByText('시간표 조회가 일시 지연되었어요', { exact: true }));
      assert.equal(await details704.getByText('원본 시간표 미제공').count(), 0);

      const card705 = panel.locator('article.arrival-card').filter({ has: user.locator('[aria-label^="705번 상세"]') });
      await card705.getByRole('checkbox', { name: /시간표 OFF/ }).check();
      const details705 = card705.getByTestId('timetable-details');
      await visible(details705.getByText('원본 시간표 미제공', { exact: true }));

      for (const [width, height] of [[390, 844], [820, 1180], [1366, 850]]) {
        await user.setViewportSize({ width, height });
        for (const themeName of ['dark', 'light']) {
          await user.evaluate(tName => { document.documentElement.dataset.theme = tName; }, themeName);
          await fits(user);
        }
      }

      await user.evaluate(() => fetch('/api/gbis-timetable-test-mode?mode=resolved'));
      const refreshWait = user.waitForResponse(r => r.url().includes('/gbis-arrival') && r.url().includes(yatap.stationId));
      await details704.getByRole('button', { name: '다시 시도', exact: true }).click();
      await refreshWait;
      await visible(details704.getByText('GBIS 공식 보완', { exact: true }));
      await visible(details704.getByText('첫차 05:40', { exact: true }));
    } finally {
      try {
        await user.getByRole('tab', { name: '통합', exact: true }).click();
      } finally {
        await user.evaluate(() => fetch('/api/gbis-timetable-test-mode?mode=off'));
        await user.setViewportSize({ width: 390, height: 844 });
      }
    }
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
    const comparison = routeSection.locator('[aria-label="택시와 버스 요금 비교"]');
    await visible(comparison.getByText(/절약/));
    assert.equal(await comparison.count(), 1);
    assert.equal(await routeSection.getByText(/택시 약/).count(), 1);
    assert.equal(await candidateList.getByText(/택시/).count(), 0);
    assert.ok(await candidateList.locator(':scope > *').count() >= 2);
    assert.ok((await comparison.boundingBox()).y < (await candidateList.boundingBox()).y);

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

    await visible(user.getByRole('region', { name: '원터치 루틴' }).getByRole('button', { name: /바로 안내/ }));
    // 새로고침 후 기존 즐겨찾기 패널에서 저장된 경로 원클릭 재탐색 확인
    await user.reload();
    await user.getByRole('button', { name: '즐겨찾기 열기' }).first().click();
    const favRouteBtn = user.getByRole('region', { name: '즐겨찾기' }).getByRole('button').filter({ hasText: /미금역.*야탑역/ }).first();
    await visible(favRouteBtn);
    await favRouteBtn.click();
    await visible(user.getByRole('region', { name: '경로 찾기 및 택시비 비교' }));
    await visible(user.locator('[data-route-marker="origin"]'));
    await user.getByLabel('경로 찾기 닫기').click();

    // 4단계 AI 교통 비서 활성화·원클릭 빠른 추천 질문·서버 검증 경로 분석·액션 버튼 동작 확인
    await user.getByRole('button', { name: /AI 교통 비서.*4단계 활성/ }).click();
    const aiPanel = user.locator('section[aria-labelledby="ai-assistant-panel-title"]');
    await visible(aiPanel);
    await visible(aiPanel.getByText('질문 대기', { exact: true }));

    // 빠른 추천 질문 원클릭 예시 칩("지금 택시 vs 버스 비교해 줘") 동작 검증
    await aiPanel.getByRole('button', { name: '지금 택시 vs 버스 비교해 줘', exact: true }).click();
    await visible(aiPanel.getByText('서비스 분석', { exact: true }));
    await visible(aiPanel.getByText(/질문:.*지금 택시 vs 버스 비교해 줘/));
    await fits(user);

    // 직통 버스 질문("야탑역에서 서현역 직통 버스 알려줘") -> gbisFixture 기준 703번 확인
    await aiPanel.getByLabel('AI 교통 비서 질문 입력').fill('야탑역에서 서현역 직통 버스 알려줘');
    await aiPanel.getByLabel('AI 질문 전송').click();
    await visible(aiPanel.getByText('실제 버스 경로 확인 결과'));
    await visible(aiPanel.getByText(/703번/).first());

    // 경로 질문("야탑역에서 판교역 제일 빨리 가는 법 알려줘") -> 705번 및 경로 찾기 액션 확인
    await aiPanel.getByLabel('AI 교통 비서 질문 입력').fill('야탑역에서 판교역 제일 빨리 가는 법 알려줘');
    await aiPanel.getByLabel('AI 질문 전송').click();
    await visible(aiPanel.getByText('서비스 분석', { exact: true }));
    await visible(aiPanel.getByText('실제 버스 경로 확인 결과'));
    await visible(aiPanel.getByText(/705번/).first());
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
  await t.test('실시간 탑승 설정과 마이크 해제, 주행 도구 제거를 3개 화면 크기와 두 테마에서 확인한다', async () => {
    const menu = user.getByRole('region', { name: '선택된 메뉴 화면' });
    const toggle = menu.getByLabel('버스 탑승 감지 및 속도계 팝업', { exact: true });
    const mic = menu.getByLabel('교통카드 소리 감지 (실험실)', { exact: true });
    for (const [width, height] of [[390, 844], [820, 1180], [1366, 850]]) {
      await user.setViewportSize({ width, height });
      for (const mode of ['light', 'dark']) {
        await tab(user, '설정');
        await menu.locator('input[name=theme-mode][value=' + mode + ']').check();
        await visible(user.locator('html[data-theme="' + mode + '"]'));
        const expand = menu.getByRole('button', { name: /실시간 탑승 · 속도계 설정/ });
        const widths = () => menu.locator('section').evaluateAll(els => els.map(el => el.offsetWidth));
        const before = await widths();
        if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
        await visible(mic);
        if (before.length) assert.deepEqual((await widths()).slice(0, before.length), before);
        assert.equal(await mic.isChecked(), false);
        assert.equal(await toggle.isChecked(), true);
        if (width === 390 && mode === 'light') {
          // Exercise real AnalyserNode cleanup with a silent, synthetic stream.
          await user.evaluate(() => {
            window.testAudio = new AudioContext();
            navigator.mediaDevices.getUserMedia = async () => {
              const stream = window.testAudio.createMediaStreamDestination().stream;
              window.testTrack = stream.getAudioTracks()[0];
              return stream;
            };
          });
          for (const end of ['off', 'pagehide']) {
            await mic.check();
            await user.waitForFunction(() => window.testTrack?.readyState === 'live');
            if (end === 'off') await mic.uncheck();
            else await user.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
            await user.waitForFunction(() => window.testTrack.readyState === 'ended');
            assert.equal(await mic.isChecked(), false);
          }
          await user.evaluate(async () => {
            delete navigator.mediaDevices.getUserMedia;
            await window.testAudio.close();
          });
        }
        await toggle.uncheck();
        assert.equal(await user.evaluate(() => localStorage.getItem('bundang-mobility-enabled')), 'false');
        await toggle.check();
        assert.equal(await user.evaluate(() => localStorage.getItem('bundang-mobility-enabled')), 'true');
        assert.doesNotMatch(await menu.innerText(), /시뮬레이션|모의 주행|가상 주행|\bBeta\b|\bDev\b/);
        await fits(user);
      }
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
  await t.test('/admin 로그인부터 공지 추가·수정·삭제가 열린 메인 공지에 반영된다', async () => {
    const noticeAdmin = await userContext.newPage();
    try {
      const noticesApi = '/.netlify/functions/notices';
      const preflight = (origin) => noticeAdmin.request.fetch(noticesApi, {
        method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'PATCH' },
      });
      const allowed = await preflight('https://localhost');
      assert.equal(allowed.status(), 204);
      assert.equal(allowed.headers()['access-control-allow-origin'], 'https://localhost');
      assert.match(allowed.headers()['access-control-allow-methods'], /PATCH/);
      const disallowed = await preflight('https://example.invalid');
      assert.equal(disallowed.headers()['access-control-allow-origin'], undefined);
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const denied = await noticeAdmin.request.fetch(noticesApi, { method, data: {} });
        assert.equal(denied.status(), 401);
      }
      await noticeAdmin.setViewportSize({ width: 1366, height: 850 });
      await noticeAdmin.goto('/admin');
      const password = noticeAdmin.locator('input[type=password]');
      await password.fill(deps.adminPassword);
      await password.press('Enter');
      await noticeAdmin.getByRole('button', { name: '공지사항 관리', exact: true }).click();
      await tab(user, '공지사항');
      const publicNotices = user.getByRole('region', { name: '선택된 메뉴 화면' });
      const title = '검증용 공지 ' + randomUUID();
      const revised = title + ' 수정';
      const publicTitle = text => publicNotices.getByText(text, { exact: true });
      const adminNotice = text => noticeAdmin.locator('article').filter({ has: noticeAdmin.getByText(text, { exact: true }) });
      const formField = name => noticeAdmin.getByLabel(name, { exact: true });
      const button = name => noticeAdmin.getByRole('button', { name, exact: true });

      await button('공지 추가').click();
      await formField('버전/태그').fill('E2E');
      await formField('제목').fill(title);
      await formField('내용').fill('메인에서 확인할 검증 공지입니다.');
      await formField('상단 고정').check();
      await button('저장').click();
      await visible(adminNotice(title));
      await visible(publicTitle(title));
      await visible(publicNotices.getByText('메인에서 확인할 검증 공지입니다.', { exact: true }));

      await adminNotice(title).getByRole('button', { name: '수정', exact: true }).click();
      await formField('제목').fill(revised);
      await formField('내용').fill('수정한 본문입니다.');
      await formField('상단 고정').uncheck();
      await button('저장').click();
      await visible(adminNotice(revised));
      await visible(publicTitle(revised));
      await visible(publicNotices.getByText('수정한 본문입니다.', { exact: true }));
      await hidden(publicTitle(title));

      noticeAdmin.once('dialog', async dialog => {
        assert.equal(dialog.type(), 'confirm');
        await dialog.dismiss();
      });
      await adminNotice(revised).getByRole('button', { name: '삭제', exact: true }).click();
      await visible(publicTitle(revised));
      noticeAdmin.once('dialog', dialog => dialog.accept());
      await adminNotice(revised).getByRole('button', { name: '삭제', exact: true }).click();
      await hidden(adminNotice(revised));
      await hidden(publicTitle(revised));
      await visible(publicNotices.getByText('v5.0', { exact: true }));
      await visible(publicNotices.getByText('v4.9', { exact: true }));
    } finally {
      await noticeAdmin.close();
    }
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

test('GPS 안내 두 구간의 재탑승 기록, 이용자별 환승 요금과 가계부의 월 교체 및 기록 관리', { timeout: 140000 }, async t => {
  const server = await preview({
    plugins: [testFunctions({ store: createMemoryFeedbackStore(), adminPassword: randomUUID() })],
    preview: { host: '127.0.0.1', port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    permissions: ['geolocation'], locale: 'ko-KR', timezoneId: 'America/Los_Angeles',
    viewport: { width: 1366, height: 850 },
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('https://**/*', r => r.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'test', type: 'background' }] },
  }));
  await page.clock.install({ time: new Date('2026-12-31T23:55:00+09:00') });
  // Deliver deterministic samples through the real browser bridge, outside the simulator.
  await page.addInitScript(() => {
    let id = 0, timestamp = Date.now();
    const watches = new Map();
    navigator.geolocation.watchPosition = callback => {
      watches.set(++id, callback);
      return id;
    };
    navigator.geolocation.clearWatch = key => watches.delete(key);
    window.sendFix = ({ x, y }) => {
      timestamp = Math.max(timestamp + 1, Date.now());
      const coords = { latitude: y, longitude: x, speed: 4, heading: null, accuracy: 5 };
      for (const callback of watches.values()) callback({ coords, timestamp });
    };
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  const ledger = page.locator('[data-ledger]');
  const field = name => ledger.getByLabel(name, { exact: true });
  const button = name => ledger.getByRole('button', { name, exact: true });
  const rows = ledger.locator('[data-ledger-row]');
  const total = ledger.locator('[data-ledger-total]');
  const saving = ledger.locator('[data-ledger-saving]');
  const month = field('조회 월');
  const openLedger = () => tab(page, '교통 가계부');
  const waitForCount = n => page.waitForFunction(n => document.querySelectorAll('[data-ledger] [data-ledger-row]').length === n, n);
  const amount = (locator, fare) => locator.filter({ hasText: new RegExp(`(?:^|[^0-9,])${fare.toLocaleString('ko-KR')}원`) });
  const popup = page.locator('[data-navigation-panel]');
  const confirmAt = async (stop, prompt) => {
    await page.evaluate(stop => window.sendFix(stop), stop);
    await visible(popup.getByText(prompt));
    await popup.getByRole('button', { name: '다음 단계 넘기기', exact: true }).click();
  };
  let accumulatedFare = 0;
  for (const [index, [fareType, fare]] of [['adult', 1650], ['youth', 1160], ['child', 830]].entries()) {
    await openLedger();
    await field('기본 요금 유형').selectOption(fareType);
    await tab(page, '홈');
    const start = page.getByRole('button', { name: '선택한 경로 안내 시작' });
    if (!await start.isVisible()) await routeTransfer(await openYatapMigeumPlan(page)).click();
    await page.getByRole('button', { name: '선택한 경로 안내 시작' }).click();
    await visible(page.getByRole('button', { name: '안내 종료' }));
    await confirmAt(yatap, /승차하셨나요/);
    await visible(popup.getByText(/서현역.*정류장까지 약 \d+분 \(1정거장\)/));
    await confirmAt(seohyeon, /환승하셨나요/);
    await confirmAt(seohyeon, /승차하셨나요/);
    await visible(popup.getByText(/미금역.*정류장까지 약 \d+분 \(1정거장\)/));
    await confirmAt(migeum, /하차하셨나요/);
    await page.getByRole('button', { name: '안내 종료' }).click();
    const events = await page.evaluate(() => JSON.parse(localStorage.getItem('bundang-mobility-confirmed-events')));
    assert.equal(events.length, (index + 1) * 2);
    assert.equal(new Set(events.map(event => event.id)).size, (index + 1) * 2);
    assert.deepEqual(events.slice(-2).map(e => [e.routeNo, e.boardStop, e.alightStop, e.isTransfer]), [
      ['703', yatap.stationName, seohyeon.stationName, false],
      ['704', seohyeon.stationName, migeum.stationName, true],
    ]);
    await openLedger();
    assert.equal(await month.inputValue(), '2026-12');
    await waitForCount((index + 1) * 2);
    accumulatedFare += fare;
    await visible(amount(total, accumulatedFare));
    await visible(amount(saving, accumulatedFare));
    await visible(rows.filter({ hasText: '703' }).getByText(fare.toLocaleString('ko-KR') + '원', { exact: true }));
    assert.equal(await rows.filter({ hasText: '704' }).getByText('0원', { exact: true }).count(), index + 1);
  }

  // Keep the ledger open as Korea crosses into January while the browser's
  // local timezone remains on December 31. No reload or focus event is needed.
  const january = new Date('2027-01-01T00:00:00+09:00').getTime();
  const remaining = january - await page.evaluate(() => Date.now());
  assert.ok(remaining > 0);
  await page.clock.fastForward(remaining + 1000);
  await page.waitForFunction(() => document.querySelector('[aria-label="조회 월"]')?.value === '2027-01');
  await waitForCount(0);
  await visible(amount(total, 0));

  await button('기록 추가').click();
  await field('탑승 날짜').fill('2027-01-01');
  await field('탑승 시각').fill('09:32');
  await field('노선번호').fill('997');
  await field('승차 정류장').fill('수동 승차 정류장');
  await field('하차 정류장').fill('수동 하차 정류장');
  await field('요금 유형').selectOption('adult');
  await field('요금').fill('1800');
  await button('저장').click();
  const manual = text => rows.filter({ hasText: text });
  await visible(manual('997').getByText('1,800원', { exact: true }));
  await manual('997').getByRole('button', { name: '수정', exact: true }).click();
  await field('노선번호').fill('998');
  await field('요금').fill('1900');
  await button('저장').click();
  await visible(manual('998').getByText('1,900원', { exact: true }));
  await hidden(manual('997'));
  await page.reload();
  await openLedger();
  assert.equal(await month.inputValue(), '2027-01');
  await visible(manual('998').getByText('1,900원', { exact: true }));
  const deletion = page.waitForEvent('dialog');
  const clickDelete = manual('998').getByRole('button', { name: '삭제', exact: true }).click();
  const dialog = await deletion;
  assert.equal(dialog.type(), 'confirm');
  await dialog.accept();
  await clickDelete;
  await waitForCount(0);
  await visible(amount(total, 0));
  await month.selectOption('2026-12');
  await waitForCount(6);
  await visible(amount(total, 3640));
  await month.selectOption('2027-01');
  await waitForCount(0);
  await visible(amount(total, 0));
  await fits(page);
  assert.deepEqual(errors, []);
});

test('GBIS 도로선을 사용하는 경로 안내·재탐색·환승·가계부와 AI 진입', { timeout: 180000 }, async t => {
  const server = await preview({
    plugins: [testFunctions({
      store: createMemoryFeedbackStore(), adminPassword: randomUUID(), endpoints: navigationEndpoints(),
    })],
    preview: { host: '127.0.0.1', port: 0, open: false },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.httpServer.address().port,
    viewport: { width: 1366, height: 850 }, permissions: ['geolocation'], locale: 'ko-KR',
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(WEEKDAY_MORNING));
  await page.route('https://**/*', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [{ id: 'test', type: 'background' }] },
  }));
  await page.addInitScript(() => {
    let id = 0;
    const watches = new Map();
    navigator.geolocation.watchPosition = receive => {
      watches.set(++id, receive);
      return id;
    };
    navigator.geolocation.clearWatch = key => watches.delete(key);
    window.activeGpsWatches = () => watches.size;
    window.sendFix = ({ lat, lng, speed }) => {
      const coords = { latitude: lat, longitude: lng, speed, heading: null, accuracy: 5 };
      for (const receive of watches.values()) receive({ coords, timestamp: Date.now() });
    };
    window.vibrations = [];
    navigator.vibrate = pattern => { window.vibrations.push(pattern); return true; };
  });
  await page.context().setGeolocation({ latitude: 37.4, longitude: 127.13 });
  await page.goto('/');
  let clock = Date.parse(WEEKDAY_MORNING);
  const fix = async (stop, speed = 0, delta = 6000) => {
    const point = stop.position ?? stop;
    await page.clock.setFixedTime(new Date(clock += delta));
    await page.evaluate(data => {
      if (!window.activeGpsWatches()) throw Error('GPS 구독 없음');
      window.sendFix(data);
    }, { lat: point.lat ?? point.y, lng: point.lng ?? point.x, speed });
  };
  const button = (container, name) => container.getByRole('button', { name, exact: true });
  const panel = page.locator('[data-navigation-panel]');
  const panelAt = (attr, value) => panel.and(page.locator(`[data-${attr}="${value}"]`));
  const phase = value => visible(panelAt('navigation-phase', value));
  const banner = page.locator('[data-navigation-banner]');
  const timeline = page.locator('[data-navigation-timeline]');
  const activeStep = timeline.locator('[aria-current=step]');
  const speed = panel.locator('[data-navigation-speed]');
  const stoppedAt = '[data-stops-left]';
  const eta = '[data-eta-minutes]';
  const map = page.locator('[data-map-geometry]');
  const oldCanvas = await page.locator('.maplibregl-canvas').elementHandle();
  await checkHomeUi50(page);
  const gpsBaseline = await page.evaluate(() => window.activeGpsWatches());
  const events = () => page.evaluate(() => JSON.parse(localStorage.getItem('bundang-mobility-confirmed-events') || '[]'));
  const nextButton = button(panel, '다음 단계 넘기기');
  const next = () => nextButton.click();
  const waitForRoad = async (source = '[data-geometry-source=gbis_road]') => {
    const road = page.locator(source);
    await visible(panel.and(road));
    const roadMap = map.and(road);
    await visible(roadMap);
    assert.ok(Number(await roadMap.getAttribute('data-road-points')) > 6);
  };

  const initialResponse = page.waitForResponse(routePlanResponse);
  const routeFinder = await openYatapMigeumPlan(page);
  const { data: firstPlan } = await (await initialResponse).json();
  const [firstCandidate] = firstPlan.candidates;
  await visible(routeTransfer(routeFinder));
  await checkMapUi50(page);
  await button(routeFinder.getByRole('list', { name: '추천 경로 목록' }), '안내 시작').click();
  await visible(panelAt('route-id', firstCandidate.id));
  await waitForRoad();

  for (const [width, height] of [[1366, 850], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await visible(page.locator(`html[data-theme="${colorScheme}"]`));
      await visible(panel);
      const sheet = page.locator('[data-navigation-sheet]');
      const sheetBox = await sheet.boundingBox();
      assert.ok(sheetBox.x >= -1 && sheetBox.x + sheetBox.width <= width + 1, JSON.stringify({ width, sheetBox }));
      if (width >= 768) {
        await hidden(banner);
        await visible(timeline);
        const mapBox = await map.boundingBox();
        assert.ok(sheetBox.x >= mapBox.x + mapBox.width - 2, JSON.stringify({ sheetBox, mapBox }));
      } else {
        await visible(banner);
        await hidden(timeline);
        await button(panel, '전체 경로 펼치기').click();
        await visible(timeline);
        await fits(page);
        await button(panel, '전체 경로 접기').click();
        await hidden(timeline);
      }
      await fits(page);
    }
  }
  await page.setViewportSize({ width: 1366, height: 850 });
  await phase('walk');
  await visible(activeStep.filter({ hasText: /도보/ }));
  await next();
  await visible(panel.getByText(/GPS.*위치|위치.*GPS/));
  await phase('walk');
  await fix(migeum);
  await next();
  await visible(panel.getByText(/아직 다음 단계 위치에 도달하지 않았습니다.*약 [0-9]+m 남음/));
  await phase('walk');
  await button(panel, '안내 종료').click();
  await hidden(panel);
  const partial = page.getByRole('dialog', { name: '지금까지 탄 버스만 가계부에 저장할까요?' });
  assert.equal(await partial.count(), 0);
  assert.deepEqual(await events(), []);

  // Exercise the same live route from the saved routine, without a test-only mode.
  await routeFinder.getByLabel('현재 경로 즐겨찾기').click();
  const routine = page.getByRole('region', { name: '원터치 루틴' });
  // The card must name the wait source: live arrival ("실시간") or schedule estimate ("시간표").
  await visible(routine.getByText(/703번 · (?:실시간|시간표) · .*총 약 [0-9]+분/)).catch(async error => {
    throw new Error('루틴 카드 본문: ' + await routine.innerText() + ' / ' + error.message);
  });
  await routine.getByRole('button', { name: /바로 안내/ }).click();
  await waitForRoad('[data-geometry-source=gbis_road], [data-geometry-source=cache]');
  const firstBus = firstCandidate.legs.find(leg => leg.mode === 'BUS');
  const midpoint = firstBus.passStations[0];
  const startAgain = async () => {
    await button(routeFinder, '선택한 경로 안내 시작').click();
    await phase('walk');
    await waitForRoad('[data-geometry-source=gbis_road], [data-geometry-source=cache]');
  };
  const reachStop = async () => {
    await fix(yatap);
    await fix(yatap);
    await phase('wait');
    await fix(yatap);
  };
  await reachStop();
  // Three real samples progressing along the first GBIS road segment.
  for (const t of [0.09, 0.18, 0.27]) {
    await fix({ lat: yatap.y + (seohyeon.y - yatap.y) * t / 8,
      lng: yatap.x + ((seohyeon.x - yatap.x) / 8 - Math.sin(Math.PI / 8) * .003) * t }, 6);
  }
  await phase('ride');
  await visible(activeStep.filter({ hasText: /703/ }));
  const departureEta = Number(await speed.locator(eta).getAttribute('data-eta-minutes'));
  assert.equal(Number(await speed.locator(stoppedAt).getAttribute('data-stops-left')), 2);
  await fix(midpoint, 10, 130000);
  await visible(speed.getByText(/36(?:\.0)?\s*km\/h/));
  await visible(speed.locator('[data-stops-left="1"]'));
  assert.ok(Number(await speed.locator(eta).getAttribute('data-eta-minutes')) < departureEta);
  await visible(panel.locator('[data-alight-alert="1"]').filter({ hasText: /환승.*준비|하차.*준비/ }));
  assert.ok(await page.evaluate(() => window.vibrations.length > 0));
  await next();
  await visible(panel.getByText(/아직 다음 단계 위치에/));
  await phase('ride');
  await button(panel, '안내 종료').click();
  await visible(partial);
  assert.match(await partial.innerText(), /703/);
  assert.doesNotMatch(await partial.innerText(), /704/);
  assert.match(await partial.innerText(), /1,650원/);
  await button(partial, '저장하기').click();
  await hidden(panel);
  const partialSaved = await events();
  assert.equal(partialSaved.length, 1);
  assert.equal(partialSaved[0].routeNo, '703');
  assert.ok(partialSaved[0].distanceMeters > 1400 && partialSaved[0].distanceMeters < 1700);
  assert.notEqual(partialSaved[0].alightStop, seohyeon.stationName);
  await tab(page, '교통 가계부');
  await visible(page.locator('[data-ledger-row]').filter({ hasText: /703/ }).filter({ hasText: /1,650원/ }));
  await tab(page, '홈');
  await startAgain();
  await reachStop();
  await next();
  await phase('ride');
  await fix(midpoint, 10, 150000);
  await button(panel, '안내 종료').click();
  await button(partial, '저장 안 함').click();
  await hidden(panel);
  assert.deepEqual(await events(), partialSaved);

  await startAgain();
  // A real off-route walk triggers a replan without inventing a ride.
  await fix(migeum);
  await fix(migeum, 0, 31000);
  await visible(panel.getByText(/경로 이탈/));
  const rerouteResponse = page.waitForResponse(routePlanResponse);
  await button(panel, '경로 재탐색').click();
  const response = await rerouteResponse;
  const requested = response.request().postDataJSON();
  assert.equal(requested.destination.stationId, migeum.stationId);
  assert.equal(requested.origin.stationId, undefined);
  assert.ok(Number.isFinite(requested.origin.position.lat) && Number.isFinite(requested.origin.position.lng));
  assert.notDeepEqual(requested.origin.position, { lat: yatap.y, lng: yatap.x });
  const { data: reroute } = await response.json();
  const [replacement] = reroute.candidates;
  assert.notEqual(replacement.id, firstCandidate.id);
  await visible(panelAt('route-id', replacement.id));
  await waitForRoad();
  await hidden(panel.getByText(/경로 이탈/));
  await visible(timeline.getByText(/713/));
  await visible(timeline.getByText(/714/));
  for (const leg of replacement.legs) {
    if (leg.mode === 'WALK') {
      await phase('walk');
      await fix(leg.to);
      await next();
    } else {
      await phase('wait');
      await fix(leg.boardStation);
      await next();
      await phase('ride');
      await visible(activeStep.filter({ hasText: leg.routeName }));
      await fix(leg.alightStation, 0, 250000);
      await fix(leg.alightStation, 0, 9000);
    }
  }
  await phase('arrived');
  assert.deepEqual(await events(), partialSaved);
  await button(panel, '가계부 기록').click();
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('bundang-mobility-confirmed-events') || '[]').length === 3
  );
  const saved = await events();
  assert.deepEqual(saved.map(event => [String(event.routeNo), event.isTransfer]), [['703', false], ['713', false], ['714', true]]);
  assert.equal(new Set(saved.map(event => event.id)).size, 3);
  await button(panel, '안내 종료').click();
  await hidden(panel);
  await visible(routeFinder);
  await visible(page.getByLabel('내 위치 복귀'));
  await visible(page.locator('[data-route-marker="origin"]'));
  await visible(page.locator('[data-route-marker="destination"]'));
  assert.equal(await oldCanvas.evaluate(canvas => canvas.isConnected), true);
  await page.waitForFunction(count => window.activeGpsWatches() === count, gpsBaseline);
  assert.deepEqual(await events(), saved);
  await tab(page, '교통 가계부');
  const rows = page.locator('[data-ledger-row]');
  await visible(rows.filter({ hasText: /713/ }));
  await visible(rows.filter({ hasText: /714/ }));
  assert.equal(await rows.count(), 3);
  await tab(page, '홈');
  await routeFinder.getByLabel('경로 찾기 닫기').click();

  const ai = page.locator('section[aria-labelledby="ai-assistant-panel-title"]');
  await page.getByRole('button', { name: /AI 교통 비서.*4단계 활성/ }).click();
  await ai.getByLabel('AI 교통 비서 질문 입력').fill('야탑역에서 미금역 제일 빨리 가는 법 알려줘');
  await ai.getByLabel('AI 질문 전송').click();
  await button(ai, '안내 시작').click();
  await visible(panel);
  assert.doesNotMatch(await panel.innerText(), /시뮬레이션|모의 주행/);
  await waitForRoad('[data-geometry-source=gbis_road], [data-geometry-source=cache]');
  await button(panel, '안내 종료').click();
  await hidden(panel);
  assert.deepEqual(await events(), saved);
  await page.waitForFunction(count => window.activeGpsWatches() === count, gpsBaseline);
  await fits(page);
  assert.deepEqual(errors, []);

});
