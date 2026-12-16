import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  GYEONGGI_BUS_FARE_POLICY,
  ROUTE_SORT_OPTIONS,
  SEONGNAM_TAXI_FARE_POLICY,
  TAXI_FARE_DISCLAIMER_KO,
  calculateBusTripFare,
  compareTaxiAndBus,
  estimateTaxiFare,
  findTransitRoutes,
  isLateNightKst,
  sortRouteCandidates,
} from '../src/engine/index.js';
import { buildFunctionUrl, getApiBaseUrl } from '../src/services/apiBase.js';
import { MOCK_ROUTE_CATALOG, MOCK_SEONGNAM_STATIONS } from '../src/services/mockBundangData.js';
import {
  buildRoutePlanGeoJson,
  computeRoutePlanBounds,
  extractRoutePlanStops,
  getRouteOverlayPaintStyle,
} from '../src/components/map/routeOverlay.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';

import { gbisFixture } from './gbis-fixture.js';

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

test('보안 감사: 프론트엔드(src, HTML, public)에 비밀 API 키나 VITE_ 비밀 접두사가 노출되지 않고 VITE_API_BASE_URL만 허용한다', async () => {
  const targets = [
    ...(await collectFiles('src')),
    ...(await collectFiles('public')),
    'index.html',
    'admin.html',
    'vite.config.js',
  ];

  for (const file of targets) {
    if (!/\.(?:js|jsx|ts|tsx|html|css|json|webmanifest)$/.test(file)) continue;
    const content = await readFile(file, 'utf8');
    assert.doesNotMatch(
      content,
      /DATA_GO_KR_API_KEY|SEOUL_TDATA_API_KEY|ADMIN_PASSWORD|GEMINI_API_KEY|GYEONGGI_TRAFFIC_API_KEY/,
      `비밀 환경변수 이름이 클라이언트에 포함됨: ${file}`
    );
    const viteEnvMatches = Array.from(content.matchAll(/\bVITE_[A-Z0-9_]+\b/g), (m) => m[0]);
    for (const envName of viteEnvMatches) {
      assert.equal(
        envName,
        'VITE_API_BASE_URL',
        `허용되지 않은 VITE_ 환경변수(${envName}) 발견: ${file}`
      );
    }
  }
});

test('Capacitor 사전 호환성(apiBase.js): 웹 기본값은 상대 경로를 유지하고 공개 도메인 주입 시 안전하게 조립한다', (t) => {
  const prevGlobal = globalThis.__VITE_API_BASE_URL__;
  t.after(() => {
    if (prevGlobal === undefined) delete globalThis.__VITE_API_BASE_URL__;
    else globalThis.__VITE_API_BASE_URL__ = prevGlobal;
  });

  delete globalThis.__VITE_API_BASE_URL__;
  assert.equal(getApiBaseUrl(), '');
  assert.equal(buildFunctionUrl('gbis-station', { keyword: '서현역', empty: null }), '/.netlify/functions/gbis-station?keyword=%EC%84%9C%ED%98%84%EC%97%AD');
  assert.equal(buildFunctionUrl('/.netlify/functions/route-plan'), '/.netlify/functions/route-plan');

  globalThis.__VITE_API_BASE_URL__ = 'https://bundang-bus-alert.netlify.app///';
  assert.equal(getApiBaseUrl(), 'https://bundang-bus-alert.netlify.app');
  assert.equal(
    buildFunctionUrl('ai-assistant'),
    'https://bundang-bus-alert.netlify.app/.netlify/functions/ai-assistant'
  );
  assert.equal(
    buildFunctionUrl('/.netlify/functions/gbis-arrival?stationId=206000155', { routeId: '204000079' }),
    'https://bundang-bus-alert.netlify.app/.netlify/functions/gbis-arrival?stationId=206000155&routeId=204000079'
  );
});

