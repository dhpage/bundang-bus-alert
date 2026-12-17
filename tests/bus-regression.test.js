import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeArrivals, normalizeRouteStations, normalizeStationList, shouldExcludeNonStopStation,
} from '../netlify/functions/_lib/normalizers.js';
import { buildGbisUrl, parseRawGbisBody, handleEndpointError } from '../netlify/functions/_lib/gbisClient.js';
import { executeGbisArrival } from '../netlify/functions/gbis-arrival.js';
import { getDisplayStationName, isNonStopStation as hiddenOnMap } from '../src/components/map/mapStyles.js';
import { extractClosestBusesFromArrivals, isNonStopStation as hiddenInSearch } from '../src/services/gbisApi.js';
import { DEFAULT_ROUTE_ID, getMockRouteOverview, getMockStationArrivals } from '../src/services/mockBundangData.js';
import { calculateAdjustedEta, estimateTimetableDispatch } from '../src/engine/index.js';

const fetchedAt = '2026-12-14T10:00:00+09:00';

test('야탑3치안센터 하행만 검색과 지도에서 미정차 표시를 유지한다', () => {
  const stop = { stationName: '야탑3치안센터', x: 127.1491, y: 37.4051 };
  const stations = normalizeStationList([
    { ...stop, stationId: '206000373', mobileNo: ' 07378' },
    { ...stop, stationId: '206000072', stationName: '야탑3치안센터(미정차)' },
    { ...stop, stationId: 'other', stationName: '다른 정류소(미정차)' },
  ]);
  assert.equal(stations.length, 1);
  const [down] = stations;
  assert.equal(down.isNonStopException, true);
  assert.equal(getDisplayStationName(down), '야탑3치안센터 (미정차)');
  for (const hidden of [shouldExcludeNonStopStation, hiddenInSearch, hiddenOnMap]) {
    assert.equal(hidden(down), false);
    assert.equal(hidden({ stationName: '다른 정류소(미정차)' }), true);
  }
});

test('순서가 뒤섞여도 같은 정류장의 첫 방문과 마지막 방문을 구별한다', () => {
  const stations = normalizeRouteStations([
    { stationId: 'B', stationSeq: 12, stationName: '회차', turnYn: 'Y' },
    { stationId: 'A', stationSeq: 14, stationName: '마지막 방문' },
    { stationId: 'A', stationSeq: 10, stationName: '첫 방문' },
    { stationId: 'C', stationSeq: 13, stationName: '회차 직후' },
  ]);
  function flags(stationId, stationSeqHint, staOrder) {
    const [arrival] = normalizeArrivals([{ routeId: 'r', stationId, staOrder }], {
      stationId, stationSeqHint, routeBundle: { stations }, fetchedAt,
    });
    return [arrival.isOrigin, arrival.isTerminal];
  }
  assert.deepEqual(flags('A', 10), [true, false]);
  assert.deepEqual(flags('A', 14), [false, true]);
  assert.deepEqual(flags('A'), [false, false]);
  assert.deepEqual(flags('A', 10, 14), [false, false]);
  assert.deepEqual(flags('C', 13), [false, false]);
  assert.deepEqual(flags('C', 10), [false, false]);
  assert.equal(estimateTimetableDispatch({
    schedule: { staOrder: 13, turnSeq: 12, isOriginSection: true, isOrigin: false },
    nowIso: fetchedAt,
  }).isOrigin, false);
});

test('숨겨진 경유지나 누락된 순번 때문에 중간역을 시점으로 승격하지 않는다', () => {
  const rows = [
    { stationId: 'v', stationSeq: 1, stationName: '가상정류소' },
    { stationId: 'm', stationSeq: 2, stationName: '중간역' },
    { stationId: 't', stationSeq: 3, stationName: '종점' },
  ];
  const visible = normalizeRouteStations(rows).filter((stop) => !shouldExcludeNonStopStation(stop));
  assert.equal(visible[0].isOrigin, false);
  assert.equal(visible.at(-1).isTerminal, true);
  delete rows[0].stationSeq;
  assert.ok(normalizeRouteStations(rows).every((stop) => !stop.isOrigin && !stop.isTerminal));
});

