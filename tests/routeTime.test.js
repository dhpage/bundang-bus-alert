import { findTransitRoutes } from '../src/engine/routeFinder.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';
import { createRouteTimetable, getRouteBoarding, parseRouteDeparture, toRouteKstIso } from '../src/engine/routeTime.js';
import { gbisFixture, lines, migeum, pangyo, seohyeon, yatap } from './gbis-fixture.js';

const post = (body) => ({ httpMethod: 'POST', body: JSON.stringify(body) });
const busLegs = (candidate) => candidate.legs.filter((leg) => leg.mode === 'BUS');
const line = (number, schedule = {}) => ({ ...lines.find((item) => item.routeName === String(number)), ...schedule });
const weekday = '2026-12-16T10:00:00+09:00';
const daily = { upFirstTime: '05:20', upLastTime: '22:51', peekAlloc: 10, nPeekAlloc: 15 };

test.beforeEach(clearGbisCache);

test('KST 기준 시각을 검증하고 이전 운행일의 자정 이후 막차까지 적용한다', () => {
  assert.equal(toRouteKstIso(parseRouteDeparture('2026-12-16T10:00')), weekday);
  assert.equal(toRouteKstIso(parseRouteDeparture('2026-12-16T01:00:00Z')), weekday);
  assert.equal(Number.isNaN(parseRouteDeparture('2026-02-30T13:00')), true);
  assert.equal(Number.isNaN(parseRouteDeparture('2026-12-16T24:00')), true);

  const timetable = createRouteTimetable({ firstTime: '05:00', lastTime: '00:27', nPeekAlloc: 20 });
  const midnight = (time) => timetable(parseRouteDeparture(`2026-12-16T${time}`));
  assert.equal(toRouteKstIso(midnight('00:25').next), '2026-12-16T00:27:00+09:00');
  assert.equal(midnight('00:27').status, 'AVAILABLE');
  assert.equal(midnight('00:27:01').status, 'OUT_OF_SERVICE');
  assert.equal(toRouteKstIso(midnight('00:27:01').nextFirst), '2026-12-16T05:00:00+09:00');
  assert.equal(midnight('04:59').status, 'OUT_OF_SERVICE');
  assert.equal(midnight('05:00').status, 'AVAILABLE');
  assert.equal(createRouteTimetable({ nPeekAlloc: 10 }), null);

  const fixed = createRouteTimetable({ firstTime: '23:50', lastTime: '00:10', fixedTimes: ['23:50', '00:10'] });
  assert.equal(fixed(parseRouteDeparture('2026-12-16T15:00')).status, 'OUT_OF_SERVICE');
  assert.equal(toRouteKstIso(fixed(parseRouteDeparture('2026-12-16T00:01')).next), '2026-12-16T00:10:00+09:00');
});

test('받은 실시간 예보만 사용하며 놓친 예보와 운행이 종료된 시간은 추천에서 제외한다', () => {
  const readyMs = parseRouteDeparture(weekday);
  const timetable = createRouteTimetable({ firstTime: '05:00', lastTime: '22:00', nPeekAlloc: 15 });
  const liveTimes = [readyMs - 60000, readyMs + 120000];
  assert.deepEqual(getRouteBoarding({ readyMs, liveTimes, timetable }), {
    status: 'AVAILABLE', boardingMs: readyMs + 120000, source: 'REALTIME',
  });
  assert.equal(getRouteBoarding({ readyMs, liveTimes: liveTimes.slice(0, 1), timetable }).source, 'TIMETABLE');
  assert.equal(getRouteBoarding({ readyMs, liveTimes: [] }).status, 'SCHEDULE_UNAVAILABLE');
  assert.equal(getRouteBoarding({ readyMs: parseRouteDeparture('2026-12-16T23:00'), timetable }).status, 'OUT_OF_SERVICE');
});

