import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMobilityState,
  updateMobility,
  selectRoute,
  handleCardBeep,
  markWalkingAfterBeep,
  remainingStops,
  distanceMeters,
  estimateRideMinutes,
  confirmMobility,
  recordConfirmation,
  matchingVehicleEta,
  normalizeRoute,
} from '../src/engine/mobilityTracker.js';
import { createBeepState, detectBeep, startAudioCardDetector } from '../src/engine/audioCardDetector.js';

const routes = ['60', '241'].map((routeNo) => ({
  id: routeNo,
  routeNo,
  stops: [
    { id: 'a', name: '출발', lat: 37.411, lng: 127.129 },
    { id: 'b', name: '환승', lat: 37.414, lng: 127.129 },
    { id: 'c', name: '도착', lat: 37.417, lng: 127.129 },
  ],
}));
const sample = (lat, speedKmh, time, activity) => ({
  lat,
  lng: 127.129,
  speedKmh,
  timestamp: time,
  accuracy: 10,
  activity,
});
function candidates() {
  let s = createMobilityState();
  for (const p of [
    sample(37.411, 3, 1000, 'WALKING'),
    sample(37.4112, 14, 6000),
    sample(37.4115, 18, 13000),
    sample(37.4119, 20, 21000),
  ])
    s = updateMobility(s, p, routes);
  return s;
}
test('walking, sustained speed and route trajectory return overlapping candidates', () => {
  const s = candidates();
  assert.deepEqual(
    s.candidates.map((r) => r.routeNo),
    ['60', '241'],
  );
  assert.equal(s.candidates[0].signals.walking, true);
  assert.equal(s.candidates[0].signals.trajectory, true);
  assert.equal(s.status, 'candidate');
});
test('speed alone and stale/invalid positions do not imply boarding', () => {
  let s = createMobilityState();
  s = updateMobility(s, sample(37.411, 20, 1000), routes);
  s = updateMobility(s, sample(37.411, 20, 12000), routes);
  s = updateMobility(s, sample(37.411, 20, 22000), routes);
  assert.equal(s.candidates.length, 0);
  assert.equal(updateMobility(s, { lat: 0, lng: 0 }, routes), s);
  assert.equal(updateMobility(s, sample(37.42, 40, 1000), routes), s);
});
test('repeated stop signals, explicit route and remaining stops', () => {
  let s = candidates();
  s = updateMobility(s, sample(37.414, 0, 30000), routes);
  s = updateMobility(s, sample(37.4141, 15, 40000), routes);
  s = updateMobility(s, sample(37.417, 0, 50000), routes);
  assert.ok(s.stopCount >= 2);
  s = selectRoute(s, '60', routes);
  s = { ...s, targetStopId: 'c' };
  assert.equal(remainingStops(s, routes), 0);
});
test('stop, walking, then different matching bus suggests transfer', () => {
  let s = selectRoute(candidates(), '60', routes);
  for (const p of [
    sample(37.414, 0, 30000),
    sample(37.414, 3, 36000, 'WALKING'),
    sample(37.4142, 14, 42000),
    sample(37.4145, 18, 50000),
    sample(37.4148, 20, 58000),
  ])
    s = updateMobility(s, p, routes);
  assert.equal(s.transferDetected, true);
});
test('deviation requires 250m and 30 seconds, then resets on return', () => {
  let s = selectRoute(candidates(), '60', routes);
  const far = (t, accuracy = 10) => ({ lat: 37.411, lng: 127.14, speedKmh: 20, timestamp: t, accuracy });
  s = updateMobility(s, far(30000), routes);
  assert.equal(s.deviated, false);
  s = updateMobility(s, far(61000), routes);
  assert.equal(s.deviated, true);
  s = updateMobility(s, sample(37.414, 20, 70000), routes);
  assert.equal(s.deviated, false);
  s = updateMobility(s, far(80000, 150), routes);
  assert.equal(s.offRouteSince, null);
});
test('planned board/alight approach asks for confirmation', () => {
  let s = updateMobility(createMobilityState(), sample(37.411, 0, 1000), routes, {
    legs: [
      { mode: 'BUS', routeId: '60', boardStation: routes[0].stops[0], alightStation: routes[0].stops[2] },
    ],
  });
  assert.equal(s.prompt.type, 'board');
  s = selectRoute({ ...s, prompt: null }, '60', routes);
  s = updateMobility(s, sample(37.417, 0, 2000), routes, {
    legs: [
      { mode: 'BUS', routeId: '60', boardStation: routes[0].stops[0], alightStation: routes[0].stops[2] },
    ],
  });
  assert.equal(s.prompt.type, 'alight');
});
test('beep sequence requires walking between alight and board', () => {
  let s = selectRoute(candidates(), '60', routes);
  s = handleCardBeep(s);
  assert.equal(s.beepPhase, 'alight');
  assert.equal(handleCardBeep(s).transferDetected, false);
  s = markWalkingAfterBeep(s);
  s = handleCardBeep(s);
  assert.equal(s.transferDetected, true);
});
test('narrow-band peak requires prominence, edge and cooldown', () => {
  const bins = new Float32Array(1024).fill(-90);
  bins[100] = -30;
  let s = createBeepState(),
    result = detectBeep(s, bins, 48000, 2048, 1000);
  assert.equal(result.beep, true);
  result = detectBeep(result.state, bins, 48000, 2048, 1100);
  assert.equal(result.beep, false);
  result = detectBeep(result.state, new Float32Array(1024).fill(-90), 48000, 2048, 1200);
  result = detectBeep(result.state, bins, 48000, 2048, 1300);
  assert.equal(result.beep, false);
});
test('microphone stream is stopped if audio setup fails', async () => {
  let stopped = false;
  const oldNavigator = globalThis.navigator,
    oldWindow = globalThis.window;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => {
                stopped = true;
              },
            },
          ],
        }),
      },
    },
  });
  globalThis.window = {};
  try {
    await assert.rejects(startAudioCardDetector(() => {}));
    assert.equal(stopped, true);
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: oldNavigator });
    globalThis.window = oldWindow;
  }
});
test('distance is finite for valid coordinates', () =>
  assert.ok(distanceMeters(routes[0].stops[0], routes[0].stops[1]) > 300));

