import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AIRPORT_NOTICE, RESTRICTED_NOTICE, isAirportQuery, isAirportRoute, isAirportStation,
  isBlockedRoute, isBlockedTrip, isSeongnamCarrier, isSupportedRoute, routeDecision, transitRestriction,
} from '../src/services/transitPolicy.js';
import { airportRoutes, excludedRoutes, supportedRoutes } from '../src/services/transitCatalog.js';
import { filterSeongnamCarrierRoutes } from '../src/services/seongnamCarriers.js';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';
import { normalizeArrivals, normalizeStationList } from '../netlify/functions/_lib/normalizers.js';
import { filterEligibleSeongnamRoutes } from '../netlify/functions/_lib/seongnamCarriers.js';
import { executeGbisArrival } from '../netlify/functions/gbis-arrival.js';
import { executeGbisLocation } from '../netlify/functions/gbis-location.js';
import { executeGbisRoute } from '../netlify/functions/gbis-route.js';
import { executeGbisRouteShape } from '../netlify/functions/gbis-route-shape.js';
import { executeGbisStation } from '../netlify/functions/gbis-station.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';
import { loadStationArrivals, searchBusRoutes, searchStations } from '../src/services/gbisApi.js';

const AIRPORT_ROUTE_ID = '241005920'; // 5300 공항버스
const AIRPORT_STOP_ID = '205000280';

// Every GBIS call fails the test: airport / other-region requests must short-circuit.
function noFetchDeps() {
  const calls = [];
  return {
    calls,
    deps: {
      apiKey: 'test',
      fetchImpl: async (url) => { calls.push(String(url)); throw new Error('GBIS must not be called'); },
      publicFetchImpl: async (url) => { calls.push(String(url)); throw new Error('GBIS must not be called'); },
    },
  };
}

const get = (queryStringParameters) => ({ httpMethod: 'GET', queryStringParameters });
const bodyOf = (response) => JSON.parse(response.body);

test('핵심 성남 노선(50, 60, 3-1, 82, 380, 분당 마을버스)은 ID로 오탐 없이 허용된다', () => {
  const core = {
    '204000012': ['50', '성남시내버스'],
    '204000013': ['60', '성남시내버스'],
    '205000003': ['3-1', '대원버스'],
    '241215002': ['3-1', '분당마을버스'],
    '241215009': ['82', '분당마을버스'],
    '204000079': ['380', '성남시내버스'],
    '241215003': ['3', '분당마을버스'],
    '241215005': ['73', '분당마을버스'],
  };
  for (const [routeId, [routeName, companyName]] of Object.entries(core)) {
    assert.equal(supportedRoutes.get(routeId)?.routeName, routeName, `${routeName} catalogue`);
    assert.equal(isSupportedRoute({ routeId }), true, `${routeName} by ID`);
    assert.equal(isSupportedRoute({ routeId, routeName, companyName }), true);
    // GBIS spells carriers with corporate suffixes.
    assert.equal(isSupportedRoute({ routeId, routeName, companyName: `(주)${companyName}` }), true);
    assert.equal(isSupportedRoute({ routeId, routeInfo: { routeId, routeName, companyName: `${companyName}(주)` } }), true);
    assert.equal(isAirportRoute({ routeId, routeName }), false);
    assert.equal(isAirportQuery(routeName), false, `${routeName} is not an airport query`);
    assert.equal(transitRestriction({ keyword: routeName }), '', `${routeName} search is open`);
  }
  // Village buses from every Bundang village carrier pass on carrier name alone.
  for (const companyName of ['분당마을버스', '미금마을버스', '은행마을버스', '성남마을버스', '진아교통', '대일교통']) {
    assert.equal(isSupportedRoute({ routeId: '241299999', routeName: '99', companyName }), true, companyName);
  }
});

