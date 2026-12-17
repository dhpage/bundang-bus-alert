import assert from 'node:assert/strict';

const viewports = [[1280, 800], [1180, 820], [820, 1180], [1440, 900], [390, 844], [768, 1024], [1840, 1024]];
const main = '.bus-main';
const mapRoot = '.bundang-map-root';
const locationMarker = '.maplibregl-marker[aria-label="내 현재 위치"]';

// Only the Playwright process retains the handle. Walk the mounted React
// component's refs to measure the actual MapLibre instance in the release
// bundle without a window global, a mock map or any production test switch.
async function mapHandles(page) {
  return page.locator('.maplibregl-map').evaluateHandle(container => {
    const key = Object.keys(container).find(name => name.startsWith('__reactFiber$'));
    for (let fiber = container[key]; fiber; fiber = fiber.return) {
      const refs = [];
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const ref = hook.memoizedState;
        if (ref?.current != null) refs.push(ref.current);
      }
      const map = refs.find(ref => typeof ref.project === 'function' && ref.getContainer?.() === container);
      if (!map) continue;
      const markers = refs.flatMap(ref => ref instanceof Map ? [...ref.values()] : Array.isArray(ref) ? ref : [ref])
        .map(value => value?.marker || value)
        .filter(value => typeof value?.getLngLat === 'function' && typeof value.getElement === 'function');
      return { map, markers };
    }
    throw new Error('활성 지도 컴포넌트에서 MapLibre 인스턴스를 찾지 못했습니다.');
  });
}

async function checkLayout(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.maplibregl-canvas');
    const container = document.querySelector('.maplibregl-map');
    return canvas && container && Math.abs(canvas.clientWidth - container.clientWidth) <= 1 &&
      Math.abs(canvas.clientHeight - container.clientHeight) <= 1;
  });
  const metrics = await page.locator(main).evaluate(el => {
    const rect = selector => el.querySelector(selector).getBoundingClientRect().toJSON();
    const info = el.querySelector('.bus-info');
    const doc = document.documentElement;
    return {
      main: el.getBoundingClientRect().width,
      available: el.parentElement.clientWidth,
      padding: parseFloat(getComputedStyle(el).paddingLeft),
      map: rect('[data-map-geometry]'), info: rect('.bus-info'), grid: rect('.bus-dashboard'),
      search: rect('.bus-info > :first-child'), canvas: rect('.maplibregl-canvas'),
      sticky: getComputedStyle(el.querySelector('[data-map-geometry]')).position,
      scroll: getComputedStyle(info).overflowY,
      horizontalOverflow: Math.max(doc.scrollWidth - doc.clientWidth, info.scrollWidth - info.clientWidth),
    };
  });
  const { grid, map, info, search, canvas } = metrics;
  const message = width + '×' + height + ' ' + JSON.stringify(metrics);
  assert.ok(Math.abs(metrics.main - Math.min(1840, metrics.available)) < 1, message);
  assert.ok(metrics.horizontalOverflow <= 1, message);
  assert.ok(Math.abs(canvas.width - map.width) <= 3 && Math.abs(canvas.height - map.height) <= 3, message);
  if (width >= 768) {
    assert.ok(metrics.padding >= 16 && metrics.padding <= 24, message);
    assert.ok(map.width / grid.width >= .56 && map.width / grid.width <= .6, message);
    assert.ok(map.right < info.left && Math.abs(map.top - info.top) <= 1, message);
    assert.ok(Math.abs(info.right - grid.right) < 1 && Math.abs(map.height - info.height) < 1, message);
    assert.equal(metrics.scroll, 'auto', message);
    assert.equal(metrics.sticky, 'sticky', message);
  } else {
    assert.ok(search.bottom <= map.top && Math.abs(grid.width - map.width) <= 1, message);
  }
  return [width, height, metrics.main, map.width, width < 768 ? search.width : info.width];
}

export async function checkHomeUi50(page) {
  const original = page.viewportSize();
  const sizes = [];
  try {
    for (const [w, h] of viewports) sizes.push(await checkLayout(page, w, h));
    console.info('홈 [화면 너비, 높이, 본문, 지도, 정보] px', sizes);
    await page.setViewportSize({ width: 820, height: 1180 });
    const selection = await page.locator(main).evaluate(el => {
      const style = selector => getComputedStyle(el.querySelector(selector)).userSelect;
      return ['.bundang-map-root', '.bundang-map-status-badge', '.bundang-map-style-trigger', '.bus-search-panel input'].map(style);
    });
    assert.deepEqual(selection, ['none', 'none', 'none', 'text']);
    const trigger = page.getByRole('button', { name: '지도 배경 스타일 선택' });
    const menu = page.locator('.bundang-map-style-menu');
    for (const action of ['outside', 'scroll', 'zoom', 'escape']) {
      await trigger.click();
      await menu.waitFor({ state: 'visible' });
      if (action === 'outside') await page.getByLabel('버스 노선 또는 정류장 검색').click();
      if (action === 'scroll') await page.locator('.bus-info').dispatchEvent('scroll', { bubbles: false });
      if (action === 'zoom') {
        const handles = await mapHandles(page);
        await handles.evaluate(({ map }) => map.setZoom(map.getZoom() + .25) && undefined);
        await handles.dispose();
      }
      if (action === 'escape') await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
    }
    assert.equal(await page.getByText('텍스트만 선택하세요', { exact: true }).count(), 0);
    await page.getByLabel('내 위치 복귀').click();
    await page.locator(locationMarker).waitFor({ state: 'attached' });
  } finally {
    await page.setViewportSize(original);
  }
}