test('plan walking and bus coordinates support deviation without a chosen bus', () => {
  const plan = {
    legs: [
      {
        mode: 'WALK',
        coordinates: [
          [127.129, 37.411],
          [127.129, 37.414],
        ],
      },
      {
        mode: 'BUS',
        coordinates: [
          [127.129, 37.414],
          [127.129, 37.417],
        ],
      },
    ],
  };
  let state = createMobilityState();
  state = updateMobility(state, { lat: 37.412, lng: 127.14, timestamp: 1000, accuracy: 10 }, [], plan);
  state = updateMobility(state, { lat: 37.412, lng: 127.14, timestamp: 32000, accuracy: 10 }, [], plan);
  assert.equal(state.deviated, true);
  state = updateMobility(state, { lat: 37.412, lng: 127.129, timestamp: 33000, accuracy: 10 }, [], plan);
  assert.equal(state.deviated, false);
});
test('dismissed planned stop does not repeat on the next sample', () => {
  const plan = {
    legs: [
      { mode: 'BUS', routeId: '60', boardStation: routes[0].stops[0], alightStation: routes[0].stops[2] },
    ],
  };
  let state = updateMobility(createMobilityState(), sample(37.411, 0, 1000), routes, plan);
  assert.equal(state.prompt.type, 'board');
  state = { ...state, prompt: null, dismissedPrompt: 'board:a' };
  state = updateMobility(state, sample(37.411, 0, 2000), routes, plan);
  assert.equal(state.prompt, null);
});

test('ETA follows GPS distance and speed, and combines live seconds', () => {
  let state = selectRoute(candidates(), '60', routes);
  state = { ...state, targetStopId: 'c' };
  const gps = estimateRideMinutes(state, routes);
  const combined = estimateRideMinutes(state, routes, 1200);
  assert.ok(gps > 0);
  assert.ok(combined > gps);
  const faster = { ...state, samples: state.samples.map((sample) => ({ ...sample, speedKmh: 40 })) };
  assert.ok(estimateRideMinutes(faster, routes) <= gps);
  assert.equal(estimateRideMinutes({ ...state, targetStopId: null }, routes), null);
});
test('simple stop without walking never reports a transfer', () => {
  let state = selectRoute(candidates(), '60', routes);
  for (const p of [
    sample(37.414, 0, 30000),
    sample(37.414, 3, 36000),
    sample(37.4142, 14, 42000),
    sample(37.4145, 18, 50000),
    sample(37.4148, 20, 58000),
  ])
    state = updateMobility(state, p, routes);
  assert.equal(state.transferDetected, false);
});

