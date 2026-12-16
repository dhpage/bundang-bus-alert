import test from 'node:test';
import assert from 'node:assert/strict';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';
import {
  DEFAULT_TAXI_SUGGESTED_PROMPTS,
  parseAssistantRouteIntent,
} from '../src/services/aiAssistantLocal.js';
import { askAiTrafficAssistant } from '../src/services/aiAssistantApi.js';
import { gbisFixture, yatap, migeum, pangyo, seohyeon } from './gbis-fixture.js';

test.beforeEach(clearGbisCache);

const post = (body) => ({ httpMethod: 'POST', body: JSON.stringify(body) });

test('자연어 파서: 직통·현재위치·생략출발·택시비교·최단도착 의도와 노이즈 제거를 정확히 구분한다', () => {
  const direct = parseAssistantRouteIntent('야탑역에서 서현역 직통 버스 알려줘', {});
  assert.equal(direct.intentType, 'ROUTE_DIRECT');
  assert.equal(direct.directOnly, true);
  assert.equal(direct.origin.stationName, '야탑역');
  assert.equal(direct.destination.stationName, '서현역');

  const fromHere = parseAssistantRouteIntent('여기서 판교역 가는 가장 빠른 경로', {
    userLocation: { lat: 37.4114, lng: 127.1287 },
    selectedStation: seohyeon,
    mapCenter: { lat: 37.3502, lng: 127.1088 },
  });
  assert.equal(fromHere.intentType, 'ROUTE_FROM_CURRENT');
  assert.equal(fromHere.origin.basisType, 'USER_LOCATION');
  assert.equal(fromHere.destination.stationName, '판교역');
  assert.equal(fromHere.basisLabelKo, '현재 GPS 위치 기준');

  const omittedOrigin = parseAssistantRouteIntent('판교역 가는 가장 빠른 버스', {
    mapCenter: { lat: 37.4114, lng: 127.1287 },
  });
  assert.equal(omittedOrigin.intentType, 'ROUTE_FROM_CURRENT');
  assert.equal(omittedOrigin.origin.basisType, 'MAP_CENTER');
  assert.equal(omittedOrigin.destination.stationName, '판교역');

  const fastest = parseAssistantRouteIntent('가장 빨리 오는 버스 추천', {
    selectedStation: yatap,
  });
  assert.equal(fastest.intentType, 'FASTEST_ARRIVAL');
  assert.equal(fastest.origin, null);
  assert.equal(fastest.destination, null);
  assert.equal(fastest.arrivalStationQuery, null);

  const stationFastest = parseAssistantRouteIntent('야탑역에서 가장 빨리 오는 버스 추천', {});
  assert.equal(stationFastest.intentType, 'FASTEST_ARRIVAL');
  assert.equal(stationFastest.arrivalStationQuery, '야탑역');
  assert.equal(stationFastest.destination, null);

  const taxiInit = parseAssistantRouteIntent('지금 택시 vs 버스 비교해 줘', {});
  assert.equal(taxiInit.intentType, 'TAXI_VS_BUS');
  assert.equal(taxiInit.origin, null);
  assert.equal(taxiInit.destination, null);
});