async function measureProjection(page, busesOnly = false) {
  const handles = await mapHandles(page);
  try {
    const samples = await handles.evaluate(async ({ map, markers }, buses) => {
      const targets = markers.filter(m => m.getElement().matches(buses
        ? '[data-bus-marker]'
        : '[data-route-marker], [aria-label="내 현재 위치"]'));
      const snapshot = () => {
        const canvas = map.getCanvas().getBoundingClientRect();
        return targets.map(marker => {
          const el = marker.getElement();
          const kind = el.dataset.routeMarker || (el.hasAttribute('data-bus-marker') ? 'bus' : 'location');
          const point = map.project(marker.getLngLat());
          const pin = el.querySelector('.bundang-route-marker-pin, .bundang-map-user-dot') || el;
          const box = pin.getBoundingClientRect();
          const css = getComputedStyle(el);
          if (!el.isConnected || css.position !== 'absolute' || css.transitionDuration !== '0s' ||
              css.animationName !== 'none' || css.userSelect !== 'none') throw new Error('마커 스타일 오류 ' + kind);
          return { kind, zoom: map.getZoom(), error: Math.hypot(
            box.x + box.width / 2 - canvas.x - point.x,
            box.y + box.height / 2 - canvas.y - point.y,
          ) };
        });
      };
      if (buses) return snapshot();
      map.stop();
      const camera = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
      const shots = [];
      try {
        for (const zoom of [13, 16, 12, 17, 11, 14, 15, 18, 19]) {
          map.jumpTo({ zoom, bearing: (zoom % 4) * 30, pitch: zoom % 2 ? 25 : 0 });
          map.panBy([23, -14], { duration: 0 });
          await new Promise(resolve => requestAnimationFrame(resolve));
          shots.push(...snapshot());
        }
      } finally {
        map.jumpTo(camera);
      }
      return shots;
    }, busesOnly);
    for (const kind of busesOnly ? ['bus'] : ['origin', 'transfer', 'destination', 'location']) {
      const markers = samples.filter(sample => sample.kind === kind);
      if (busesOnly) assert.ok(markers.length > 0, kind);
      else assert.deepEqual([...new Set(markers.map(s => Math.round(s.zoom)))], [13, 16, 12, 17, 11, 14, 15, 18, 19], kind);
    }
    for (const sample of samples) assert.ok(sample.error <= 2, JSON.stringify(sample));
    return Math.max(...samples.map(sample => sample.error));
  } finally {
    await handles.dispose();
  }
}

export async function checkBusProjection50(page) {
  console.info('버스 기준점 최대 오차 px', await measureProjection(page, true));
}

export async function checkMapUi50(page) {
  const original = page.viewportSize();
  const sizes = [];
  try {
    await page.locator('[data-route-marker="transfer"]').first().waitFor({ state: 'attached' });
    await page.locator(locationMarker).waitFor({ state: 'attached' });
    for (const [w, h] of viewports) {
      const dimensions = await checkLayout(page, w, h);
      const info = page.locator('.bus-info');
      if (w >= 768) {
        const before = await page.locator(mapRoot).boundingBox();
        const scrolled = await info.evaluate(el => {
          el.scrollTop = 0;
          el.scrollTop = 120;
          return el.scrollTop;
        });
        assert.ok(scrolled > 0, '경로 정보 패널 스크롤 ' + w);
        assert.deepEqual(await page.locator(mapRoot).boundingBox(), before);
        await info.evaluate(el => { el.scrollTop = 0; });
      }
      sizes.push([...dimensions, await measureProjection(page)]);
      assert.doesNotMatch(await page.locator(mapRoot).innerText(), /다음\s*정류장\s*[:：]|방면|텍스트만 선택하세요/);
    }
    console.info('경로 [화면 너비, 높이, 본문, 지도, 정보, 최대 마커 오차] px', sizes);
  } finally {
    await page.setViewportSize(original);
  }
}
