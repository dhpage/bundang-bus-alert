import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTE_META_CACHE_TTL_MS,
  clearGbisCache,
  extractGbisPayload,
  parseRawGbisBody,
} from '../netlify/functions/_lib/gbisClient.js';
import {
  getRouteMetadataBundle,
  normalizeArrivals,
  normalizeRouteInfo,
  normalizeRouteStations,
  normalizeTime,
} from '../netlify/functions/_lib/normalizers.js';
import { executeGbisArrival } from '../netlify/functions/gbis-arrival.js';
import { loadStationArrivals, loadRouteOverview } from '../src/services/gbisApi.js';

const success = (key, data) =>
  JSON.stringify({ response: { msgHeader: { resultCode: '0' }, msgBody: { [key]: data } } });
const quota = JSON.stringify({
  OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: '22', errMsg: 'limit' } },
});
const depsFor = (info, stations) => ({
  apiKey: 'test',
  fetchImpl: async (url) => {
    const operation = new URL(url).pathname.split('/').pop();
    return new Response(operation === 'getBusRouteInfoItemv2' ? info : stations, { status: 200 });
  },
});

test('JSON 및 XML 단일 항목과 배열, routeId 선택 및 숫자 시각을 처리한다', async () => {
  clearGbisCache();
  const xml =
    '<response><msgHeader><resultCode>0</resultCode></msgHeader><msgBody><busRouteStationList><routeId>r</routeId><stationId>s</stationId><stationSeq>1</stationSeq><x>127.1</x><y>37.4</y></busRouteStationList></msgBody></response>';
  assert.equal(extractGbisPayload(parseRawGbisBody(xml), 'busRouteStationList').items.length, 1);
  const bundle = await getRouteMetadataBundle(
    'r',
    depsFor(
      success('busRouteInfoItem', [
        { routeId: 'other', upFirstTime: '1200' },
        { routeId: 'r', firstBusTime: 530, lastBusTime: 2330, peakAlloc: 12 },
      ]),
      xml
    )
  );
  assert.equal(bundle.routeInfo.upFirstTime, '05:30');
  assert.equal(bundle.routeInfo.upLastTime, '23:30');
  assert.equal(bundle.routeInfo.peekAlloc, 12);
  assert.equal(bundle.stations[0].stationId, 's');
  assert.equal(normalizeRouteInfo({ routeId: 'wrong' }, 'r'), null);
});