test('다중 후보 정류장 상·하행 매칭: 반대 방향 첫 정류장·미정차·차고지대기를 피하고 18개 노선 상한을 지킨다', async () => {
  const stations = [
    { stationId: '206009001', stationName: '야탑역(차고지대기)', x: 127.1285, y: 37.4111, regionName: '성남' },
    { stationId: '206009002', stationName: '야탑역.종합버스터미널', x: 127.1286, y: 37.4113, regionName: '성남' },
    { stationId: '206009003', stationName: '야탑역.종합버스터미널', x: 127.1290, y: 37.4115, regionName: '성남' },
    { stationId: '206009010', stationName: '서현역.AK플라자', x: 127.1233, y: 37.3850, regionName: '성남' },
    { stationId: '206009011', stationName: '서현역.AK플라자', x: 127.1237, y: 37.3852, regionName: '성남' },
  ];

  // 901 runs from opposite-side downbound stop 206009003 -> 206009011, plus 25 noisy routes on 206009002/206009010
  const routes = [
    {
      routeId: '204000901',
      routeName: '901',
      routeTypeCd: 13,
      routeTypeName: '일반형시내버스',
      regionName: '성남',
      companyName: '성남시내버스',
      stops: [
        { ...stations[2], stationSeq: 1 },
        { ...stations[4], stationSeq: 2 },
      ],
    },
    ...Array.from({ length: 25 }, (_, i) => ({
      routeId: `204009${String(i).padStart(3, '0')}`,
      routeName: `8${i}`,
      routeTypeCd: 13,
      routeTypeName: '일반형시내버스',
      regionName: '성남',
      companyName: '성남시내버스',
      stops: [
        { ...stations[i % 2 === 0 ? 1 : 3], stationSeq: 1 },
        { stationId: `206008${i}`, stationName: `타지역정류장${i}`, x: 127.15, y: 37.42, regionName: '성남', stationSeq: 2 },
      ],
    })),
  ];

  let routeInfoCalls = 0;
  const deps = {
    apiKey: 'test',
    geminiApiKey: '',
    fetchImpl: async (input) => {
      const url = new URL(input);
      const op = url.pathname.split('/').at(-1);
      const stationId = url.searchParams.get('stationId');
      const keyword = url.searchParams.get('keyword') || '';
      const routeId = url.searchParams.get('routeId');
      if (op === 'getBusRouteInfoItemv2') routeInfoCalls += 1;
      const route = routes.find((r) => r.routeId === routeId);
      const via = routes.flatMap(({ stops, ...info }) =>
        stops.filter((s) => s.stationId === stationId).map((s) => ({ ...info, staOrder: s.stationSeq, stationId }))
      );
      const body = {
        getBusStationListv2: { busStationList: stations.filter((s) => s.stationName.includes(keyword)) },
        getBusStationAroundListv2: { busStationAroundList: stations },
        getBusStationViaRouteListv2: { busRouteList: via },
        getBusStationRouteListv2: { busRouteList: via },
        getBusRouteInfoItemv2: { busRouteInfoItem: route },
        getBusRouteStationListv2: { busRouteStationList: route?.stops },
        getBusArrivalListv2: {
          busArrivalList: via.map((v) => ({ ...v, predictTime1: 3, locationNo1: 1 })),
        },
      }[op];
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: body });
    },
  };

  const res = await executeRoutePlan(
    post({ origin: { stationName: '야탑역' }, destination: { stationName: '서현역' } }),
    deps
  );
  assert.equal(res.statusCode, 200, res.body);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.ok(routeInfoCalls <= 18, `Expected <= 18 route metadata fetches, got ${routeInfoCalls}`);
  const cand = body.data.candidates[0];
  assert.equal(cand.type, 'DIRECT');
  const busLeg = cand.legs.find((l) => l.mode === 'BUS');
  assert.equal(busLeg.routeName, '901');
  assert.equal(busLeg.boardStation.stationId, '206009003');
  assert.equal(busLeg.alightStation.stationId, '206009011');
  assert.equal(busLeg.isRealtimeWait, true);
  const accessWalkSec = cand.legs.slice(0, cand.legs.indexOf(busLeg)).reduce((sum, leg) => sum + leg.durationSec, 0);
  assert.equal(busLeg.waitSec + accessWalkSec, 180);
});

test('직통 질문 응답 및 직통 미존재 시 1회 환승 대안 안내(NO_DIRECT_ROUTE_FALLBACK_TRANSFER)', async () => {
  const directRes = await executeAiAssistant(
    post({ query: '야탑역에서 서현역 직통 버스 알려줘', context: {} }),
    gbisFixture()
  );
  assert.equal(directRes.statusCode, 200);
  const directData = JSON.parse(directRes.body).data;
  assert.equal(directData.intentType, 'ROUTE_DIRECT');
  assert.equal(directData.failureCode, null);
  assert.match(directData.answerKo, /703번/);
  assert.ok(directData.summaryBadges.length >= 3);
  assert.ok(directData.actions.some((a) => a.type === 'PLAN_ROUTE'));
  assert.ok(directData.actions.some((a) => a.type === 'SELECT_ROUTE' && a.routeName === '703'));

  // 미금역 -> 판교역 has no direct route in gbisFixture, only 702 (미금->야탑) + 705 (야탑->판교)
  const transferRes = await executeAiAssistant(
    post({ query: '미금역에서 판교역 직통 버스 알려줘', context: {} }),
    gbisFixture()
  );
  const transferData = JSON.parse(transferRes.body).data;
  assert.equal(transferData.failureCode, 'NO_DIRECT_ROUTE_FALLBACK_TRANSFER');
  assert.match(transferData.answerKo, /직통 노선이 확인되지 않아 1회 환승 경로를 안내합니다/);
  assert.match(transferData.answerKo, /702번/);
  assert.match(transferData.answerKo, /705번/);
});