test('택시비·버스비 비교 엔진(taxiFare.js): 성남시 중형택시 주간/심야 요금과 수도권 통합환승 할인을 정확히 계산한다', () => {
  assert.equal(SEONGNAM_TAXI_FARE_POLICY.BASE_FARE_KRW, 4800);
  assert.equal(SEONGNAM_TAXI_FARE_POLICY.BASE_DISTANCE_METERS, 1600);
  assert.equal(GYEONGGI_BUS_FARE_POLICY.ADULT.REGULAR, 1450);
  assert.equal(GYEONGGI_BUS_FARE_POLICY.ADULT.WIDE, 2800);
  assert.ok(TAXI_FARE_DISCLAIMER_KO.includes('참고'));

  assert.equal(isLateNightKst('2026-12-15T14:30:00+09:00'), false);
  assert.equal(isLateNightKst('2026-12-15T23:30:00+09:00'), true);
  assert.equal(isLateNightKst('2026-12-16T02:15:00+09:00'), true);
  assert.equal(isLateNightKst('2026-12-16T04:00:00+09:00'), false);

  const shortRide = estimateTaxiFare({
    roadDistanceMeters: 1200,
    departAt: '2026-12-15T13:00:00+09:00',
  });
  assert.equal(shortRide.isLateNight, false);
  assert.ok(shortRide.estimatedTaxiFareKrw >= 4800);

  const dayFare = estimateTaxiFare({
    straightDistanceMeters: 5200,
    departAt: '2026-12-15T14:00:00+09:00',
  });
  const nightFare = estimateTaxiFare({
    straightDistanceMeters: 5200,
    departAt: '2026-12-15T23:40:00+09:00',
  });
  assert.equal(dayFare.isLateNight, false);
  assert.equal(nightFare.isLateNight, true);
  assert.ok(nightFare.estimatedTaxiFareKrw > dayFare.estimatedTaxiFareKrw);

  // 수도권 통합환승: 시내(1,450) -> 광역(2,800) 1회 환승 시 최고 기본요금 2,800원만 적용 (8km 이내)
  const transferFare = calculateBusTripFare({
    legs: [
      { mode: 'BUS', routeType: 'REGULAR' },
      { mode: 'WALK', distanceMeters: 80 },
      { mode: 'BUS', routeType: 'WIDE' },
    ],
    totalDistanceMeters: 8200,
  });
  assert.equal(transferFare.adult, 2800);
  assert.equal(transferFare.youth, 1960);
  assert.equal(transferFare.transferDiscountApplied, true);

  const comparison = compareTaxiAndBus({
    legs: [{ mode: 'BUS', routeType: 'REGULAR' }],
    straightDistanceMeters: 4500,
    busDurationSec: 1080,
    departAt: '2026-12-15T15:00:00+09:00',
  });
  assert.equal(comparison.busFareAdultKrw, 1450);
  assert.equal(
    comparison.savingsAdultKrw,
    comparison.estimatedTaxiFareKrw - comparison.busFareAdultKrw
  );
  assert.ok(comparison.savingsAdultKrw > 3000);
});

test('경로 탐색 순수 엔진(routeFinder.js) & 지도 오버레이(routeOverlay.js): 직통·1회 환승·정렬·무정차 제외·GeoJSON 생성', () => {
  const yatap = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000112');
  const pangyo = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000224');
  const migeum = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === '206000188');

  const directRoutes = findTransitRoutes({
    origin: yatap,
    destination: pangyo,
    departAt: '2026-12-16T10:00:00+09:00',
    routesCatalog: Object.values(MOCK_ROUTE_CATALOG),
    stationsCatalog: MOCK_SEONGNAM_STATIONS,
    sortBy: ROUTE_SORT_OPTIONS.FASTEST,
  });
  assert.ok(directRoutes.length > 0);
  assert.ok(directRoutes.some((c) => c.type === 'DIRECT' && c.transferCount === 0));

  // 야탑역 -> 미금역: 380번(야탑->서현/정자) + 55-1번(서현/정자->미금) 1회 환승 경로 확인
  const transferRoutes = findTransitRoutes({
    origin: yatap,
    destination: migeum,
    departAt: '2026-12-16T10:00:00+09:00',
    routesCatalog: Object.values(MOCK_ROUTE_CATALOG),
    stationsCatalog: MOCK_SEONGNAM_STATIONS,
    sortBy: ROUTE_SORT_OPTIONS.MIN_TRANSFER,
  });
  assert.ok(transferRoutes.length > 0);
  const transferPlan = transferRoutes.find((c) => c.transferCount === 1);
  assert.ok(transferPlan, '1회 환승 경로가 생성되어야 함');
  assert.ok(transferPlan.transferStation?.stationId);
  assert.notEqual(transferPlan.transferStation.stationId, '206000373');

  // 서버(객체형 busFareKrw)와 엔진(숫자형 busFareKrw) 혼합 정렬 검증
  const sortedByFare = sortRouteCandidates(
    [
      { id: 'wide', transferCount: 0, totalDurationSec: 600, busFareKrw: { adult: 2800, youth: 1960 } },
      { id: 'regular', transferCount: 1, totalDurationSec: 900, busFareKrw: { adult: 1450, youth: 1010 } },
    ],
    ROUTE_SORT_OPTIONS.LOWEST_FARE
  );
  assert.equal(sortedByFare[0].id, 'regular');

  // 지도 오버레이 순수 헬퍼 검증
  const geoJson = buildRoutePlanGeoJson(transferPlan);
  assert.equal(geoJson.type, 'FeatureCollection');
  assert.ok(geoJson.features.some((f) => f.properties.mode === 'BUS' && f.properties.color));
  const stops = extractRoutePlanStops(transferPlan);
  assert.ok(stops.some((s) => s.role === 'origin'));
  assert.ok(stops.some((s) => s.role === 'transfer'));
  assert.ok(stops.some((s) => s.role === 'destination'));
  const bounds = computeRoutePlanBounds(transferPlan);
  assert.ok(bounds && bounds.maxLat >= bounds.minLat && bounds.maxLng >= bounds.minLng);
  const darkPaint = getRouteOverlayPaintStyle({ theme: 'dark', isLightMinimal: false, usingMinimalFallback: false });
  const lightPaint = getRouteOverlayPaintStyle({ theme: 'light', isLightMinimal: false, usingMinimalFallback: false });
  assert.equal(darkPaint.theme, 'dark');
  assert.equal(lightPaint.theme, 'light');
  assert.ok(darkPaint.busLineOpacity > 0 && Array.isArray(lightPaint.walkDashArray) && lightPaint.walkDashArray.length >= 2);
});

