import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeBus, advanceNavigation, boardBus, createNavigation, navigationBeep, navigationMetrics,
  replaceNavigation, saveNavigationRides,
} from '../src/engine/navigationSession.js';
import { simulationPlan, stepSimulation, transferExercise } from '../src/engine/navigationSimulation.js';
import { EVENTS_KEY, LEDGER_KEY } from '../src/engine/fareLedger.js';
import { applyRoadShapes } from '../src/hooks/useRoadGeometry.js';
import { buildRoutePlanGeoJson } from '../src/components/map/routeOverlay.js';

const stop = (stationId, lng, lat, stationSeq) => ({
  stationId, stationName: stationId + '역', position: { lat, lng }, stationSeq,
});
const a = stop('A', 127.1, 37.4, 1);
const b = stop('B', 127.11, 37.4, 2);
const c = stop('C', 127.12, 37.4, 3);
const d = stop('D', 127.13, 37.4, 4);
const e = stop('E', 127.131, 37.4, 5);
const line = {
  mode: 'BUS', routeName: '60', routeId: '60', boardStation: a, alightStation: c,
  passStations: [b], stopCount: 2, distanceMeters: 1800, rideSec: 300,
  coordinates: [[127.1,37.4], [127.11,37.4], [127.12,37.4]],
};
const second = { ...line, routeName: '50', routeId: '50', boardStation: c, alightStation: d,
  passStations: [], stopCount: 1, coordinates: [[127.12,37.4], [127.13,37.4]] };
const end = { mode: 'WALK', from: d, to: e, distanceMeters: 89, durationSec: 70 };
const plan = { id: 'transfer', origin: a, destination: e, legs: [line, second, end] };
const fix = (p, timestamp, speedKmh = 20, accuracy = 5) => ({
  ...(p.position || p), timestamp, speedKmh, accuracy, activity: speedKmh < 6 ? 'WALKING' : 'IN_VEHICLE',
});

test('수직 거리 판정은 활성 도로만 사용하고 불량 GPS 및 복귀 시 연속 이탈 시계를 초기화한다', () => {
  const detour = [127.105, 37.405];
  const coordinates = [line.coordinates[0], detour, ...line.coordinates.slice(1)];
  const road = applyRoadShapes(plan, new Map([['60', { coordinates, geometrySource: 'gbis_road' }]]));
  const collection = buildRoutePlanGeoJson({ ...road, activeLegIndex: 0 });
  assert.deepEqual(collection.features[0].geometry.coordinates, coordinates);
  assert.equal(collection.features[0].properties.active, true);
  assert.equal(collection.features[1].properties.active, false);
  assert.equal(road.legs[1].geometrySource, 'station_fallback');
  assert.equal(road.legs[2], end);
  let state = boardBus(createNavigation(road, 'ride'), 1);
  const sample = (...args) => { state = advanceNavigation(state, fix(...args)); };
  const bend = { lng: detour[0], lat: detour[1] };
  sample(bend, 1); sample(bend, 32000);
  assert.equal(state.tracker.deviated, false);
  sample(d, 33000); sample(d, 64000, 15, 155);
  assert.equal(state.tracker.deviated, false);
  sample(d, 65000); sample(d, 94999);
  assert.equal(state.tracker.deviated, false);
  sample(d, 95000);
  assert.equal(state.tracker.deviated, true);
  sample(b, 96000);
  assert.equal(state.tracker.deviated, false);
  assert.equal(state.tracker.offRouteSince, null);
});

test('실제 GPS 가속·궤적에 따른 자동 승차, 하차음과 보행 전환, 환승 및 최종 도보', () => {
  let s = createNavigation(plan, 'ride');
  const sample = (...args) => { s = advanceNavigation(s, fix(...args)); };
  sample(a, 1000, 4);
  assert.ok(s.near);
  sample({ lng: 127.1001, lat: 37.4 }, 5000);
  sample({ lng: 127.1005, lat: 37.4 }, 11000);
  sample({ lng: 127.101, lat: 37.4 }, 17000);
  assert.equal(s.phase, 'ride');
  assert.equal(s.rides.length, 1);
  sample(b, 28000);
  assert.equal(navigationMetrics(s, plan).stops, 1);
  s = navigationBeep(s);
  assert.equal(s.tracker.beepPhase, 'alight');
  sample(c, 39000, 3);
  assert.equal(s.phase, 'wait');
  assert.equal(activeBus(s).routeName, '50');
  assert.equal(s.tracker.samples.length, 0);
  s = boardBus(s, 45000);
  sample(d, 56000, 3);
  assert.equal(s.phase, 'walk');
  sample(e, 68000, 4);
  assert.equal(s.phase, 'arrived');
  assert.deepEqual(s.rides.map(r => [r.routeNo, r.boardStop, r.alightStop, r.isTransfer]),
    [['60','A역','C역',false], ['50','C역','D역',true]]);
});

test('겹침 노선 선택 전에는 자동 기록하지 않고 오래된 GPS는 무시한다', () => {
  let s = createNavigation(plan, 'ride');
  const nearby = [{ id: '42', routeNo: '42', stops: [a,b,c], path: line.coordinates }];
  for (let i = 0; i < 3; i++) {
    s = advanceNavigation(s, fix({ lng: 127.1 + 0.0003 * i, lat: 37.4 }, 1 + i * 6000), { nearby });
  }
  assert.equal(s.choices.length, 2);
  assert.equal(s.rides.length, 0);
  assert.equal(advanceNavigation(s, fix(c, 4)), s);
  s = boardBus(s, 20000, s.choices.find(r => r.id === '42'));
  assert.equal(s.rides[0].routeNo, '42');
  assert.equal(boardBus(s, 21000), s);
  const rerouted = replaceNavigation(s, plan, 23000);
  assert.equal(rerouted.rides[0].alightStop, '');
  assert.equal(rerouted.rides[0].alightedAt, 23000);
});

test('직통 경로에서도 모의 이탈·환승 연습 후 명시적 저장만 Wave 3-B에 한 번 반영한다', () => {
  const direct = { id: 'direct', origin: a, destination: c, legs: [line] };
  let s = createNavigation(simulationPlan(direct), 'demo', true);
  const step = () => { s = stepSimulation(s, s.plan, 1234); };
  assert.equal(s.phase, 'walk');
  step(); assert.equal(s.phase, 'wait');
  step(); assert.equal(s.phase, 'ride');
  step(); assert.equal(s.tracker.position.speedKmh, 36);
  step(); assert.equal(s.tracker.deviated, true);
  const exercise = transferExercise(s.plan, s.tracker.position);
  s = replaceNavigation(s, exercise, 1234);
  assert.equal(s.rides.length, 0);
  for (let i = 0; i < 12 && s.phase !== 'arrived'; i++) step();
  assert.equal(s.phase, 'arrived');
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  saveNavigationRides(storage, s.rides);
  saveNavigationRides(storage, s.rides);
  assert.equal(JSON.parse(data.get(EVENTS_KEY)).length, 2);
  const ledger = JSON.parse(data.get(LEDGER_KEY));
  assert.deepEqual(ledger.rows.map(r => r.isTransfer), [false, true]);
  assert.ok(ledger.rows.every(r => r.navigationDemo));
});