test('현재 위치 기준 경로 우선순위(userLocation -> selectedStation -> mapCenter) 및 기준 라벨 반환', async () => {
  const gpsRes = await executeAiAssistant(
    post({
      query: '여기서 판교역 가는 가장 빠른 경로',
      context: {
        userLocation: { lat: yatap.y, lng: yatap.x },
        selectedStation: migeum,
        mapCenter: { lat: seohyeon.y, lng: seohyeon.x },
      },
    }),
    gbisFixture()
  );
  const gpsData = JSON.parse(gpsRes.body).data;
  assert.equal(gpsData.intentType, 'ROUTE_FROM_CURRENT');
  assert.equal(gpsData.basisLabelKo, '현재 GPS 위치 기준');
  assert.match(gpsData.answerKo, /현재 GPS 위치 기준/);
  assert.match(gpsData.answerKo, /705번/);

  const mapRes = await executeAiAssistant(
    post({
      query: '판교역 가는 가장 빠른 버스',
      context: {
        mapCenter: { lat: yatap.y, lng: yatap.x },
      },
    }),
    gbisFixture()
  );
  const mapData = JSON.parse(mapRes.body).data;
  assert.equal(mapData.intentType, 'ROUTE_FROM_CURRENT');
  assert.equal(mapData.basisLabelKo, '현재 지도 중심 위치 기준');
  assert.match(mapData.answerKo, /현재 지도 중심 위치 기준/);
  assert.match(mapData.answerKo, /705번/);

  const selectedRes = await executeAiAssistant(
    post({
      query: '여기서 판교역 가는 가장 빠른 경로',
      context: {
        selectedStation: {
          stationId: yatap.stationId,
          stationName: yatap.stationName,
          position: { lat: yatap.y, lng: yatap.x },
        },
        mapCenter: { lat: seohyeon.y, lng: seohyeon.x },
      },
    }),
    gbisFixture()
  );
  const selectedData = JSON.parse(selectedRes.body).data;
  assert.equal(selectedData.intentType, 'ROUTE_FROM_CURRENT');
  assert.match(selectedData.basisLabelKo, /선택된 정류장/);
  assert.match(selectedData.answerKo, /705번/);

  const noCtxRes = await executeAiAssistant(
    post({ query: '여기서 판교역 가는 가장 빠른 경로', context: {} }),
    gbisFixture()
  );
  const noCtxData = JSON.parse(noCtxRes.body).data;
  assert.equal(noCtxData.failureCode, 'STATION_NOT_FOUND');
  assert.ok(noCtxData.suggestedPrompts.length > 0);
});

test('택시 vs 버스 비교: 초기 안내 칩 반환 및 활성 경로 컨텍스트 서버 재검증(가짜 데이터 차단)', async () => {
  const initRes = await executeAiAssistant(
    post({ query: '지금 택시 vs 버스 비교해 줘', context: {} }),
    gbisFixture()
  );
  const initData = JSON.parse(initRes.body).data;
  assert.equal(initData.intentType, 'TAXI_VS_BUS');
  assert.equal(initData.failureCode, null);
  assert.match(initData.answerKo, /어디에서 어디로 이동하시는지 알려주시면/);
  assert.deepEqual(initData.suggestedPrompts, [...DEFAULT_TAXI_SUGGESTED_PROMPTS]);

  const activeRes = await executeAiAssistant(
    post({
      query: '지금 택시 vs 버스 비교해 줘',
      context: {
        activeRoutePlan: {
          origin: { stationId: yatap.stationId, name: yatap.stationName },
          destination: { stationId: pangyo.stationId, name: pangyo.stationName },
          candidates: [{ routeName: '9999', summaryKo: '9999번', taxiComparison: { savingsAdultKrw: 999999 } }],
        },
      },
    }),
    gbisFixture()
  );
  assert.doesNotMatch(activeRes.body, /9999/);
  const activeData = JSON.parse(activeRes.body).data;
  assert.equal(activeData.intentType, 'TAXI_VS_BUS');
  assert.ok(activeData.comparison && activeData.comparison.savingsKrw > 0);
  assert.match(activeData.answerKo, /705번/);
  assert.match(activeData.answerKo, /절약/);
});