test('서버리스 route-plan & ai-assistant: GBIS 경유 순서 기반 경로 탐색과 GEMINI_API_KEY 유무별 AI 브리핑·액션 반환', async () => {
  const routeRes = await executeRoutePlan(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        origin: { stationId: '206000112', stationName: '야탑역.종합버스터미널' },
        destination: { stationId: '206000224', stationName: '판교역남편' },
        sortBy: 'FASTEST',
      }),
    },
    gbisFixture()
  );
  assert.equal(routeRes.statusCode, 200);
  const routeBody = JSON.parse(routeRes.body);
  assert.equal(routeBody.ok, true);
  assert.ok(Array.isArray(routeBody.data.candidates) && routeBody.data.candidates.length > 0);
  assert.ok(routeBody.data.candidates[0].taxiComparison.estimatedTaxiFareKrw >= 4800);

  // 1) GEMINI_API_KEY 미설정 -> LOCAL_SMART 폴백 동작
  const localAiRes = await executeAiAssistant(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        query: '지금 야탑역에서 판교역 제일 빨리 가는 법이랑 택시비 비교해 줘',
        context: {},
      }),
    },
    gbisFixture()
  );
  assert.equal(localAiRes.statusCode, 200);
  const localAiBody = JSON.parse(localAiRes.body);
  assert.equal(localAiBody.ok, true);
  assert.equal(localAiBody.data.mode, 'LOCAL_SMART');
  assert.equal(localAiBody.data.isFallbackMode, true);
  assert.ok(localAiBody.data.answerKo.length > 10);
  assert.ok(localAiBody.data.actions.some((a) => a.type === 'PLAN_ROUTE'));

  // 2) GEMINI_API_KEY 설정 시 공식 REST 호출 & 키 비노출 검증
  const fakeSecretKey = crypto.randomUUID();
  const deps = gbisFixture();
  let calls = 0;
  const geminiAiRes = await executeAiAssistant(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        query: '야탑역에서 판교역까지 알려줘',
        context: {},
      }),
    },
    {
      ...deps,
      geminiApiKey: fakeSecretKey,
      fetchImpl: async (url, init) => {
        if (new URL(url).hostname !== 'generativelanguage.googleapis.com') return deps.fetchImpl(url, init);
        calls++;
        assert.equal(init.headers['x-goog-api-key'], fakeSecretKey);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [{ text: '0' }],
                  },
                },
              ],
            };
          },
        };
      },
    }
  );
  assert.equal(geminiAiRes.statusCode, 200);
  assert.ok(!geminiAiRes.body.includes(fakeSecretKey));
  const geminiBody = JSON.parse(geminiAiRes.body);
  assert.equal(geminiBody.ok, true);
  assert.equal(geminiBody.data.mode, 'GEMINI');
  assert.equal(geminiBody.data.isFallbackMode, false);
  assert.equal(calls, 1);
  assert.match(geminiBody.data.answerKo, /705번/);
  for (const text of ['지금 9999번을 타세요', '701', '-1', '1번']) {
    const invalid = await executeAiAssistant({
      httpMethod: 'POST', body: JSON.stringify({ query: '야탑역에서 판교역까지 알려줘' }),
    }, {
      ...deps, geminiApiKey: fakeSecretKey,
      fetchImpl: (url, init) => new URL(url).hostname === 'generativelanguage.googleapis.com'
        ? Response.json({ candidates: [{ content: { parts: [{ text }] } }] }) : deps.fetchImpl(url, init),
    });
    const data = JSON.parse(invalid.body).data;
    assert.equal(data.mode, 'LOCAL_SMART');
    assert.match(data.answerKo, /705번/);
    assert.doesNotMatch(data.answerKo, /9999번|701번/);
  }
});
