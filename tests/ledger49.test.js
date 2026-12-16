import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateLedgerDistance, loadLedgerRoadDistance } from '../src/engine/ledgerDistance.js';
import { emptyLedger, mergeConfirmations, previewRideFare, priceRides, saveRide, updateLedger } from '../src/engine/fareLedger.js';

const board = { id: '206990001', name: '테스트 출발', lat: 37.36, lng: 127.12, direction: '다음 정류장 방면' };
const alight = { id: '206990002', lat: 37.45, lng: 127.12 };
const station = ({ id, lat, lng }, stationSeq) => ({ stationId: id, stationSeq, position: { lat, lng } });
const stops = [station(board, 2), station(alight, 4), station({ id: '206990003', lat: 37.45, lng: 127.16 }, 3)];
const coordinates = [[127.12, 37.35], [127.12, 37.36], [127.16, 37.36],
  [127.16, 37.45], [127.12, 37.45], [127.12, 37.46]];
const route = { routeId: '999000749', routeName: '749' };
const api = {
  searchRoutes: async () => ({ routes: [{ routeId: '999000748', routeName: '749A' }, route] }),
  loadOverview: async id => {
    assert.equal(id, route.routeId);
    return { route, stations: stops };
  },
  loadShape: async id => {
    assert.equal(id, route.routeId);
    return { coordinates, geometrySource: 'gbis_road' };
  },
};

test('선택한 정류장 좌표로 Haversine × 1.25를 즉시 추정하며 잘못된 좌표는 제외한다', () => {
  assert.equal(estimateLedgerDistance(board, alight), 12509);
  assert.equal(estimateLedgerDistance({ id: board.id }, alight), null);
  assert.equal(estimateLedgerDistance(board, { ...alight, lat: 127.12 }), null);
});

test('정확히 일치하는 노선의 전방 정거장을 따라 해당 도로 구간만 합산한다', async () => {
  const meters = await loadLedgerRoadDistance(' 749 ', board, alight, api);
  assert.ok(meters >= 17060 && meters <= 17090, `예상 도로 거리와 다름: ${meters}m`);
  assert.equal(await loadLedgerRoadDistance('749', alight, board, api), null);
  assert.equal(await loadLedgerRoadDistance('749', board, { ...alight, id: '206990009' }, api), null);
});

test('도로 데이터, 정거장 순서, 노선 일치가 불확실하거나 요청이 바뀌면 추정 거리를 유지한다', async () => {
  const without = async modifications => assert.equal(await loadLedgerRoadDistance('749', board, alight, { ...api, ...modifications }), null);
  await without({ loadShape: async () => ({ coordinates, geometrySource: 'station_fallback' }) });
  await without({ loadShape: async () => ({ coordinates: coordinates.slice().reverse(), geometrySource: 'cache' }) });
  await without({ loadOverview: async () => ({ route, stations: [...stops, station(alight, 6)] }) });
  await without({ loadOverview: async () => ({ route, stations: stops.map(stop => ({ ...stop, hasReliableStationSequence: false })) }) });
  await without({ searchRoutes: async () => ({ routes: [route], isFallback: true }) });
  const controller = new AbortController();
  await without({ signal: controller.signal, loadShape: async () => {
    controller.abort();
    return { coordinates, geometrySource: 'gbis_road' };
  } });
});

test('성인 시내 10km 및 5km 단위 경계, 환승 합산, 직접 입력한 요금을 적용한다', () => {
  const ride = (routeNo, distanceMeters, offset = 0, isTransfer = false) => ({
    routeNo, distanceMeters, rider: 'adult', routeType: 'REGULAR',
    timestamp: Date.parse('2026-12-17T10:00:00+09:00') + offset * 60000, isTransfer,
  });
  assert.deepEqual(priceRides([10000, 10001, 15000, 15001].map(meters => ride('749', meters)))
    .map(row => row.amount), [1650, 1750, 1750, 1850]);
  const chained = priceRides([ride('749', 9000), ride('750', 2000, 10, true),
    { ...ride('751', 4100, 20, true), amount: 250 }]);
  assert.deepEqual(chained.map(row => [row.estimate, row.amount]), [[1650, 1650], [100, 100], [100, 250]]);
});

test('자동 수집 승차 기록의 사용자 지정 정류장과 거리가 후속 하차 이벤트로 덮어쓰이지 않는다', () => {
  const initial = { id: 'a', routeNo: '749', timestamp: Date.now(), boardStop: board.name, alightStop: alight.id };
  const ledger = mergeConfirmations(emptyLedger(), [initial]);
  const edited = saveRide(ledger, { id: 'a', boardStation: board, alightStation: alight,
    distanceMeters: 17081, distanceSource: 'road' });
  const [stored] = mergeConfirmations(edited, [{ ...initial, alightedAt: initial.timestamp + 10000,
    alightStop: '기기 감지 정류장', distanceMeters: 8900 }]).rows;
  assert.deepEqual([stored.boardStation, stored.alightStation, stored.alightStop], [board, alight, alight.id]);
  assert.deepEqual([stored.distanceMeters, stored.distanceSource, stored.alightedAt], [17081, 'road', initial.timestamp + 10000]);
});

test('승·하차 정류장을 검색해 선택한 기록은 노선 없이 저장하며 빈 기록은 거부한다', () => {
  const departure = { id: 'a', name: '출발' }, arrival = { id: 'b', name: '도착' };
  const item = {
    id: 'a', timestamp: Date.now(), routeNo: '', boardStation: departure, alightStation: arrival,
    boardStop: departure.name, alightStop: arrival.name, distanceMeters: 13000,
  };
  const store = new Map();
  const storage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
  updateLedger(storage, ledger => saveRide(ledger, item));
  assert.deepEqual(updateLedger(storage).rows, [item]);
  assert.throws(() => saveRide(emptyLedger(), { ...item, alightStation: null }));
  assert.throws(() => saveRide(emptyLedger(), { ...item, alightStop: '' }));
  assert.throws(() => saveRide(emptyLedger(), { id: 'invalid', timestamp: item.timestamp, routeNo: '   ' }));
});

test('미리보기는 동일한 기록을 수정하며 노선 미입력 환승 거리와 직접 입력 요금을 적용한다', () => {
  const timestamp = Date.parse('2026-12-17T10:00:00+09:00');
  const first = { id: 'a', timestamp, routeNo: '749', distanceMeters: 9000, rider: 'adult' };
  const second = {
    id: 'b', timestamp: timestamp + 300000, routeNo: '', distanceMeters: 7000, rider: 'adult', isTransfer: true,
    boardStop: '승차', boardStation: { id: 'a', name: '승차' }, alightStop: '하차', alightStation: { id: 'b', name: '하차' },
  };
  const ledger = saveRide(emptyLedger(), first);
  assert.equal(previewRideFare(ledger, second).amount, 200);
  const saved = saveRide(ledger, second);
  assert.equal(previewRideFare(saved, { ...second, distanceMeters: 2000 }).amount, 100);
  const manual = previewRideFare(saved, { ...second, amount: 250 });
  assert.deepEqual([manual.estimate, manual.amount], [200, 250]);
  assert.equal(previewRideFare(saved, { ...second, boardStation: null }), null);
});