test('가장 빨리 오는 버스 추천: 키워드 오인 방지 및 fastestArrivals 상위 정렬 반환', async () => {
  const selRes = await executeAiAssistant(
    post({
      query: '가장 빨리 오는 버스 추천',
      context: {
        selectedStation: {
          stationId: yatap.stationId,
          stationName: yatap.stationName,
          position: { lat: yatap.y, lng: yatap.x },
        },
      },
    }),
    gbisFixture()
  );
  const selData = JSON.parse(selRes.body).data;
  assert.equal(selData.intentType, 'FASTEST_ARRIVAL');
  assert.equal(selData.failureCode, null);
  assert.ok(Array.isArray(selData.fastestArrivals) && selData.fastestArrivals.length > 0);
  assert.equal(selData.fastestArrivals[0].stationId, yatap.stationId);
  assert.match(selData.answerKo, /야탑역/);
  assert.ok(selData.actions.some((a) => a.type === 'SELECT_STATION'));
  assert.ok(selData.actions.some((a) => a.type === 'SELECT_ROUTE'));

  const namedRes = await executeAiAssistant(
    post({ query: '서현역에서 가장 빨리 오는 버스 추천', context: {} }),
    gbisFixture()
  );
  const namedData = JSON.parse(namedRes.body).data;
  assert.equal(namedData.intentType, 'FASTEST_ARRIVAL');
  assert.equal(namedData.fastestArrivals[0].stationId, seohyeon.stationId);
});

test('실패 사유 정밀 분기(STATION_NOT_FOUND / UPSTREAM_ERROR) 및 프론트 클라이언트 필드 전달·폴백', async (t) => {
  const notFoundRes = await executeAiAssistant(
    post({ query: '존재하지않는역에서 판교역까지 알려줘', context: {} }),
    gbisFixture()
  );
  const notFoundData = JSON.parse(notFoundRes.body).data;
  assert.equal(notFoundData.failureCode, 'STATION_NOT_FOUND');
  assert.match(notFoundData.answerKo, /확인/);

  const upstreamRes = await executeAiAssistant(
    post({ query: '야탑역에서 서현역 직통 버스 알려줘', context: {} }),
    { apiKey: 'test', geminiApiKey: '', fetchImpl: async () => new Response('', { status: 429 }) }
  );
  const upstreamData = JSON.parse(upstreamRes.body).data;
  assert.equal(upstreamData.failureCode, 'UPSTREAM_ERROR');
  assert.match(upstreamData.answerKo, /확인|검증/);

  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      ok: true,
      provider: 'LOCAL_SMART_ENGINE',
      fetchedAt: '2026-12-16T09:00:00+09:00',
      data: {
        mode: 'LOCAL_SMART',
        isFallbackMode: true,
        modeNoticeKo: '실제 버스 경로 확인 결과',
        intentType: 'TAXI_VS_BUS',
        failureCode: null,
        basisLabelKo: '야탑역 출발 기준',
        answerKo: '확인된 경로 안내',
        highlights: ['추천 경로: 705번'],
        summaryBadges: [{ label: '예상 소요', value: '약 12분', tone: 'blue' }],
        comparison: { busFareKrw: 1450, taxiFareKrw: 6500, savingsKrw: 5050 },
        recommendedRoute: null,
        fastestArrivals: [],
        suggestedPrompts: ['야탑역에서 판교역 택시 vs 버스 비교'],
        actions: [],
      },
    })
  );

  const clientRes = await askAiTrafficAssistant({ query: '야탑역에서 판교역 택시 vs 버스 비교' });
  assert.equal(clientRes.intentType, 'TAXI_VS_BUS');
  assert.equal(clientRes.basisLabelKo, '야탑역 출발 기준');
  assert.equal(clientRes.summaryBadges.length, 1);
  assert.deepEqual(clientRes.suggestedPrompts, ['야탑역에서 판교역 택시 vs 버스 비교']);

  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const fallbackRes = await askAiTrafficAssistant({ query: '야탑역에서 서현역 직통 버스 알려줘' });
  assert.equal(fallbackRes.failureCode, 'UPSTREAM_ERROR');
  assert.match(fallbackRes.answerKo, /확인/);
  assert.ok(fallbackRes.suggestedPrompts.length > 0);
});

test('busrouteservice 한도 초과(GATEWAY_ERROR 22/23) 시에도 getBusStationViaRouteListv2 기반 직통·공항후순위 경로를 반환한다', async () => {
  const baseDeps = gbisFixture();
  const deps = {
    ...baseDeps,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      const op = url.pathname.split('/').at(-1);
      if (op === 'getBusRouteInfoItemv2' || op === 'getBusRouteStationListv2') {
        return Response.json({
          comMsgHeader: { successYN: 'N', returnCode: '23', errMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR' },
        });
      }
      return baseDeps.fetchImpl(input, init);
    },
  };

  const res = await executeAiAssistant(
    post({ query: '야탑역에서 서현역 직통 버스 알려줘', context: {} }),
    deps
  );
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body).data;
  assert.equal(data.failureCode, null);
  assert.match(data.answerKo, /703번/);
});
