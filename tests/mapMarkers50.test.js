import assert from 'node:assert/strict';
import test from 'node:test';
import { addMapMarker } from '../src/components/map/mapMarker.js';
import { bindMapDismissal, observeMapSize } from '../src/components/map/mapInteraction.js';
import { getStationDirection } from '../src/components/map/mapStyles.js';

function mockBrowserApi(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

test('중심점은 소수 픽셀을 유지하고 루트 transform은 MapLibre만 변경한다', () => {
  const element = { style: {} };
  const map = {};
  const point = [127.12345678, 37.12345678];
  class Marker {
    constructor(options) { this.options = options; }
    setLngLat(coord) { this.coord = coord; return this; }
    addTo(target) { this.target = target; return this; }
  }
  const marker = addMapMarker(map, { Marker }, element, point);
  assert.deepEqual(marker.options, {
    element, anchor: 'center', subpixelPositioning: true,
    pitchAlignment: 'viewport', rotationAlignment: 'viewport',
  });
  assert.equal(marker.target, map);
  assert.deepEqual(marker.coord, point);
  assert.deepEqual(element.style, {});
});

test('지도 방향 문구는 중복 접미사를 제거하고 유효한 정차 정보만 사용한다', () => {
  assert.equal(getStationDirection({ nextStationName: '다음정류장: 서현역 방면' }), '서현역 방향');
  assert.equal(getStationDirection({ directionLabel: '야탑역 방향 방향' }), '야탑역 방향');
  assert.equal(getStationDirection({ nextStationName: '미정차', directionText: '이매역 방면' }), '이매역 방향');
  assert.equal(getStationDirection({ nextStationName: '배차대기' }), '');
});

test('숨겨진 탭은 건너뛰고 같은 프레임의 크기 변경을 한 번만 처리한다', t => {
  const frames = new Map();
  let counter = 0, resizeCount = 0, callback, disconnected = false;
  const container = { clientWidth: 0, clientHeight: 0 };
  mockBrowserApi(t, 'ResizeObserver', class {
    constructor(fn) { callback = fn; }
    observe(target) { assert.equal(target, container); }
    disconnect() { disconnected = true; }
  });
  mockBrowserApi(t, 'requestAnimationFrame', fn => { frames.set(++counter, fn); return counter; });
  mockBrowserApi(t, 'cancelAnimationFrame', id => frames.delete(id));
  const stop = observeMapSize({ resize() { resizeCount++; } }, container);
  callback();
  frames.get(counter)();
  assert.equal(resizeCount, 0);
  container.clientWidth = 640;
  container.clientHeight = 800;
  callback();
  callback();
  assert.equal(frames.size, 1);
  frames.get(counter)();
  assert.equal(resizeCount, 1);
  callback();
  stop();
  assert.ok(disconnected);
  assert.equal(frames.size, 0);
});

test('외부 클릭·스크롤·줌·Escape로 툴팁이 닫히고 해제 후 이벤트가 남지 않는다', t => {
  const document = new EventTarget();
  mockBrowserApi(t, 'document', document);
  const map = new EventTarget();
  map.on = map.addEventListener.bind(map);
  map.off = map.removeEventListener.bind(map);
  let hints = 0, menus = 0, details = 0;
  const cleanup = bindMapDismissal(map, {
    menu: { current: null },
    signals: { current: [{ hideTooltip: () => hints++ }] },
    closeMenu: () => menus++,
    closeDetails: () => details++,
  });
  const events = () => {
    document.dispatchEvent(new Event('pointerdown'));
    document.dispatchEvent(new Event('scroll'));
    map.dispatchEvent(new Event('movestart'));
    map.dispatchEvent(new Event('zoomstart'));
    document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  };
  events();
  assert.deepEqual([hints, menus, details], [4, 4, 3]);
  cleanup();
  events();
  assert.deepEqual([hints, menus, details], [5, 4, 3]);
});