test('서버는 첫 승차와 도보 이후 환승 시간을 합산하고 지정 시각에는 시간표를 사용한다', async () => {
  const fixture = gbisFixture([line(703, daily), line(704, daily)]);
  const dependencies = {
    ...fixture,
    now: weekday,
    async fetchImpl(url) {
      const response = await fixture.fetchImpl(url);
      if (!new URL(url).pathname.endsWith('/getBusArrivalListv2')) return response;
      const payload = await response.json();
      payload.msgBody.busArrivalList = payload.msgBody.busArrivalList.filter((item) => item.routeName === '703');
      return Response.json(payload);
    },
  };
  const request = { origin: { position: { lat: yatap.y + 0.001, lng: yatap.x } }, destination: migeum };
  const current = JSON.parse((await executeRoutePlan(post(request), dependencies)).body).data;
  assert.equal(current.serviceStatus, 'AVAILABLE');
  const [best] = current.candidates;
  const [first, second] = busLegs(best);
  assert.equal(best.legs[0].mode, 'WALK');
  assert.equal(best.legs[0].durationSec + first.waitSec, 240);
  assert.equal(first.waitSource, 'REALTIME');
  assert.equal(second.waitSource, 'TIMETABLE');
  assert.equal(second.boardingAt > first.boardingAt, true);
  assert.equal(best.totalDurationSec, best.legs.reduce((total, { durationSec }) => total + durationSec, 0));
  assert.equal(Date.parse(best.estimatedArrivalAt), Date.parse(weekday) + best.totalDurationSec * 1000);

  const specified = JSON.parse((await executeRoutePlan(post({ ...request, departAt: '2026-12-17T11:00' }), dependencies)).body).data;
  assert.equal(specified.departAt, '2026-12-17T11:00:00+09:00');
  assert.deepEqual(busLegs(specified.candidates[0]).map((leg) => leg.waitSource), ['TIMETABLE', 'TIMETABLE']);
});

test('9개 노선에서 시간표 대기로 추천 범위를 넘는 환승은 제외하고 범위 이내 환승은 직통과 함께 반환한다', async () => {
  async function plan(first704) {
    clearGbisCache();
    const routes = lines.map((item) => ({
      ...item,
      upFirstTime: item.routeName === '704' ? first704 : '05:20',
      downFirstTime: '05:20',
      upLastTime: '22:50',
      downLastTime: '22:50',
      peekAlloc: 12,
      nPeekAlloc: 15,
    }));
    const fixture = gbisFixture(routes);
    const deps = {
      ...fixture,
      now: weekday,
      async fetchImpl(url) {
        const response = await fixture.fetchImpl(url);
        if (!new URL(url).pathname.endsWith('/getBusArrivalListv2')) return response;
        const payload = await response.json();
        payload.msgBody.busArrivalList = payload.msgBody.busArrivalList
          .filter((arrival) => arrival.routeName !== '704')
          .map((arrival) => ({ ...arrival, predictTime2: 35, locationNo2: 9 }));
        return Response.json(payload);
      },
    };
    const result = await executeRoutePlan(post({ origin: yatap, destination: migeum }), deps);
    assert.equal(result.statusCode, 200);
    const { data } = JSON.parse(result.body);
    assert.equal(data.serviceStatus, 'AVAILABLE');
    return data.candidates;
  }

  const routeNumbers = (candidates) => candidates.map((candidate) => busLegs(candidate).map((leg) => leg.routeName));
  const later = await plan('05:20');
  assert.deepEqual(routeNumbers(later), [['701']]);
  assert.equal(busLegs(later[0])[0].waitSec, 240);

  const earlier = await plan('05:15');
  assert.deepEqual(routeNumbers(earlier), [['701'], ['703', '704']]);
  assert.deepEqual(busLegs(earlier[1]).map((leg) => leg.waitSource), ['REALTIME', 'TIMETABLE']);
  assert.ok(earlier[1].totalDurationSec > earlier[0].totalDurationSec);
  assert.ok(earlier[1].totalDurationSec <= earlier[0].totalDurationSec * 1.25);
});

test('막차를 놓친 환승은 제외하고 AI에서 가장 빠른 첫차와 심야 택시비를 표시한다', async () => {
  const deps = gbisFixture([line(703, daily), line(704, { ...daily, upLastTime: '22:30' })]);
  const origin = yatap;
  const destination = migeum;
  const closed = JSON.parse((await executeRoutePlan(post({ origin, destination, departAt: '2026-12-16T22:25' }), deps)).body).data;
  assert.equal(closed.serviceStatus, 'OUT_OF_SERVICE');
  assert.deepEqual(closed.candidates, []);
  assert.equal(closed.firstDeparture.boardingAt, '2026-12-17T05:20:00+09:00');
  assert.equal(closed.firstDeparture.routeName, '703');

  const result = JSON.parse((await executeAiAssistant(post({
    query: '오늘 밤 11시 30분에 야탑역에서 미금역까지 알려줘',
  }), deps)).body).data;
  assert.equal(result.departAt, '2026-12-16T23:30:00+09:00');
  assert.equal(result.serviceStatus, 'OUT_OF_SERVICE');
  assert.equal(result.taxiAlternative.isLateNight, true);
  assert.match(result.answerKo, /^현재 시각 기준 운행 중인 버스가 없습니다\. 가장 빠른 첫차는/);
  assert.match(result.answerKo, /심야 30%/);
});

