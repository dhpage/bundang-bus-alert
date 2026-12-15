import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeArrivals, normalizeRouteStations, normalizeStationList,
} from '../netlify/functions/_lib/normalizers.js';
import { executeGbisStation } from '../netlify/functions/gbis-station.js';
import { buildSimulatedSignals } from '../netlify/functions/traffic-signals.js';
import { BUNDANG_INTERSECTIONS, correctIntersectionPosition } from '../src/services/intersectionData.js';
import { representativeDirectionLabel } from '../src/services/directionLabels.js';
import { getMockTrafficSignals } from '../src/services/mockBundangData.js';
import { isNonStopStation } from '../src/services/gbisApi.js';
import { getStationDisplayLabel } from '../src/components/map/mapStyles.js';
import { parseSearchQuery, suggestSearchCorrections } from '../src/engine/search.js';
import { getArrivalWatchKey } from '../src/engine/index.js';
import { addSearchHistoryItem, loadSearchHistory } from '../src/services/searchHistory.js';

const stops = [
  { stationSeq: 1, stationId: 'garage', stationName: '차고지 (미정차)' },
  { stationSeq: 2, stationId: 'gate', stationName: '출입구[미정차]' },
  { stationSeq: 3, stationId: 'a', stationName: '첫 정차장' },
  { stationSeq: 4, stationId: 'pass', stationName: '통과 (미정차)' },
  { stationSeq: 5, stationId: 'b', stationName: '두 번째 정차장' },
  { stationSeq: 6, stationId: 'a', stationName: '다시 방문' },
];

function arrivalAt(stations, stationId, staOrder) {
  return normalizeArrivals([{ routeId: 'ring', stationId, staOrder }], {
    stationId, routeBundle: { stations },
  })[0];
}

test('이름에 표시가 없는 미정차도 검색·노선·도착 방면에서 제외하고 야탑3 하행은 보존한다', () => {
  const pass = { ...stops[3], stationName: '통과지점', isNonStop: true, x: 127.12, y: 37.4 };
  assert.equal(isNonStopStation(pass), true);
  assert.equal(isNonStopStation({ ...pass, isNonStopException: true }), false);
  assert.deepEqual(normalizeStationList([pass]), []);
  const stations = normalizeRouteStations([
    ...stops.slice(0, 2), { ...stops[2], nextStationName: pass.stationName }, pass, ...stops.slice(4),
  ]);
  assert.equal(stations[2].nextStationName, '두 번째 정차장');
  const [arrival] = normalizeArrivals([{
    stationId: 'a', routeId: 'ring', staOrder: 3, nextStationNm: pass.stationName,
  }], { stationId: 'a', routeBundle: { stations } });
  assert.equal(arrival.nextStationName, '두 번째 정차장');
  const [withoutRoute] = normalizeArrivals([{
    stationId: 'a', routeId: 'ring', nextStationNm: '야탑역',
  }], { stationId: 'a' });
  assert.equal(withoutRoute.directionLabel, '야탑역 방면');
});

test('시작 구간의 연속 미정차를 건너뛰고 첫 실제 방문만 시간표 시점으로 승격한다', () => {
  const stations = normalizeRouteStations([...stops].reverse());
  assert.deepEqual(stations.filter(s => s.isOrigin).map(s => s.stationSeq), [3]);
  const first = arrivalAt(stations, 'a', 3);
  assert.equal(first.isOrigin, true);
  assert.equal(first.schedule.isOrigin, true);
  assert.equal(first.schedule.firstStationSeq, 3);
  assert.equal(first.schedule.originStationName, '첫 정차장');
  assert.equal(first.status, 'WAITING_AT_GARAGE');
  assert.equal(first.nextStationName, '두 번째 정차장');
  assert.equal(first.directionLabel, '두 번째 정차장 방면');
  assert.equal(arrivalAt(stations, 'b', 5).isOrigin, false);
  const last = arrivalAt(stations, 'a', 6);
  assert.notEqual(getArrivalWatchKey(first), getArrivalWatchKey(last));
  assert.equal(getArrivalWatchKey(first), getArrivalWatchKey({ ...first, staOrder: null }));
  assert.equal(last.isTerminal, true);
  assert.equal(last.isOrigin, false);
  assert.equal(last.nextStationName, '');
  const ambiguous = arrivalAt(stations, 'a');
  assert.equal(ambiguous.isOrigin, false);
  assert.equal(ambiguous.nextStationName, '');
});