test('다른 정류장의 순번이 누락돼도 일치하는 실시간 도착은 유지한다', async () => {
  const routeId = 'partial-route';
  const stationId = 'mid';
  const responses = {
    // v5.0: uncatalogued IDs are served only when GBIS names a Seongnam carrier.
    getBusRouteInfoItemv2: { busRouteInfoItem: { routeId, routeName: '380', companyName: '성남시내버스' } },
    getBusRouteStationListv2: { busRouteStationList: [
      { stationId: 'start', stationSeq: 1 },
      { stationId, stationSeq: 2 },
      { stationId: 'incomplete' },
    ] },
    getBusArrivalListv2: { busArrivalList: [
      { routeId, stationId, staOrder: 2, predictTimeSec1: 180 },
      { routeId, stationId, staOrder: 5, predictTimeSec1: 320 },
    ] },
  };
  const event = { queryStringParameters: { routeId, stationId, stationSeq: '2' } };
  const result = await executeGbisArrival(event, {
    apiKey: 'test',
    fetchImpl: async (url) => {
      const operation = new URL(url).pathname.split('/').at(-1);
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: responses[operation] });
    },
  });
  const { data, ok } = JSON.parse(result.body);
  assert.equal(ok, true);
  assert.equal(data.length, 1);
  assert.equal(data[0].firstBus?.rawEtaSec, 180);
  assert.equal(data[0].isOrigin || data[0].isTerminal, false);
});

test('다른 순번이 누락된 순환 노선에서도 확인된 방문과 차량 위치를 보존한다', () => {
  const stations = normalizeRouteStations([
    { stationId: 'repeat', stationSeq: 1, x: 127.125, y: 37.38 },
    { stationId: 'unknown', x: 127.125, y: 37.381 },
    { stationId: 'previous', stationSeq: 3, x: 127.125, y: 37.382 },
    { stationId: 'repeat', stationSeq: 4, x: 127.125, y: 37.38 },
  ]);
  const stationsBySeq = new Map(stations.map((station, index) => [station.stationSeq, { station, index }]));
  const routeBundle = { stations, stationsBySeq };
  const item = {
    routeId: 'loop', stationId: 'repeat', staOrder: 4, locationNo1: 3, plateNo1: 'A',
    locationNo2: 1, predictTimeSec2: 180, plateNo2: 'B',
  };
  for (const stationSeqHint of [null, '4']) {
    const [arrival] = normalizeArrivals([item], {
      stationId: item.stationId, stationSeqHint, routeBundle, fetchedAt,
    });
    assert.equal(arrival.staOrder, 4);
    assert.deepEqual([arrival.isOrigin, arrival.isTerminal], [false, false]);
    assert.equal(arrival.secondBus.currentStationId, 'previous');
    const [bus] = extractClosestBusesFromArrivals([arrival]);
    assert.equal(bus?.vehicleNo, 'B');
    assert.equal(bus.position.lat, 37.382);
  }
});

test('남은 정류장 수가 경유 순번을 벗어나면 도착 시간만 유지하고 시점에 차량을 찍지 않는다', () => {
  const stations = normalizeRouteStations(['a', 'b', 'c'].map((stationId, index) => ({
    stationId, stationSeq: index + 1, x: 127.12, y: 37.38 + index * 0.001,
  })));
  for (const slot of [1, 2]) {
    for (const stopsAway of [0, 1, 2, 5]) {
      const [arrival] = normalizeArrivals([{
        routeId: 'r', stationId: 'b', staOrder: 2,
        [`locationNo${slot}`]: stopsAway, [`predictTimeSec${slot}`]: 180,
      }], { stationId: 'b', routeBundle: { stations }, fetchedAt });
      const bus = slot === 1 ? arrival.firstBus : arrival.secondBus;
      assert.deepEqual([arrival.staOrder, arrival.isOrigin, arrival.isTerminal], [2, false, false]);
      assert.equal(bus.rawEtaSec, 180);
      const expected = stations[1 - stopsAway];
      assert.equal(bus.currentStationSeq, expected?.stationSeq ?? null);
      assert.equal(bus.currentStationId, expected?.stationId ?? '');
      assert.equal(bus.position?.lat ?? null, expected?.position.lat ?? null);
      assert.equal(extractClosestBusesFromArrivals([arrival]).length, expected ? 1 : 0);
    }
  }
});

test('두 번째 버스만 도착 정보와 위치를 제공해도 지도에 표시한다', () => {
  const secondBus = { rawEtaSec: 180, position: { lat: 37.385, lng: 127.124 } };
  const [bus] = extractClosestBusesFromArrivals([{
    routeId: '380', status: 'RUNNING', fetchedAt, firstBus: null, secondBus,
  }]);
  assert.equal(bus?.rawEtaSec, 180);
  assert.equal(bus.position.lat, secondBus.position.lat);
});

