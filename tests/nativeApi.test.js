import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { isAllowedOrigin } from '../netlify/functions/_lib/cors.js';
import { gbisFixture, yatap, migeum, lines } from './gbis-fixture.js';
import { createMemoryFeedbackStore } from '../netlify/functions/_lib/feedbackStore.js';
import { createMobilityBridge } from '../src/native/mobilityBridge.js';
import * as station from '../netlify/functions/gbis-station.js';
import * as arrival from '../netlify/functions/gbis-arrival.js';
import * as route from '../netlify/functions/gbis-route.js';
import * as location from '../netlify/functions/gbis-location.js';
import * as planner from '../netlify/functions/route-plan.js';
import * as ai from '../netlify/functions/ai-assistant.js';
import * as room from '../netlify/functions/feedback-room.js';
import * as typing from '../netlify/functions/feedback-typing.js';
import * as admin from '../netlify/functions/feedback-admin.js';
import * as signals from '../netlify/functions/traffic-signals.js';

const origin = 'https://localhost';
const modules = [station, arrival, route, location, planner, ai, room, typing, admin, signals];
const evt = (httpMethod, queryStringParameters = {}, body) => ({ httpMethod, headers: { Origin: origin }, queryStringParameters, body: body && JSON.stringify(body) });
const checkCors = response => {
  assert.equal(response.headers['Access-Control-Allow-Origin'], origin);
  assert.equal(response.headers.Vary, 'Origin');
  assert.match(response.headers['Access-Control-Allow-Headers'], /Authorization/);
  assert.match(response.headers['Access-Control-Allow-Headers'], /Content-Type/);
};

test('모든 실제 함수의 사전 요청과 허용 출처 검증', async () => {
  for (const mod of modules) {
    const response = await mod.handler(evt('OPTIONS'));
    assert.equal(response.statusCode, 204); checkCors(response);
  }
  for (const value of ['https://localhost', 'http://localhost', 'capacitor://localhost', 'https://bundang-bus-alert.netlify.app', 'http://127.0.0.1:5173', 'http://[::1]:8888']) assert.equal(isAllowedOrigin(value), true, value);
  for (const value of ['null', 'https://localhost.evil.test', 'http://192.168.1.1:5173', 'https://bundang-bus-alert.netlify.app.evil.test', 'https://user@localhost', 'file://', 'http://127.1:3000']) assert.equal(isAllowedOrigin(value), false, value);
  const denied = await station.handler({ ...evt('GET'), headers: { origin: 'https://evil.test' } });
  assert.equal(denied.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(denied.headers.Vary, 'Origin');
});

test('실제 성공 및 오류 응답의 CORS와 관리자 인증을 유지한다', async () => {
  const deps = gbisFixture();
  const originalFetch = deps.fetchImpl;
  deps.fetchImpl = input => new URL(input).pathname.endsWith('getBusLocationListv2')
    ? Promise.resolve(Response.json({ msgHeader: { resultCode: 0 }, msgBody: { busLocationList: [] } }))
    : originalFetch(input);
  const db = { store: createMemoryFeedbackStore(), adminPassword: randomUUID() };
  const id = randomUUID();
  const calls = [
    [station.executeGbisStation, evt('GET', { keyword: '야탑' }), deps],
    [arrival.executeGbisArrival, evt('GET', { stationId: yatap.stationId }), deps],
    [route.executeGbisRoute, evt('GET', { keyword: '701' }), deps],
    [location.executeGbisLocation, evt('GET', { routeId: lines[0].routeId }), deps],
    [planner.executeRoutePlan, evt('GET', { originName: yatap.stationName, destinationName: migeum.stationName }), deps],
    [ai.executeAiAssistant, evt('POST', {}, { query: '택시와 버스 비교' }), deps],
    [room.executeFeedbackRoom, evt('GET', { clientId: id }), db],
    [typing.executeFeedbackTyping, evt('POST', {}, { clientId: id, role: 'admin', isTyping: true }), db],
    [typing.executeFeedbackAdmin, evt('GET'), db],
    [signals.executeTrafficSignals, evt('GET'), { apiKey: '' }],
  ];
  for (const [execute,event,dependencies] of calls) {
    const response = await execute(event, dependencies);
    checkCors(response);
    assert.notEqual(response.statusCode, 500, execute.name);
    assert.ok(response.body, execute.name);
  }
  assert.equal((await typing.executeFeedbackAdmin(evt('GET'), db)).statusCode, 401);
  assert.equal((await typing.executeFeedbackTyping(evt('POST', {}, { clientId: id, role: 'admin' }), db)).statusCode, 401);
  const failure = await ai.executeAiAssistant({ ...evt('POST'), body: '{' });
  assert.equal(failure.statusCode, 400); checkCors(failure);
});

test('native 감시 준비 전 해제와 센서 리스너 정리', async () => {
  let resolveWatch, callback, removed = 0, cleared = [], motionAdded = 0, motionRemoved = 0;
  const watch = new Promise(resolve => { resolveWatch = resolve; });
  const bridge = createMobilityBridge({
    capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true, Plugins: { ActivityRecognition: { addListener: async () => ({ remove: () => removed++ }) } } },
    geolocation: { watchPosition: (_options, cb) => { callback = cb; return watch; }, clearWatch: ({ id }) => cleared.push(id) },
    notifications: {},
    environment: { addEventListener: () => motionAdded++, removeEventListener: () => motionRemoved++ },
  });
  const samples = []; const cleanup = bridge.watchMobility(x => samples.push(x));
  cleanup(); cleanup(); callback({ coords: { latitude: 37, longitude: 127 }, timestamp: 1 });
  resolveWatch('watch-1'); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(cleared, ['watch-1']); assert.equal(removed, 1);
  assert.equal(motionAdded, 1); assert.equal(motionRemoved, 1); assert.equal(samples.length, 0);
});

test('웹 GPS 속도 폴백과 권한 및 알림 실패 반환', async () => {
  let callback, cleared;
  const webGeo = { watchPosition: cb => { callback = cb; return 7; }, clearWatch: id => { cleared = id; } };
  const environment = { navigator: { geolocation: webGeo, permissions: { query: async () => ({ state: 'granted' }) } }, Notification: class { static permission = 'default'; } };
  const bridge = createMobilityBridge({ capacitor: { isNativePlatform: () => false }, environment });
  assert.deepEqual(await bridge.getPermissions(), { location: 'granted', notifications: 'prompt' });
  assert.equal(await bridge.notifyMobility({ title: '제목', body: '본문' }), false);
  const samples = []; const cleanup = bridge.watchMobility(x => samples.push(x));
  callback({ coords: { latitude: 37, longitude: 127, accuracy: 5, speed: null }, timestamp: 1000 });
  callback({ coords: { latitude: 37.0001, longitude: 127, accuracy: 5, speed: null, heading: 20 }, timestamp: 6000 });
  assert.equal(samples[0].speedKmh, null); assert.ok(samples[1].speedKmh > 7 && samples[1].speedKmh < 9);
  assert.equal(samples[1].activity, 'WALKING'); assert.equal(samples[1].timestamp, 6000);
  cleanup(); assert.equal(cleared, 7);
});
