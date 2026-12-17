import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNavigation, advanceNavigation, manualNavigationStep, navigationMetrics, confirmedRides,
  previewNavigationRides, saveNavigationRides, navigationRider,
} from '../src/engine/navigationSession.js';
import { LEDGER_KEY, EVENTS_KEY, emptyLedger, priceRides } from '../src/engine/fareLedger.js';
import { createNavigationChime, createMobilityBridge } from '../src/native/mobilityBridge.js';

const stop = (name, lng, lat = 37.4) => ({ stationId: name, stationName: name, position: { lng, lat } });
const a = stop('출발역', 127.1);
const b = stop('환승역', 127.11);
const c = stop('건너편', 127.11, 37.401);
const d = stop('도착역', 127.31, 37.401);
const walk = (from, to) => ({ mode: 'WALK', from, to });
const bus = (routeName, boardStation, alightStation) => ({
  mode: 'BUS', routeName, routeId: routeName, boardStation, alightStation, rideSec: 300,
});
const plan = { legs: [walk(stop('집', 127.099), a), bus('60', a, b), walk(b, c),
  bus('61', c, d), walk(d, stop('학교', 127.311, 37.401))] };
function trip(candidate = plan, rider = 'adult') {
  let state = createNavigation(candidate, 'nav', rider);
  let now = 100000;
  return {
    get state() { return state; },
    fix(stop, speedKmh = 0, extra = {}, elapsed = 5000) {
      now += elapsed;
      state = advanceNavigation(state, { ...stop.position, accuracy: 5, speedKmh,
        timestamp: now, activity: speedKmh < 6 ? 'WALKING' : 'IN_VEHICLE', ...extra }, { now });
      return state.phase;
    },
    next(delay = 0) {
      const result = manualNavigationStep(state, { now: now + delay });
      state = result.state;
      return result.error;
    },
    rides: () => confirmedRides(state, now),
  };
}

test('수동 단계는 GPS 누락·오래된 위치·저정밀·미도달에서 유지하고 승차 전에 기록하지 않는다', () => {
  const n = trip();
  assert.match(n.next(), /GPS/);
  n.fix(b);
  assert.match(n.next(), /아직 다음 단계 위치에 도달하지 않았습니다 \(출발역 정류장까지 약 \d+m 남음\)/);
  n.fix(a, 0, { accuracy: 120 });
  assert.match(n.next(), /정확도/);
  n.fix(a, 0, { timestamp: 200000 });
  assert.match(n.next(), /최신/);
  n.fix(a);
  assert.match(n.next(20001), /최신/);
  assert.equal(n.state.phase, 'walk');
  assert.equal(n.next(), undefined);
  assert.equal(n.state.phase, 'wait');
  assert.deepEqual(n.rides(), []);
  n.fix(b);
  assert.match(n.next(), /출발역/);
  assert.deepEqual(n.rides(), []);
});

test('정차·보행과 방향을 확인해 최초 도보, 대기, 탑승, 환승 도보, 재탑승, 하차, 최종 도보를 자동 전환한다', () => {
  const n = trip();
  for (const [start, end] of [[a, b], [c, d]]) {
    assert.equal(n.fix(start, 3), 'walk');
    assert.equal(n.fix(start, 3), 'wait');
    for (const i of [1, 2, 3]) {
      const { lng, lat } = start.position;
      n.fix(stop('경유', lng + i * 0.0004, lat), 22, { heading: 90 });
    }
    assert.equal(n.state.phase, 'ride');
    assert.equal(navigationMetrics(n.state, plan).stops, 1);
    assert.equal(n.fix(end, 30), 'ride');
    assert.equal(n.fix(end), 'ride');
    assert.equal(n.fix(end, 0, { accuracy: 95 }), 'ride');
    assert.equal(n.fix(end), 'ride');
    assert.equal(n.fix(end, 0, {}, 8000), 'walk');
  }
  const dest = plan.legs.at(-1).to;
  n.fix(dest, 4);
  assert.equal(n.fix(dest, 4), 'arrived');
  assert.deepEqual(n.rides().map(r => r.isTransfer), [false, true]);
});

test('역방향·도로 이탈·제자리 속도 오류는 승차로 확정하지 않는다', () => {
  for (const [dx, dy, heading] of [[0.0004, 0, 270], [-0.0004, 0, null], [0.0003, 0.001, 90], [0, 0, 90]]) {
    const n = trip({ legs: [bus('60', a, b)] });
    n.fix(a);
    for (const i of [1, 2, 3]) n.fix(stop('경유', 127.1 + dx * i, 37.4 + dy * i), 22, { heading });
    assert.equal(n.state.phase, 'wait');
    assert.deepEqual(n.rides(), []);
  }
});

test('중도 종료는 실제 탑승한 도로 길이만 반영하고 미리보기와 저장된 환승 요금이 같다', () => {
  for (const [rider, first, extra] of [['adult', 1650, 100], ['youth', 1160, 70]]) {
    const n = trip(plan, rider);
    for (const visit of [a, a, b, c, c]) {
      n.fix(visit, 3);
      assert.equal(n.next(), undefined);
    }
    n.fix(stop('중간', 127.23, 37.401), 40, { heading: 90 }, 900000);
    assert.match(n.next(), /도착역/);
    const partial = n.rides().at(-1);
    assert.ok(partial.distanceMeters > 10500 && partial.distanceMeters < 10700);
    assert.equal(partial.alightStop, '');
    n.fix(stop('이탈', 127.28, 37.41), 15);
    assert.deepEqual(n.rides().at(-1), partial);
    const data = new Map([[LEDGER_KEY, JSON.stringify(emptyLedger())]]);
    const storage = { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v) };
    const preview = previewNavigationRides(storage, n.rides());
    assert.equal(data.has(EVENTS_KEY), false);
    assert.equal(navigationRider(storage, rider), rider);
    assert.deepEqual(preview.map(r => r.amount), [first, extra]);
    saveNavigationRides(storage, n.rides());
    assert.deepEqual(priceRides(JSON.parse(data.get(LEDGER_KEY)).rows), preview);
    assert.equal(data.get(EVENTS_KEY).includes('"lat"'), false);
  }
});

test('알림 권한 없이도 진동과 소리를 시도하고 오디오 수명을 정리한다', async () => {
  const calls = [];
  const environment = {
    navigator: { vibrate: () => calls.push('vibrate') },
    AudioContext: class {
      createOscillator() {
        return { frequency: { setValueAtTime() {} }, connect() {}, start() { calls.push('play'); }, stop() {} };
      }
      createGain() {
        return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
      }
      async close() { calls.push('close'); }
    },
  };
  const chime = createNavigationChime(environment);
  chime.play();
  chime.dispose();
  chime.dispose();
  assert.deepEqual(calls, ['vibrate', 'play', 'close']);
  const bridge = createMobilityBridge({ capacitor: { isNativePlatform: () => false }, environment });
  assert.equal(await bridge.notifyMobility({ title: '안내', body: '하차' }), false);
});