test('최근 검색 재선택은 정류장 방면과 자연어로 찾은 노선의 방문 순번을 보존한다', t => {
  const previous = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  addSearchHistoryItem({ type: 'station', stationId: 'a', stationName: '야탑역',
    nextStationName: '이매역', directionLabel: '서현역 방면' });
  addSearchHistoryItem({ type: 'route', routeId: 'ring', stationId: 'a', staOrder: 6 });
  const [route, station] = loadSearchHistory();
  assert.equal(route.stationId, 'a');
  assert.equal(Number(route.staOrder), 6);
  assert.equal(station.nextStationName, '이매역');
  assert.equal(station.directionLabel, '서현역 방면');
});

test('야탑3 하행은 표시만 유지하고 불명확한 순번이나 전체 미정차에는 시점을 만들지 않는다', () => {
  const yatap = { stationId: '206000373', stationName: '야탑3치안센터', stationSeq: 1 };
  const [pass, gate, first] = normalizeRouteStations([yatap, ...stops.slice(1)]);
  assert.match(pass.stationName, /미정차/);
  assert.equal(pass.isOrigin, false);
  assert.equal(gate.isOrigin, false);
  assert.equal(first.isOrigin, true);
  const marked = normalizeRouteStations([{ ...stops[0], stationName: '차고지', isNonStop: true }, ...stops.slice(2)]);
  assert.equal(marked[0].isOrigin, false);
  assert.equal(marked[1].isOrigin, true);
  assert.equal(normalizeRouteStations([yatap, ...stops.slice(2)])[1].isOrigin, true);
  for (const rows of [
    stops.slice(0, 2), [...stops, { stationId: 'unknown' }],
    [...stops, { stationId: 'duplicate', stationSeq: 3 }],
  ]) assert.ok(normalizeRouteStations(rows).every(s => !s.isOrigin));
});

test('양방향 정류장의 다음 정차 정보가 있어도 지도 라벨은 이름만 표시한다', () => {
  const base = { stationName: '상가', x: 127.13, y: 37.4 };
  const [north, south, unknown] = normalizeStationList([
    { ...base, stationId: 'north', nextStationNm: '야탑역' },
    { ...base, stationId: 'south', directionName: '서현역 방면' },
    { ...base, stationId: 'unknown' },
  ]);
  assert.equal(north.nextStationName, '야탑역');
  assert.equal(getStationDisplayLabel(north), '상가');
  assert.equal(getStationDisplayLabel(south), '상가');
  assert.equal(getStationDisplayLabel(unknown), '상가');
  assert.equal(getStationDisplayLabel({ ...north, nextStationName: '야탑역 방면' }), getStationDisplayLabel(north));
});

test('GBIS 검색과 주변 응답은 경유 목록으로 다음 정류장을 보완하고 경유 근거가 없으면 종점을 방면으로 사용하지 않는다', async () => {
  const base = { stationName: '시청', regionName: '성남', x: 127.13, y: 37.4 };
  const stationRows = ['206099001', '206099002'].map(stationId => ({ ...base, stationId }));
  const deps = {
    apiKey: 'test',
    fetchImpl: async input => {
      const url = new URL(input);
      const op = url.pathname.split('/').at(-1);
      const many = url.searchParams.get('stationId') === '206099002';
      const routes = (many ? ['정자역', '정자역', '수내역', '판교역'] : ['종점'])
        .map((routeDestName, i) => ({ routeId: 'dir-' + i, routeDestName, staOrder: 1 }));
      const body = {
        getBusStationListv2: { busStationList: stationRows },
        getBusStationAroundListv2: { busStationAroundList: stationRows },
        getBusStationViaRouteListv2: { busRouteList: routes },
        getBusRouteInfoItemv2: { busRouteInfoItem: { routeId: 'dir-0', routeName: '333' } },
        getBusRouteStationListv2: { busRouteStationList: [
          { ...stationRows[0], stationSeq: 1 },
          { ...base, stationId: '206099003', stationSeq: 2, stationName: '야탑역' },
        ] },
      };
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: body[op] });
    },
  };
  for (const queryStringParameters of [{ keyword: '시청' }, { lat: '37.4', lng: '127.13' }]) {
    const response = await executeGbisStation({ queryStringParameters }, deps);
    const [one, many] = JSON.parse(response.body).data.stations;
    assert.equal(one.nextStationName, '야탑역');
    assert.equal(many.nextStationName, '');
    assert.equal(many.directionLabel, '');
  }
});