test('GBIS 카탈로그의 모든 성남 노선은 허용되고 공항·타지역 목록과 겹치지 않는다', () => {
  for (const [routeId, { routeName, companyName }] of supportedRoutes) {
    assert.equal(routeDecision({ routeId, routeInfo: { routeId, routeName, companyName } }), 'allowed', `${routeName} ${routeId}`);
    assert.equal(excludedRoutes.has(routeId), false, routeId);
    assert.equal(airportRoutes.has(routeId), false, routeId);
  }
  assert.deepEqual(filterSeongnamCarrierRoutes([{ routeId: '204000012' }, { routeId: '234000316' }, { routeId: AIRPORT_ROUTE_ID }])
    .map(r => r.routeId), ['204000012']);
});

test('같은 번호라도 타지역 운수사 노선은 성남 정류장을 지나도 차단된다', () => {
  // GBIS has a second "60" from another region: the ID decides, not the number.
  assert.equal(excludedRoutes.get('234000316'), '60');
  assert.equal(isBlockedRoute({ routeId: '234000316', routeName: '60', regionName: '성남,용인' }), true);
  assert.equal(isSupportedRoute({ routeId: '204000013', routeName: '60', regionName: '성남' }), true);
  // Uncatalogued route of an other-region carrier stopping in Seongnam.
  const visitor = { routeId: '233999001', routeName: '1550', companyName: '용남고속', regionName: '성남,용인' };
  assert.equal(routeDecision(visitor), 'excluded');
  assert.equal(transitRestriction(visitor), RESTRICTED_NOTICE);
  // A catalogued Seongnam ID is rejected if live data names another carrier.
  assert.equal(isBlockedRoute({ routeId: '204000012', companyName: '용남고속' }), true);
  // No carrier evidence at all is not a licence either.
  assert.equal(routeDecision({ routeId: '233999002', regionName: '성남' }), 'unknown');
  assert.equal(isSupportedRoute({ routeId: '233999002', regionName: '성남' }), false);
  assert.equal(isBlockedRoute({ routeId: '233999002', regionName: '성남' }), false);
});

test('성남 운수사 노선은 서울·용인·광주 구간과 타지역 인가 노선까지 모두 제공한다', () => {
  // 동성교통 Seoul routes, including joint operation listed under the partner carrier.
  assert.equal(isSupportedRoute({ routeId: '100100052', routeName: '302', regionName: '서울,성남', companyName: '동성교통' }), true);
  assert.equal(isSupportedRoute({ routeId: '100100052', companyName: '남성버스' }), true);
  // 대원버스 routes licensed by other cities.
  assert.equal(isSupportedRoute({ routeId: '206000007', routeName: '102', licenseRegionName: '용인시', companyName: '대원버스' }), true);
  assert.equal(isSupportedRoute({ routeId: '234000027', routeName: '6900' }), true);
  // An uncatalogued route of a Seongnam carrier with a Seoul/Gwangju licence is still served.
  assert.equal(isSupportedRoute({ routeId: '100199999', regionName: '서울,광주', companyName: '성남시내버스㈜', adminName: '서울특별시' }), true);
  // Seongnam-licensed route of a non-listed carrier.
  assert.equal(isSupportedRoute({ routeId: '204099999', companyName: '경기상운', adminName: '성남시' }), true);
  assert.equal(isBlockedRoute({ routeId: '228099999', companyName: '경기상운', adminName: '용인시' }), true);
  assert.equal(isSeongnamCarrier('성남시내버스(주)'), true);
  assert.equal(isSeongnamCarrier('용남고속'), false);
});

test('공용 운수사 경기고속·대원고속은 카탈로그에 등록된 성남 노선 ID만 허용한다', () => {
  assert.equal(isSupportedRoute({ routeId: '234001159', routeName: 'M4102', companyName: '경기고속' }), true);
  assert.equal(isSupportedRoute({ routeId: '234000002', routeName: '9000', companyName: '경기고속(주)' }), true);
  for (const companyName of ['경기고속', '대원고속']) {
    assert.equal(isSeongnamCarrier(companyName), false);
    assert.equal(isBlockedRoute({ routeId: '234099999', routeName: '1234', companyName }), true, companyName);
  }
  // Even with a Seongnam stop, an excluded 대원고속-style route stays blocked.
  assert.equal(isBlockedRoute({ routeId: '228000174', routeName: '5000', companyName: '대원고속', regionName: '성남' }), true);
  // A shared-carrier catalogue ID with a different carrier in live data is blocked.
  assert.equal(isBlockedRoute({ routeId: '234001159', companyName: '대원고속' }), true);
});