test('a walking sample alone cannot reuse earlier bus speed as a transfer', () => {
  let state = selectRoute(candidates(), '60', routes);
  state = updateMobility(state, sample(37.414, 0, 30000), routes);
  state = updateMobility(state, sample(37.414, 3, 36000, 'WALKING'), routes);
  assert.equal(state.transferDetected, false);
});

test('two planned buses advance through transfer and final alight, including a shared stop', () => {
  const plan = {
    legs: [
      { mode: 'BUS', routeId: '60', boardStation: routes[0].stops[0], alightStation: routes[0].stops[1] },
      { mode: 'WALK' },
      { mode: 'BUS', routeId: '241', boardStation: routes[1].stops[1], alightStation: routes[1].stops[2] },
    ],
  };
  let state = updateMobility(createMobilityState(), sample(37.411, 14, 1000), routes, plan);
  assert.equal(state.prompt.type, 'board');
  state = confirmMobility(state, 'board', routes, plan);
  assert.equal(state.selectedRouteId, '60');
  assert.equal(state.boardStop.id, 'a');
  assert.equal(state.targetStopId, 'b');
  assert.equal(remainingStops(state, routes), 1);
  state = updateMobility(state, sample(37.414, 14, 2000), routes, plan);
  assert.equal(state.prompt.type, 'transfer');
  state = confirmMobility(state, 'transfer', routes, plan);
  assert.equal(state.selectedRouteId, null);
  assert.equal(state.planBusIndex, 1);
  state = updateMobility(state, sample(37.414, 14, 3000), routes, plan);
  assert.equal(state.prompt.type, 'board');
  state = confirmMobility(state, 'board', routes, plan);
  assert.equal(state.selectedRouteId, '241');
  assert.equal(state.targetStopId, 'c');
  assert.equal(remainingStops(state, routes), 1);
  state = updateMobility(state, sample(37.417, 14, 4000), routes, plan);
  assert.equal(state.prompt.type, 'alight');
  state = confirmMobility(state, 'alight', routes, plan);
  state = updateMobility(state, sample(37.417, 0, 5000), routes, plan);
  assert.equal(state.prompt, null);
});

test('ride events are deduplicated within a ride and repeated for later rides', () => {
  let state = selectRoute(candidates(), '60', routes);
  let log = recordConfirmation([], state, 'board', routes, null, 1, 'one');
  state = { ...state, activeTripId: log.activeTripId, targetStopId: 'b' };
  log = recordConfirmation(log.events, state, 'board', routes, null, 2, 'duplicate');
  assert.equal(log.events.length, 1);
  log = recordConfirmation(log.events, state, 'transfer', routes, null, 3, 'unused');
  assert.equal(log.events[0].alightStop, '환승');
  assert.equal(log.events[0].isTransfer, false);
  state = confirmMobility(state, 'transfer', routes);
  state = selectRoute(state, '60', routes);
  log = recordConfirmation(log.events, state, 'board', routes, null, 4, 'two');
  assert.equal(log.events.length, 2);
  assert.equal(log.events[1].isTransfer, true);
  assert.deepEqual(Object.keys(log.events[1]), [
    'id',
    'timestamp',
    'routeNo',
    'boardStop',
    'alightStop',
    'isTransfer',
  ]);
});

test('live ETA matches progress uniquely and ignores an unrelated leading vehicle', () => {
  const arrival = { firstBus: { rawEtaSec: 60, stopsAway: 1 }, secondBus: { rawEtaSec: 240, stopsAway: 4 } };
  assert.equal(matchingVehicleEta(arrival, 4), 240);
  assert.equal(matchingVehicleEta(arrival, 8), null);
  assert.equal(matchingVehicleEta({ firstBus: { rawEtaSec: 30 }, secondBus: { rawEtaSec: 40 } }, 2), null);
  assert.equal(
    matchingVehicleEta(
      { firstBus: { rawEtaSec: 30, stopsAway: 2 }, secondBus: { rawEtaSec: 40, stopsAway: 2 } },
      2,
    ),
    null,
  );
});