test('자연어를 목적지, 노선 번호, 주변, 버스 유형으로 분리한다', () => {
  assert.equal(parseSearchQuery('야탑역.종합버스터미널(광역버스)').isNatural, false);
  for (const [q, place, routeNumber, routeType, nearby] of [
    ['야탑역 가는 버스', '야탑역', '', '', false],
    ['야탑역.종합버스터미널 가는 버스', '야탑역.종합버스터미널', '', '', false],
    ['미금역 380번', '미금역', '380', '', false],
    ['서현역 근처 정류장', '서현역', '', '', true],
    ['판교 가는 광역버스', '판교', '', 'WIDE', false],
    ['목련마을 가는 버스', '목련마을', '', '', false],
  ]) {
    const parsed = parseSearchQuery(q);
    assert.deepEqual([parsed.place, parsed.routeNumber, parsed.routeType, parsed.isNearby, parsed.isNatural],
      [place, routeNumber, routeType, nearby, true]);
  }
});

test('자모·받침·공백·약칭·노선 오타 후보를 제안하고 정상 접두어에는 개입하지 않는다', () => {
  const names = ['야탑역', '야탑역', '미금역', '서현고등학교', '야탑고교.예비군훈련장', '380'];
  for (const [input, expected] of [
    ['야탑여', '야탑역'], ['미금여', '미금역'], ['야 탑역', '야탑역'],
    ['서현고교', '서현고등학교'], ['38O', '380'],
  ]) assert.equal(suggestSearchCorrections(input, names)[0], expected);
  assert.deepEqual(suggestSearchCorrections('야탑고교', names), []);
  assert.deepEqual(suggestSearchCorrections('전혀다른지역', names), []);
});

test('교차로 114곳의 서버와 로컬 좌표는 일치하며 야탑역·미금역 도로 교차점에 놓인다', () => {
  const server = buildSimulatedSignals(BUNDANG_INTERSECTIONS);
  const local = getMockTrafficSignals();
  const pairs = signals => signals.map(s => [s.intersectionId, s.position]);
  assert.equal(new Set(server.map(s => s.intersectionId)).size, 114);
  assert.equal(new Set(server.map(s => JSON.stringify(s.position))).size, 114);
  assert.ok([...server, ...local].every(s => s.isSimulated));
  assert.deepEqual(pairs(server), pairs(local));
  const anchors = new Map(pairs(server));
  assert.deepEqual(anchors.get('41135-008'), { lat: 37.4098718, lng: 127.1287492 });
  assert.deepEqual(anchors.get('41135-012'), { lat: 37.3500297, lng: 127.1089195 });
});

test('실측 위치는 ID 또는 유일한 명칭이 일치하고 40m 이내일 때만 교점으로 보정한다', () => {
  const { id, name, lat, lng } = BUNDANG_INTERSECTIONS[0];
  const position = { lat: lat + 0.0001, lng };
  const far = { lat: lat + 0.001, lng };
  assert.deepEqual(correctIntersectionPosition({ intersectionId: id, position }), { lat, lng });
  assert.deepEqual(correctIntersectionPosition({ intersectionName: name, position }), { lat, lng });
  assert.deepEqual(correctIntersectionPosition({ intersectionId: 'other', intersectionName: name, position }), position);
  assert.deepEqual(correctIntersectionPosition({ intersectionId: id, position: far }), far);
  assert.deepEqual(correctIntersectionPosition({ position }), position);
});

test('차고지대기(미정차)·배차대기·가상정류소(경유) 등 비정상 방면은 검색·도착·지도 라벨에서 제외한다', () => {
  assert.equal(
    representativeDirectionLabel(['차고지대기(미정차)', '배차대기(미정차)', '가상정류소(경유)', '야탑역', '서현역']),
    '서현역 방면'
  );
  assert.equal(representativeDirectionLabel(['차고지대기(미정차)', '운행대기']), '');

  const [garagedStation] = normalizeStationList([
    {
      stationId: '206099901',
      stationName: '야탑역.종합버스터미널',
      x: 127.1287,
      y: 37.4112,
      routeDestName: '차고지대기(미정차)',
      nextStationNm: '가상정류소(경유)',
    },
  ]);
  assert.equal(garagedStation.nextStationName, '');
  assert.equal(garagedStation.directionLabel, '');
  assert.equal(getStationDisplayLabel(garagedStation), '야탑역.종합버스터미널');

  const routeStations = normalizeRouteStations(stops);
  const [garagedArrival] = normalizeArrivals(
    [
      {
        routeId: 'ring',
        stationId: 'a',
        staOrder: 3,
        arrivalItem: {
          routeId: 'ring',
          stationId: 'a',
          staOrder: 3,
          routeDestName: '차고지대기(미정차)',
          nextStationNm: '차고지 (미정차)',
        },
        viaItem: {
          routeId: 'ring',
          routeDestName: '배차대기(미정차)',
        },
      },
    ],
    { stationId: 'a', routeBundle: { stations: routeStations } }
  );
  assert.equal(garagedArrival.nextStationName, '두 번째 정차장');
  assert.equal(garagedArrival.directionLabel, '두 번째 정차장 방면');
});
