import test from 'node:test';
import assert from 'node:assert/strict';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';
import { normalizeArrivals, normalizeRouteStations } from '../netlify/functions/_lib/normalizers.js';
import { executeRoutePlan } from '../netlify/functions/route-plan.js';
import { executeAiAssistant } from '../netlify/functions/ai-assistant.js';
import { planTransitRoute } from '../src/services/routeFinderApi.js';
import { representativeDirectionFromRoutes } from '../src/services/directionLabels.js';
import { gbisFixture, lines, yatap, migeum, firstStops, originRoutes } from './gbis-fixture.js';

test.beforeEach(clearGbisCache);

test('북향 정류장 직진·우회전·좌회전·유턴 순위와 각도, 빈도, 미정차 건너뛰기', () => {
  const point = (stationId, lng, lat) => ({
    stationId, stationName: stationId, position: { lat: 37 + lat / 1000, lng: 127 + lng / 1000 },
  });
  const path = (name, dx, dy) => [
    point('이전', 0, -1), point('현재', 0, 0), point('차고지대기(미정차)', 1, 1), point(name, dx, dy),
  ].map((s, i) => ({ ...s, stationSeq: i + 1 }));
  const u = path('유턴', 0, -1), left = path('왼쪽', -1, 0), right = path('오른쪽', 1, 0);
  const north = path('정북', 0, 1), ne = path('북동', .5, 1), more = path('최빈', 0, 1);
  const pick = (...routes) => representativeDirectionFromRoutes(routes, '현재');
  assert.equal(pick(u), '유턴 방향');
  assert.equal(pick(u, left), '왼쪽 방향');
  assert.equal(pick(left, left, right, u), '오른쪽 방향');
  assert.equal(pick(right, left, ne, u), '북동 방향');
  assert.equal(pick(ne, ne, north), '정북 방향');
  assert.equal(pick(north, more, more), '최빈 방향');
  assert.equal(pick(north.slice(0, 3)), '');
});

for (const route of originRoutes) {
  test(route.routeName + '번 GBIS 경유 순번 2 선경아파트를 실질 시점으로 판정한다', () => {
    for (const prefix of [firstStops.slice(0, 1), [
      { ...firstStops[0], stationName: '차고지 대기' },
      { stationId: 'pass', stationName: '미정차' },
    ]]) {
      const rows = [...prefix, ...firstStops.slice(1)].map((s, i) => ({ ...s, stationSeq: i + 1 }));
      const stations = normalizeRouteStations(rows.reverse());
      assert.deepEqual(stations.filter(s => s.isOrigin).map(s => s.stationId), ['206000167']);
      for (const staOrder of [undefined, 1, prefix.length + 1]) {
        const [a] = normalizeArrivals([{ ...route, stationId: '206000167', staOrder }], {
          stationId: '206000167', routeBundle: { stations, routeInfo: route },
        });
        assert.equal(a.isOrigin, true);
        assert.equal(a.schedule.isOrigin, true);
        assert.equal(a.schedule.firstStationSeq, prefix.length + 1);
        assert.equal(a.nextStationName, '테크노파크.아파트동');
      }
    }
  });
}

const post = body => ({ httpMethod: 'POST', body: JSON.stringify(body) });
const planRequest = post({ origin: yatap, destination: migeum });

test('경유 순번으로 양 방향을 구별하고 실제 정차하는 정류장에서만 환승한다', async () => {
  const result = await executeRoutePlan(planRequest, gbisFixture());
  assert.equal(result.statusCode, 200, result.body);
  const candidates = JSON.parse(result.body).data.candidates;
  const signatures = candidates.map(c => {
    const bus = c.legs.filter(l => l.mode === 'BUS');
    assert.equal(bus[0].boardStation.stationId, yatap.stationId);
    assert.equal(bus.at(-1).alightStation.stationId, migeum.stationId);
    for (const l of bus) {
      assert.ok(l.boardStation.stationSeq < l.alightStation.stationSeq);
      const stops = lines.find(r => r.routeId === l.routeId).stops;
      for (const s of [l.boardStation, l.alightStation]) {
        assert.equal(stops.find(t => t.stationSeq === s.stationSeq).stationId, s.stationId);
        assert.doesNotMatch(s.stationName, /미정차/);
      }
    }
    return bus.map(l => l.routeName).join('/');
  });
  assert.deepEqual(signatures.sort(), ['701', '703/704']);
  const reverse = await executeRoutePlan(post({ origin: migeum, destination: yatap }), gbisFixture());
  const back = JSON.parse(reverse.body).data.candidates;
  assert.ok(back.some(c => c.summaryKo.includes('702번')));
  assert.ok(back.every(c => !c.summaryKo.includes('701번')));
});

test('API 한도 초과, 구버전 폴백 응답, 변조된 AI 컨텍스트는 노선 근거가 될 수 없다', async t => {
  const deps = { apiKey: 'test', geminiApiKey: '', fetchImpl: async () => new Response('', { status: 429 }) };
  const result = await executeRoutePlan(planRequest, deps);
  assert.equal(JSON.parse(result.body).ok, false);
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: true, data: { isFallback: true, candidates: [{ summaryKo: '9999번' }] },
  }));
  const plan = await planTransitRoute({ origin: yatap, destination: migeum });
  assert.deepEqual(plan.candidates, []);
  assert.match(plan.reason, /확인|검증/);
  const fake = { routeId: 'fiction', routeName: '9999', summaryKo: '9999번', firstBus: { rawEtaSec: 10 } };
  const context = { selectedStation: yatap, route: fake, arrivals: [fake], routeCandidates: [fake], activeRoutePlan: fake };
  const ai = await executeAiAssistant(post({ query: '야탑역에서 미금역까지 9999번 추천해 줘', context }), deps);
  assert.equal(ai.statusCode, 200);
  assert.doesNotMatch(ai.body, /9999|fiction/);
  assert.match(JSON.parse(ai.body).data.answerKo, /확인|검증/);
});