test('switching route resets target and stale deviation while same chip preserves ride', () => {
  let state = selectRoute(candidates(), '60', routes);
  state = { ...state, targetStopId: 'c', activeTripId: 'ride', deviated: true };
  assert.equal(selectRoute(state, '60', routes), state);
  state = selectRoute(state, '241', routes);
  assert.equal(state.targetStopId, null);
  assert.equal(state.deviated, false);
  assert.equal(state.activeTripId, null);
});

test('deceleration samples from before stopping cannot start transfer walking', () => {
  let state = selectRoute(candidates(), '60', routes);
  for (const p of [
    sample(37.4135, 3, 22000),
    sample(37.4137, 3, 27000),
    sample(37.4139, 3, 32000),
    sample(37.414, 0, 37000),
  ])
    state = updateMobility(state, p, routes);
  assert.notEqual(state.transferPhase, 'walking');
});

test('mid-segment ETA does not count distance already travelled twice', () => {
  const state = {
    ...createMobilityState(),
    selectedRouteId: '60',
    targetStopId: 'b',
    position: { lat: 37.412, lng: 127.129, speedKmh: 20, timestamp: 1000 },
    samples: [{ speedKmh: 20, timestamp: 1000 }],
  };
  assert.equal(estimateRideMinutes(state, routes), 1);
});

test('nearest target remains one stop away when still distant, and stopped boarding has an estimate', () => {
  const state = {
    ...createMobilityState(),
    selectedRouteId: '60',
    targetStopId: 'b',
    position: { lat: 37.4128, lng: 127.129, speedKmh: 0, timestamp: 1000 },
  };
  assert.equal(remainingStops(state, routes), 1);
  assert.ok(estimateRideMinutes(state, routes) > 0);
});

test('circular route distinguishes visits and advances to the second visit', () => {
  const circular = [{ id: 'loop', routeNo: 'loop', stops: [
    { stationId: 'A', stationSeq: 1, stationName: 'A', lat: 37.411, lng: 127.129 },
    { stationId: 'turn', stationSeq: 2, lat: 37.415, lng: 127.129 },
    { stationId: 'prev', stationSeq: 3, lat: 37.413, lng: 127.131 },
    { stationId: 'A', stationSeq: 4, stationName: 'A', lat: 37.411, lng: 127.129 },
  ] }];
  const route = normalizeRoute(circular[0]);
  assert.notEqual(route.stops[0].id, route.stops[3].id);
  assert.equal(route.stops[3].stationId, 'A');
  assert.equal(route.stops[3].stationSeq, 4);
  assert.deepEqual(normalizeRoute(route).stops, route.stops);
  const plan = { legs: [{ mode: 'BUS', routeId: 'loop',
    boardStation: { stationId: 'A', stationSeq: 1 },
    alightStation: { stationId: 'A', stationSeq: 4 } }] };
  let state = updateMobility(createMobilityState(), sample(37.411, 0, 1000), circular, plan);
  state = confirmMobility(state, 'board', circular, plan);
  assert.equal(state.boardStop.id, route.stops[0].id);
  assert.equal(state.targetStopId, route.stops[3].id);
  state = updateMobility(state, sample(37.411, 10, 2000), circular, plan);
  assert.equal(state.prompt, null);
  state = updateMobility(state, sample(37.415, 10, 3000), circular, plan);
  state = updateMobility(state, { lat: 37.413, lng: 127.131, speedKmh: 10, timestamp: 4000 }, circular, plan);
  assert.equal(remainingStops(state, circular), 1);
  assert.ok(estimateRideMinutes(state, circular) > 0);
  state = updateMobility(state, sample(37.411, 10, 5000), circular, plan);
  assert.equal(state.prompt.type, 'alight');
  assert.equal(state.prompt.stop.stationSeq, 4);
});
