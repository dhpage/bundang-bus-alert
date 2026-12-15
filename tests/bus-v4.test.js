import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDeclutteredBusLayout } from '../src/components/map/mapStyles.js';
import { getStationGuidance, LINKED_ROUTE_8_BADGE_KO } from '../src/services/stationGuidance.js';
import { getStationGuidance as serverGuidance } from '../netlify/functions/_lib/stationGuidance.js';
import { getMockStationArrivals } from '../src/services/mockBundangData.js';
import { executeGbisArrival } from '../netlify/functions/gbis-arrival.js';
import { clearGbisCache } from '../netlify/functions/_lib/gbisClient.js';

const school = '206000121';
const source = '206000273';
const routeId = '241221002';

test('하행 미정차·목련 하차 권장·야탑고교 8번 안내를 서버와 화면에서 일관되게 판별한다', () => {
  for (const getGuide of [getStationGuidance, serverGuidance]) {
    assert.match(getGuide({ stationId: '206000373' }).messageKo, /무정차 통과/);
    assert.equal(getGuide({ stationId: '206000072', stationName: '야탑3치안센터' }), null);
    assert.equal(getGuide({ stationId: source }).recommendedStationId, school);
    assert.equal(getGuide({ stationId: school }).linkedSourceStationId, source);
    assert.equal(getGuide({ stationId: school }).linkedRouteName, '8');
  }
});

function assertLinkedCard(arrivals) {
  const matching = arrivals.filter(a => a.routeId === routeId || a.routeName === '8');
  assert.equal(matching.length, 1);
  const [card] = matching;
  assert.equal(card.stationId, school);
  assert.equal(card.routeName, '8');
  assert.equal(card.isLinkedArrival, true);
  assert.equal(card.linkedStation.sourceStationId, source);
  assert.equal(card.linkedStation.badgeKo, LINKED_ROUTE_8_BADGE_KO);
  assert.match(card.linkedStation.badgeKo, /정차 기준 \(도달 시간 거의 동일\)/);
  return card;
}

test('모의 데이터에서도 야탑고교에 목련 8번이 한 번만 나타나고 원본은 그대로다', () => {
  for (const query of [{ stationId: school }, { stationId: school, routeId }]) {
    assertLinkedCard(getMockStationArrivals(query));
  }
  const [actual] = getMockStationArrivals({ stationId: source, routeId });
  assert.equal(actual.stationId, source);
  assert.ok(!actual.isLinkedArrival);
});

test('GBIS 정류장·노선 조회에서 목련 8번의 도착 초와 순번을 보존하고 단기 캐시를 공유한다', async () => {
  clearGbisCache();
  let sourceRequests = 0;
  const route = { routeId, routeName: '8', companyName: '신도양', regionName: '성남시' };
  const deps = {
    apiKey: 'test',
    fetchImpl: async url => {
      const address = new URL(url);
      const op = address.pathname.split('/').at(-1);
      const atSource = address.searchParams.get('stationId') === source;
      if (atSource && op === 'getBusArrivalListv2') sourceRequests++;
      const via = { ...route, stationId: source, staOrder: 2 };
      const arrival = { ...via, predictTimeSec1: 137, locationNo1: 1, plateNo1: '테스트' };
      const responses = {
        getBusArrivalListv2: { busArrivalList: atSource ? [arrival, arrival] : [] },
        getBusStationViaRouteListv2: { busRouteList: atSource ? [via] : [] },
        getBusStationRouteListv2: { busRouteList: atSource ? [via] : [] },
        getBusRouteInfoItemv2: { busRouteInfoItem: route },
        getBusRouteStationListv2: { busRouteStationList: [
          { stationId: 'first', stationSeq: 1, x: 127.15, y: 37.4 },
          { stationId: source, stationSeq: 2, x: 127.155, y: 37.405 },
          { stationId: 'last', stationSeq: 3, x: 127.16, y: 37.41 },
        ] },
      };
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: responses[op] });
    },
  };
  for (const queryStringParameters of [{ stationId: school }, { stationId: school, routeId }]) {
    const response = await executeGbisArrival({ queryStringParameters }, deps);
    assert.equal(response.statusCode, 200);
    const card = assertLinkedCard(JSON.parse(response.body).data);
    assert.equal(card.firstBus?.rawEtaSec, 137);
    assert.equal(card.linkedStation.sourceStaOrder, 2);
    assert.equal(card.isTerminal || card.isOrigin, false);
  }
  assert.equal(sourceRequests, 1);
  clearGbisCache();
});

const bus = (id, x = 0, y = 0) => ({
  busId: String(id), routeName: '9407', position: { lng: 127 + x / 10000, lat: 37 + y / 10000 },
});
const project = ([lng, lat]) => ({ x: (lng - 127) * 10000, y: (lat - 37) * 10000 });
const getSize = () => ({ width: 130, height: 56 });

test('동일 좌표·역순 좌표·인접 그룹에서 큰 번호 배지 전체와 클릭 영역이 겹치지 않는다', () => {
  for (const buses of [
    Array.from({ length: 36 }, (_, i) => bus(i)),
    [bus('A', 40), bus('B'), bus('C', -15), bus('D', 70, 50), bus('E', 135, 0)],
  ]) {
    const layout = computeDeclutteredBusLayout(buses, { project, getSize });
    assert.equal(layout.length, buses.length);
    assert.equal(new Set(layout.map(b => b.key)).size, buses.length);
    const positions = layout.map(({ coord, dx, dy, bus: vehicle }) => {
      const { x, y } = project(coord);
      assert.deepEqual(coord, [vehicle.position.lng, vehicle.position.lat]);
      return [x + dx, y + dy];
    });
    for (const [i, [x, y]] of positions.entries()) {
      for (const [otherX, otherY] of positions.slice(i + 1)) {
        assert.ok(Math.abs(x - otherX) >= 129.99 || Math.abs(y - otherY) >= 55.99);
      }
    }
    const offsets = items => items.map(({ key, dx, dy }) => [key, dx, dy]).sort();
    const reversed = computeDeclutteredBusLayout([...buses].reverse(), { project, getSize });
    assert.deepEqual(offsets(layout), offsets(reversed));
  }
});

test('줌으로 충분히 떨어지면 원위치로 돌아오며 좌표 없는 버스는 건너뛴다', () => {
  const buses = [bus('A'), bus('B', 16), { busId: 'invalid' }];
  const far = computeDeclutteredBusLayout(buses, { zoom: 10 });
  assert.equal(far.length, 2);
  assert.ok(far.some(item => item.isOffset));
  const close = computeDeclutteredBusLayout(buses, { zoom: 19, project: () => null });
  assert.equal(close.length, 2);
  assert.ok(close.every(item => item.dx === 0 && item.dy === 0));
});