test('필드명·순번 변형, 00:00 결측 플레이스홀더 반대 방향 폴백 및 배차 문자열을 정규화한다', async () => {
  clearGbisCache();
  for (const placeholder of ['00:00', '0000', '0', '0:00', 0]) {
    assert.equal(normalizeTime(placeholder), '');
  }
  assert.equal(normalizeTime(530), '05:30');
  assert.equal(normalizeTime('5:30'), '05:30');
  assert.equal(normalizeTime('24:30'), '24:30');

  const stations = normalizeRouteStations([
    { stationId: 's1', stationName: '기점', order: 1, x: 127.1, y: 37.38 },
    { stationId: 's2', stationName: '회차', staSeq: 2, turnYn: 'Y', x: 127.11, y: 37.39 },
    { stationId: 's3', stationName: '하행', estiSeq: 3, x: 127.12, y: 37.4 },
  ]);
  assert.deepEqual(
    stations.map((s) => s.stationSeq),
    [1, 2, 3]
  );

  const infoA = normalizeRouteInfo({
    routeId: 'r-alloc-1',
    routeName: '55',
    upFirstTime: '5:30',
    upLastTime: '24:30',
    downFirstTime: '00:00',
    downLastTime: '0000',
    alloc: '10~15',
  });
  assert.equal(infoA.upFirstTime, '05:30');
  assert.equal(infoA.upLastTime, '24:30');
  assert.equal(infoA.downFirstTime, '');
  assert.equal(infoA.downLastTime, '');
  assert.equal(infoA.peekAlloc, 10);
  assert.equal(infoA.nPeekAlloc, 15);

  const infoB = normalizeRouteInfo({
    routeId: 'r-alloc-2',
    minAlloc: '12분',
    maxAlloc: '18분',
    startBusTime: '0600',
    endBusTime: '2300',
  });
  assert.equal(infoB.upFirstTime, '06:00');
  assert.equal(infoB.upLastTime, '23:00');
  assert.equal(infoB.peekAlloc, 12);
  assert.equal(infoB.nPeekAlloc, 18);

  const infoC = normalizeRouteInfo({
    routeId: 'r-alloc-3',
    weekdayAlloc: '9분',
    weekendAlloc: '14분',
    npeekAlloc: '',
  });
  assert.equal(infoC.peekAlloc, 9);
  assert.equal(infoC.nPeekAlloc, 14);

  const infoD = normalizeRouteInfo({ routeId: 'r-alloc-4', satPeekAlloc: '16분' });
  const infoE = normalizeRouteInfo({ routeId: 'r-alloc-5', sunPeekAlloc: '22분' });
  assert.equal(infoD.peekAlloc, 16);
  assert.equal(infoE.peekAlloc, 22);

  // Inbound stop (estiSeq: 3 > turnSeq: 2) falls back to upFirstTime/upLastTime when down times are '00:00'/'0'
  const [inboundArrival] = normalizeArrivals(
    [{ routeId: 'r-alloc-1', stationId: 's3', estiSeq: 3, flag: 'PASS' }],
    {
      stationId: 's3',
      routeBundle: { routeInfo: infoA, stations, turnSeq: 2, metadataIssue: null },
      fetchedAt: '2026-12-16T08:00:00+09:00',
    }
  );
  assert.equal(inboundArrival.staOrder, 3);
  assert.equal(inboundArrival.schedule.status, 'available');
  assert.equal(inboundArrival.schedule.source, 'interval_estimated');
  assert.equal(inboundArrival.schedule.firstTime, '05:30');
  assert.equal(inboundArrival.schedule.lastTime, '24:30');
  assert.equal(inboundArrival.schedule.directionFallback, true);
  assert.equal(inboundArrival.schedule.issue, null);
  assert.ok(inboundArrival.schedule.upcomingTimes.length > 0);

  // Fixed departure times keep source: 'fixed'
  const fixedRouteInfo = normalizeRouteInfo({
    routeId: 'r-fixed',
    routeName: '99',
    upFirstTime: '06:00',
    upLastTime: '22:00',
    source: 'fixed',
    upcomingTimes: ['07:00', '09:30', '12:00', '15:30', '18:00', '21:00'],
  });
  const [fixedArrival] = normalizeArrivals(
    [{ routeId: 'r-fixed', stationId: 's1', order: 1 }],
    {
      stationId: 's1',
      routeBundle: { routeInfo: fixedRouteInfo, stations, turnSeq: 2, metadataIssue: null },
      fetchedAt: '2026-12-16T08:00:00+09:00',
    }
  );
  assert.equal(fixedArrival.schedule.status, 'available');
  assert.equal(fixedArrival.schedule.source, 'fixed');
  assert.deepEqual(fixedArrival.schedule.upcomingTimes, ['09:30', '12:00', '15:30', '18:00', '21:00']);
});