test('지정 시각 정보가 부족한 경로는 확인된 운행 종료나 오류와 구별한다', async () => {
  const deps = gbisFixture([line(705), line(701, daily)]);
  const origin = yatap;
  const destination = pangyo;
  const request = { origin, destination, departAt: '2026-12-16T02:00' };
  const result = JSON.parse((await executeRoutePlan(post(request), deps)).body).data;
  assert.equal(result.serviceStatus, 'SCHEDULE_UNAVAILABLE');
  assert.deepEqual(result.candidates, []);
  assert.equal(result.firstDeparture, null);
  assert.equal(result.taxiAlternative, null);
  const invalid = await executeRoutePlan(post({ ...request, departAt: '02:00' }), deps);
  assert.equal(invalid.statusCode, 400);
  assert.equal(JSON.parse(invalid.body).error.code, 'INVALID_DEPARTURE_TIME');
});

test('공식 GBIS 보완 정보로 실제 서버 경로의 첫차와 배차를 계산한다', async () => {
  const route = line(703);
  const fixture = gbisFixture([route]);
  const deps = {
    ...fixture,
    publicFetchImpl: async (url, init) => {
      assert.equal(new URL(url).hostname, 'www.gbis.go.kr');
      assert.equal(new URLSearchParams(init.body).get('routeId'), route.routeId);
      return Response.json({ success: true, result: { gg: { route: { routeId: route.routeId, ...daily } } } });
    },
  };
  const result = JSON.parse((await executeRoutePlan(post({
    origin: yatap, destination: seohyeon, departAt: '2026-12-16T10:01',
  }), deps)).body).data;
  assert.equal(result.serviceStatus, 'AVAILABLE');
  assert.equal(busLegs(result.candidates[0])[0].waitSource, 'TIMETABLE');
  assert.ok(busLegs(result.candidates[0])[0].waitSec <= 900);
});

test('브라우저 순수 엔진도 지정 시각·도보 후 예보·첫차 전과 막차 뒤를 판별한다', () => {
  const origin = { stationId: 'a', stationName: '출발', stationSeq: 1, position: { lat: 37.4, lng: 127.1 } };
  const destination = { stationId: 'b', stationName: '도착', stationSeq: 2, position: { lat: 37.41, lng: 127.12 } };
  const input = { origin, destination,
    routesCatalog: [{ routeId: 'R', routeName: '60', ...daily, stations: [origin, destination] }],
    arrivalsByStationId: { a: [{ routeId: 'R', firstBus: { rawEtaSec: 122 } }] },
  };
  const [live] = findTransitRoutes({ ...input, nowMs: Date.parse(weekday) });
  assert.equal(live.busFareKrw, 1650);
  assert.equal(busLegs(live)[0].waitSec, 122);
  assert.equal(busLegs(live)[0].waitSource, 'REALTIME');
  const [later] = findTransitRoutes({ ...input, departAt: weekday });
  assert.equal(busLegs(later)[0].waitSec, 300);
  assert.equal(busLegs(later)[0].waitSource, 'TIMETABLE');
  for (const time of ['04:50', '23:30']) {
    assert.deepEqual(findTransitRoutes({ ...input, nowMs: Date.parse('2026-12-16T' + time + '+09:00') }), []);
  }
});

test('공공데이터 한도 소진 시 GBIS 공식 경유 순번과 시간표로 경로를 판정한다', async () => {
  const stops = [yatap, migeum].map((stop, index) => ({
    stationId: stop.stationId, stationNm: stop.stationName, staOrder: index + 1,
    lat: stop.y, lon: stop.x, regionName: '성남',
  }));
  const actual = new Set();
  const routeId = '204000703';
  const deps = {
    apiKey: 'test',
    fetchImpl: async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>22</returnReasonCode><errMsg>limit</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>', { status: 429 }),
    publicFetchImpl: async (_url, init) => {
      const body = new URLSearchParams(init.body);
      const cmd = body.get('cmd');
      actual.add(cmd);
      if (cmd === 'searchBusStationJson') {
        const stop = stops.find(s => s.stationId === body.get('stationId'));
        return Response.json({ success: true, result: { busStationInfo: [{
          routeId, routeName: '703', staOrder: stop.staOrder, routeTypeCd: '13', regionName: '성남', companyName: '성남시내버스',
        }] } });
      }
      if (cmd === 'searchRouteJson') return Response.json({ success: true, result: {
        gg: { routeTypeCd: '13', route: { ...daily, routeId, routeNm: '703', region: '성남', companyName: '성남시내버스' }, up: { list: stops } },
      } });
      throw Error('unexpected request');
    },
  };
  const res = await executeRoutePlan(post({ origin: yatap, destination: migeum, departAt: weekday }), deps);
  assert.equal(res.statusCode, 200, res.body);
  const result = JSON.parse(res.body).data;
  assert.equal(result.serviceStatus, 'AVAILABLE');
  assert.equal(busLegs(result.candidates[0])[0].waitSource, 'TIMETABLE');
  assert.ok(actual.has('searchBusStationJson') && actual.has('searchRouteJson'));
});