test('위치가 있는 두 차량 중 유효한 도착 시간의 차량을 선택하고 0초를 보존한다', () => {
  const first = { vehicleNo: 'A', position: { lat: 37.387, lng: 127.123 } };
  const second = { vehicleNo: 'B', rawEtaSec: 180, position: { lat: 37.385, lng: 127.123 } };
  for (const eta of [null, -1, 0, 60]) {
    const firstBus = { ...first, rawEtaSec: eta };
    const [bus] = extractClosestBusesFromArrivals([{
      routeId: '380', status: 'RUNNING', fetchedAt, firstBus, secondBus: second,
    }]);
    const expected = eta == null || eta < 0 ? second : firstBus;
    assert.equal(bus.vehicleNo, expected.vehicleNo);
    assert.equal(bus.rawEtaSec, expected.rawEtaSec);
    assert.equal(bus.position.lat, expected.position.lat);
  }
});

test('380번 모의 데이터의 정류장과 도착 정보가 같은 기종점을 가리킨다', () => {
  const { route, stations } = getMockRouteOverview(DEFAULT_ROUTE_ID);
  assert.equal(String(route.routeName), '380');
  for (const [i, stop] of stations.entries()) {
    const [arrival] = getMockStationArrivals({ ...stop, routeId: route.routeId });
    const expected = [i === 0, i === stations.length - 1];
    assert.deepEqual([stop.isOrigin, stop.isTerminal], expected);
    assert.deepEqual([arrival.isOrigin, arrival.isTerminal], expected);
  }
});

test('신호·교차로·소통·도로·모델을 반영하고 실제 도착 정보가 없으면 예측하지 않는다', () => {
  const input = {
    arrival: { fetchedAt, firstBus: { rawEtaSec: 120, position: { lat: 37.38, lng: 127.12 } } },
    routeGeometry: [[127.12, 37.38], [127.12, 37.385], [127.13, 37.385]],
    stationPosition: { lat: 37.385, lng: 127.13 },
    signals: [{ intersectionId: 'one', position: { lat: 37.381, lng: 127.12 },
      phaseState: 'RED', remainSec: 45, movementDirection: 'S_TO_N', updatedAt: fetchedAt }],
    intersections: [{ intersectionId: 'two', affectsRoute: true, estimatedDelaySec: 12 }],
    traffic: [{ affectsRoute: true, updatedAt: fetchedAt, distanceMeters: 300,
      speedKmh: 12, referenceSpeedKmh: 36 }],
    modelEstimate: { etaSec: 150, grounded: true, confidence: 0.8 },
    roadContext: { speedLimitKmh: 20 },
  };
  const forecast = calculateAdjustedEta(input);
  assert.deepEqual(forecast, calculateAdjustedEta(structuredClone(input)));
  assert.ok(forecast.signalPenaltySec > 0 && forecast.contextPenaltySec > 12);
  assert.ok(forecast.modelDeltaSec > 0 && forecast.roadPenaltySec > 0);
  assert.ok(forecast.routeDistanceMeters > 1300 && forecast.adjustedEtaSec > 120);
  assert.ok(forecast.predictedSpeedKmh > 0 && forecast.predictedSpeedKmh <= 20);
  const simulated = { ...input.signals[0], isSimulated: true };
  assert.equal(calculateAdjustedEta({ ...input, signals: [simulated] }).signalPenaltySec, 0);
  assert.equal(calculateAdjustedEta({ ...input, arrival: null }).adjustedEtaSec, null);
});

test('인증값 단일 인코딩, XML과 JSON 파싱, 오류 응답의 민감 정보 제거', () => {
  const value = 'a+b/c=';
  const url = buildGbisUrl('service', 'operation', {}, value);
  assert.equal(new URL(url).searchParams.get('serviceKey'), value);
  assert.equal(parseRawGbisBody('{"result":"ok"}').result, 'ok');
  assert.equal(parseRawGbisBody('<response><result>ok</result></response>').response.result, 'ok');
  const { body } = handleEndpointError(new Error(url), fetchedAt);
  assert.ok(!body.includes('serviceKey'));
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(), ['data', 'error', 'fetchedAt', 'ok', 'provider']);
});