test('노선 정보 실패 시 정류장 좌표를 보존하고 일시 오류를 캐시하지 않는다', async () => {
  clearGbisCache();
  let failed = true;
  const stations = success('busRouteStationList', [
    { routeId: 'r', stationId: 's', stationSeq: 1, x: 127.1, y: 37.4 },
  ]);
  const deps = {
    apiKey: 'test',
    fetchImpl: async (url) =>
      new Response(
        new URL(url).pathname.endsWith('getBusRouteInfoItemv2')
          ? failed
            ? quota
            : success('busRouteInfoItem', {
                routeId: 'r',
                upFirstTime: '0530',
                upLastTime: '2300',
                peekAlloc: 20,
              })
          : stations
      ),
  };
  const partial = await getRouteMetadataBundle('r', deps);
  assert.equal(partial.metadataIssue, 'temporary');
  assert.deepEqual(partial.stations[0].position, { lat: 37.4, lng: 127.1 });
  const [arrival] = normalizeArrivals([{ routeId: 'r', stationId: 's' }], {
    stationId: 's',
    routeBundle: partial,
  });
  assert.equal(arrival.schedule.status, 'quota_or_fetch_failed');
  assert.equal(arrival.schedule.issue, 'temporary');
  assert.equal(arrival.schedule.source, null);
  failed = false;
  assert.equal((await getRouteMetadataBundle('r', deps)).routeInfo.upFirstTime, '05:30');
});

test('정류장 목록 실패 시 시간표는 유지하고 실제 결측과 구별한다', async () => {
  clearGbisCache();
  const info = success('busRouteInfoItem', {
    routeId: 'r',
    upFirstTime: '0530',
    upLastTime: '2300',
    peekAlloc: 20,
    nPeekAlloc: 20,
  });
  const bundle = await getRouteMetadataBundle('r', depsFor(info, quota));
  assert.equal(bundle.stationsIssue, 'temporary');
  assert.equal(bundle.routeInfo.upFirstTime, '05:30');
  const [arrival] = normalizeArrivals([{ routeId: 'r', stationId: 's' }], {
    stationId: 's',
    routeBundle: bundle,
    fetchedAt: '2026-12-14T06:00:00+09:00',
  });
  assert.equal(arrival.schedule.status, 'available');
  assert.equal(arrival.schedule.issue, null);
  assert.equal(arrival.schedule.source, 'interval_estimated');
  assert.ok(arrival.schedule.upcomingTimes.length);

  const empty = await getRouteMetadataBundle(
    'r2',
    depsFor(success('busRouteInfoItem', []), success('busRouteStationList', []))
  );
  const [missing] = normalizeArrivals([{ routeId: 'r2', stationId: 's' }], {
    stationId: 's',
    routeBundle: empty,
  });
  assert.equal(missing.schedule.status, 'unavailable_upstream');
  assert.equal(missing.schedule.issue, 'missing');
  assert.equal(missing.schedule.source, null);

  // Placeholder '00:00' with no interval in a valid upstream response is also unavailable_upstream
  const placeholderBundle = await getRouteMetadataBundle(
    'r3',
    depsFor(
      success('busRouteInfoItem', {
        routeId: 'r3',
        routeName: '777',
        upFirstTime: '00:00',
        upLastTime: '0000',
        downFirstTime: '0',
        downLastTime: '0:00',
        peekAlloc: 0,
        nPeekAlloc: 0,
      }),
      success('busRouteStationList', [{ routeId: 'r3', stationId: 's', stationSeq: 1 }])
    )
  );
  const [placeholderMissing] = normalizeArrivals([{ routeId: 'r3', stationId: 's' }], {
    stationId: 's',
    routeBundle: placeholderBundle,
  });
  assert.equal(placeholderMissing.schedule.status, 'unavailable_upstream');
  assert.equal(placeholderMissing.schedule.issue, 'missing');
  assert.equal(placeholderMissing.schedule.source, null);
});