test('공항버스 노선·정류장·검색어를 판별하고 친절한 종료 안내를 반환한다', () => {
  assert.equal(routeDecision({ routeId: AIRPORT_ROUTE_ID }), 'airport');
  assert.equal(isAirportRoute({ routeId: '999', routeTypeCd: '53' }), true);
  assert.equal(isAirportRoute({ routeId: '999', routeName: '8849', companyName: '공항리무진' }), true);
  assert.equal(isAirportRoute({ routeId: '999', routeName: '1', routeDestName: '인천국제공항' }), true);
  assert.equal(isAirportStation({ stationName: '서현역(공항버스)' }), true);
  assert.equal(isAirportStation({ stationName: '야탑역 공항버스 정류장' }), true);
  assert.equal(isAirportStation({ stationId: AIRPORT_STOP_ID }), true);
  assert.equal(isAirportStation({ stationName: '야탑역.종합버스터미널' }), false);
  for (const query of ['공항', '인천공항 가는 버스', '공항버스', '5300', 'N5300번', '06001', '06-001']) {
    assert.equal(isAirportQuery(query), true, query);
    assert.equal(transitRestriction({ keyword: query }), AIRPORT_NOTICE, query);
  }
  for (const query of ['야탑역', '07294', '서현역 380번', 'M4102', 'G8110', '3500']) {
    assert.equal(isAirportQuery(query), false, query);
  }
  assert.equal(isBlockedTrip({ legs: [{ routeId: '204000012', to: { stationName: '서현역(공항버스)' } }] }), true);
  assert.equal(isBlockedTrip({ legs: [{ routeId: '204000012' }, { routeId: '241215009' }] }), false);
  assert.match(AIRPORT_NOTICE, /공항버스 안내는 v5\.0부터 종료/);
});

test('공항 정류장과 공항·타지역 노선 도착은 정규화 단계에서 제거된다', () => {
  const stations = normalizeStationList([
    { stationId: '206000001', stationName: '서현역(공항버스)', x: 127.12, y: 37.38 },
    { stationId: '206000002', stationName: '서현역', x: 127.12, y: 37.38 },
  ]);
  assert.deepEqual(stations.map(s => s.stationId), ['206000002']);
  const arrivals = normalizeArrivals([
    { routeId: AIRPORT_ROUTE_ID, routeName: '5300', stationId: 's', predictTime1: 3 },
    { routeId: '234000316', routeName: '60', stationId: 's', predictTime1: 4 },
    { routeId: '204000013', routeName: '60', stationId: 's', predictTime1: 5 },
  ], { stationId: 's' });
  assert.deepEqual(arrivals.map(a => a.routeId), ['204000013']);
});