test('할당량 초과(code 22) 시 official_fallback 보완으로 경유노선·시간표·CORS를 복구한다', async () => {
  clearGbisCache();
  const publicCalls = [];
  const deps = {
    apiKey: 'test',
    fetchImpl: async () => new Response(quota, { status: 429 }),
    publicFetchImpl: async (_url, init) => {
      const form = new URLSearchParams(init?.body || '');
      const cmd = form.get('cmd');
      publicCalls.push(cmd);
      if (cmd === 'searchBusStationJson') {
        return Response.json({
          success: true,
          result: {
            stationId: '206000167',
            stationNm: '선경아파트',
            busStationInfo: [
              {
                routeId: '204000012',
                routeName: '50',
                routeTypeCd: '13',
                regionName: '성남',
                staOrder: '2',
                routeDestName: '복정역환승센터1번승강장',
              },
            ],
            busArrivalInfo: [
              {
                routeId: '204000012',
                routeName: '50',
                routeTypeCd: '13',
                stationId: '206000167',
                staOrder: '2',
                turnSeq: '40',
                flag: 'PASS',
                firstTime: '05:00',
                lastTime: '22:40',
                routeDestName: '복정역환승센터1번승강장',
              },
            ],
          },
        });
      }
      if (cmd === 'searchRouteJson') {
        return Response.json({
          success: true,
          result: {
            gg: {
              routeTypeCd: '13',
              route: {
                routeId: '204000012',
                routeNm: '50',
                companyNm: '성남시내버스',
                region: '서울,성남',
                turnSeq: '40',
                stStaNm: '차고지대기(경유)',
                edStaNm: '복정역환승센터1번승강장',
                upFirstTime: '05:00',
                upLastTime: '22:30',
                downFirstTime: '05:50',
                downLastTime: '23:25',
                peekAlloc: '7',
                npeekAlloc: '17',
              },
              up: {
                list: [
                  { stationId: '277104611', stationNm: '차고지대기(경유)', estiSeq: '1', lon: '14155196', lat: '4495786' },
                  { stationId: '206000167', stationNm: '선경아파트', stationNo: '07389', estiSeq: '2', lon: '14154911', lat: '4495786' },
                ],
              },
              down: { list: [] },
            },
            estimateTime: [
              { routeId: '204000012', stationId: '277104611', stationNm: '차고지대기(미정차)', staOrder: '1' },
              { routeId: '204000012', stationId: '206000167', stationNm: '선경아파트', staOrder: '2' },
            ],
          },
        });
      }
      throw new Error('Unexpected public cmd: ' + cmd);
    },
  };

  const response = await executeGbisArrival(
    {
      httpMethod: 'GET',
      headers: { Origin: 'https://localhost' },
      queryStringParameters: { stationId: '206000167', stationName: '선경아파트', mobileNo: '07389' },
    },
    deps
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Access-Control-Allow-Origin'], 'https://localhost');
  assert.equal(response.headers.Vary, 'Origin');

  const payload = JSON.parse(response.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.data.length, 1);
  const [bus50] = payload.data;
  assert.equal(bus50.routeName, '50');
  assert.equal(bus50.isOrigin, true);
  assert.equal(bus50.schedule.status, 'available');
  assert.equal(bus50.schedule.source, 'official_fallback');
  assert.equal(bus50.schedule.metadataProvider, 'GBIS_PUBLIC');
  assert.equal(bus50.schedule.issue, null);
  assert.equal(bus50.schedule.firstTime, '05:00');
  assert.equal(bus50.schedule.lastTime, '22:30');
  assert.equal(bus50.schedule.peekAlloc, 7);
  assert.equal(bus50.schedule.nPeekAlloc, 17);
  assert.ok(bus50.schedule.upcomingTimes.length > 0);
  // searchBusStationJson should be deduplicated once per request even when both arrival & via hit code 22
  assert.deepEqual(publicCalls.filter((c) => c === 'searchBusStationJson'), ['searchBusStationJson']);
});

test('장기 캐싱 TTL(3시간)과 동시 요청 중복 제거(in-flight deduplication)를 확인한다', async () => {
  clearGbisCache();
  assert.ok(ROUTE_META_CACHE_TTL_MS >= 60 * 60 * 1000 && ROUTE_META_CACHE_TTL_MS <= 6 * 60 * 60 * 1000);
  assert.equal(ROUTE_META_CACHE_TTL_MS, 3 * 60 * 60 * 1000);

  let infoFetchCount = 0;
  let stationFetchCount = 0;
  let releaseFetch;
  const gate = new Promise((resolve) => {
    releaseFetch = resolve;
  });

  const deps = {
    apiKey: 'test',
    fetchImpl: async (url) => {
      const op = new URL(url).pathname.split('/').pop();
      if (op === 'getBusRouteInfoItemv2') infoFetchCount += 1;
      if (op === 'getBusRouteStationListv2') stationFetchCount += 1;
      await gate;
      return new Response(
        op === 'getBusRouteInfoItemv2'
          ? success('busRouteInfoItem', {
              routeId: 'dedup-r',
              routeName: '50',
              upFirstTime: '0500',
              upLastTime: '2230',
              peekAlloc: 7,
              nPeekAlloc: 17,
            })
          : success('busRouteStationList', [
              { routeId: 'dedup-r', stationId: 's1', stationSeq: 1, x: 127.1, y: 37.4 },
            ])
      );
    },
  };

  const p1 = getRouteMetadataBundle('dedup-r', deps);
  const p2 = getRouteMetadataBundle('dedup-r', deps);
  const p3 = getRouteMetadataBundle('dedup-r', deps);
  releaseFetch();
  const [b1, b2, b3] = await Promise.all([p1, p2, p3]);
  assert.equal(infoFetchCount, 1);
  assert.equal(stationFetchCount, 1);
  assert.equal(b1.routeInfo.upFirstTime, '05:00');
  assert.equal(b2.routeInfo.upFirstTime, '05:00');
  assert.equal(b3.routeInfo.upFirstTime, '05:00');

  // Cached hit should not call fetchImpl again
  await getRouteMetadataBundle('dedup-r', deps);
  assert.equal(infoFetchCount, 1);
  assert.equal(stationFetchCount, 1);

  // clearGbisCache resets cache and allows re-fetch
  clearGbisCache();
  await getRouteMetadataBundle('dedup-r', deps);
  assert.equal(infoFetchCount, 2);
});

test('할당량 초과 시 via 대체 호출 없이 도착 응답 및 CORS를 유지한다', async () => {
  clearGbisCache();
  const calls = [];
  const deps = {
    apiKey: 'test',
    fetchImpl: async (url) => {
      const operation = new URL(url).pathname.split('/').pop();
      calls.push(operation);
      if (operation === 'getBusArrivalListv2')
        return new Response(
          success('busArrivalList', [{ routeId: '204000012', routeName: '50', stationId: 's', predictTime1: 3 }])
        );
      return new Response(quota);
    },
  };
  const response = await executeGbisArrival(
    { httpMethod: 'GET', headers: { Origin: 'http://localhost:5173' }, queryStringParameters: { stationId: 's' } },
    deps
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Access-Control-Allow-Origin'], 'http://localhost:5173');
  const arrival = JSON.parse(response.body).data[0];
  assert.equal(arrival.schedule.status, 'quota_or_fetch_failed');
  assert.equal(arrival.schedule.issue, 'temporary');
  assert.equal(arrival.schedule.source, null);
  assert.ok(!calls.includes('getBusStationRouteListv2'));
});

test('오프라인 모의 도착과 노선에서 표본 시간표를 제거한다', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  try {
    const overview = await loadRouteOverview();
    assert.equal(overview.route.upFirstTime, '');
    const result = await loadStationArrivals({ stationId: '206000167' });
    for (const arrival of result.arrivals) {
      assert.equal(arrival.schedule.firstTime, '');
      assert.equal(arrival.schedule.peekAlloc, null);
      assert.equal(arrival.schedule.status, 'quota_or_fetch_failed');
      assert.equal(arrival.schedule.source, null);
      assert.equal(arrival.schedule.issue, 'temporary');
      assert.equal(arrival.schedule.metadataProvider, null);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