test('서버 함수는 공항버스·타지역 요청을 외부 GBIS 호출 0건으로 차단한다', async () => {
  clearGbisCache();
  const { calls, deps } = noFetchDeps();
  const cases = [
    [executeGbisStation, { keyword: '공항버스' }, AIRPORT_NOTICE],
    [executeGbisStation, { keyword: '06001' }, AIRPORT_NOTICE],
    [executeGbisRoute, { keyword: '5300' }, AIRPORT_NOTICE],
    [executeGbisRoute, { routeId: AIRPORT_ROUTE_ID }, AIRPORT_NOTICE],
    [executeGbisRoute, { routeId: '234000316' }, RESTRICTED_NOTICE],
    [executeGbisArrival, { stationId: AIRPORT_STOP_ID }, AIRPORT_NOTICE],
    [executeGbisArrival, { stationId: '206000002', routeId: AIRPORT_ROUTE_ID }, AIRPORT_NOTICE],
    [executeGbisArrival, { stationId: '206000002', stationName: '서현역(공항버스)' }, AIRPORT_NOTICE],
    [executeGbisArrival, { stationId: '206000002', routeId: '228000174' }, RESTRICTED_NOTICE],
    [executeGbisLocation, { routeId: AIRPORT_ROUTE_ID }, AIRPORT_NOTICE],
    [executeGbisLocation, { routeId: '234000316' }, RESTRICTED_NOTICE],
    [executeGbisRouteShape, { routeId: AIRPORT_ROUTE_ID }, AIRPORT_NOTICE],
    [executeGbisRouteShape, { routeId: '234000316' }, RESTRICTED_NOTICE],
  ];
  for (const [handler, params, message] of cases) {
    const response = await handler(get(params), deps);
    assert.equal(response.statusCode, 403, JSON.stringify(params));
    assert.equal(bodyOf(response).error?.code, 'TRANSIT_RESTRICTED', JSON.stringify(params));
    assert.equal(bodyOf(response).error?.message, message, JSON.stringify(params));
  }
  const plan = await executeRoutePlan({ httpMethod: 'POST', body: JSON.stringify({
    origin: { stationId: '206000002', stationName: '서현역' }, destination: { stationName: '인천공항 T1' },
  }) }, deps);
  assert.equal(plan.statusCode, 403);
  assert.match(plan.body, /공항버스 안내는 v5\.0부터 종료/);
  const ai = await executeAiAssistant({ httpMethod: 'POST', body: JSON.stringify({ query: '공항버스 언제 와?' }) }, deps);
  assert.equal(bodyOf(ai).data.answerKo, AIRPORT_NOTICE);
  assert.deepEqual(calls, []);
});

test('도착 목록은 GBIS 운수사가 성남 운수사인 미등록 노선만 남기고 카탈로그 차단 노선은 조회하지 않는다', async () => {
  clearGbisCache();
  const infoCalls = [];
  const deps = {
    apiKey: 'test',
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      const op = parsed.pathname.split('/').at(-1);
      const routeId = parsed.searchParams.get('routeId');
      if (op === 'getBusRouteInfoItemv2') {
        infoCalls.push(routeId);
        const companyName = { '204099001': '성남시내버스', '233099001': '용남고속' }[routeId] || '';
        return Response.json({ msgHeader: { resultCode: 0 }, msgBody: { busRouteInfoItem: { routeId, routeName: routeId.slice(-3), companyName } } });
      }
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: { busRouteStationList: [
        { stationId: 's', stationSeq: 1, stationName: '서현역', x: 127.12, y: 37.38 },
        { stationId: 'n', stationSeq: 2, stationName: '이매역', x: 127.13, y: 37.39 },
      ] } });
    },
  };
  const eligible = await filterEligibleSeongnamRoutes([
    { routeId: '204000012' }, { routeId: '204099001' }, { routeId: '233099001' },
    { routeId: '234000316' }, { routeId: AIRPORT_ROUTE_ID },
  ], deps);
  assert.deepEqual(eligible.map(e => e.candidate.routeId), ['204000012', '204099001']);
  assert.equal(infoCalls.includes('234000316'), false);
  assert.equal(infoCalls.includes(AIRPORT_ROUTE_ID), false);
});

test('클라이언트 검색·도착 서비스는 공항버스 요청 시 네트워크 호출 없이 안내만 반환한다', async (t) => {
  const original = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; throw new Error('must not fetch'); };
  t.after(() => { globalThis.fetch = original; });
  assert.equal((await searchStations('공항버스')).reason, AIRPORT_NOTICE);
  assert.deepEqual((await searchStations('공항버스')).stations, []);
  const routes = await searchBusRoutes('5300');
  assert.equal(routes.reason, AIRPORT_NOTICE);
  assert.deepEqual(routes.routes, []);
  const arrivals = await loadStationArrivals({ stationId: AIRPORT_STOP_ID });
  assert.equal(arrivals.reason, AIRPORT_NOTICE);
  assert.equal(fetches, 0);
});
