// Capture the real UI in an isolated browser. No live accounts, tokens, GPS or public API calls.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mkdir } from 'node:fs/promises';
import { DEFAULT_NOTICES } from '../src/services/defaultNotices.js';

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
let browser;
try {
  const baseURL = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    args: ['--enable-unsafe-swiftshader'],
  });
  await mkdir('public/screenshots', { recursive: true });
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      baseURL, locale: 'ko-KR', colorScheme: 'light', serviceWorkers: 'block',
      viewport: mobile ? { width: 432, height: 768 } : { width: 1440, height: 900 },
      deviceScaleFactor: mobile ? 2.5 : 1, reducedMotion: 'reduce',
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) {
        return route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] } });
      }
      if (url.pathname.endsWith('/notices')) return route.fulfill({ json: { ok: true, data: { notices: DEFAULT_NOTICES } } });
      if (/^\/(?:api|\.netlify)\//.test(url.pathname)) return route.fulfill({ json: { ok: true, data: [] } });
      return route.continue();
    });
    await page.addInitScript(() => {
      const day = Date.now();
      const rows = ['380', '220', '50'].map((routeNo, i) => ({
        id: 'ride-' + i, routeNo, routeType: 'REGULAR', rider: 'adult', source: 'manual',
        timestamp: day - i * 7200000, amount: null, distanceMeters: [7400, 3700, 5500][i],
        boardStop: ['야탑역', '서현역', '모란역'][i], alightStop: ['판교역', '수내역', '야탑역'][i],
      }));
      localStorage.setItem('bundang-transit-ledger:v1', JSON.stringify({ rows, rider: 'adult', deleted: [] }));
    });
    await page.goto('/#ledger');
    await page.locator('[data-ledger-row]').first().waitFor();
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: 'public/screenshots/' + name + '.png', animations: 'disabled' });
    };
    const tab = name => page.locator('nav:visible').getByRole('button', { name }).click();
    if (mobile) await capture('mobile');
    await tab('공지사항');
    await page.getByRole('heading', { name: DEFAULT_NOTICES[0].title }).waitFor();
    await capture(mobile ? 'notices' : 'desktop');
    if (mobile) {
      await tab('설정');
      await page.getByRole('button', { name: /실시간 탑승 · 속도계 설정/ }).click();
      await capture('settings');
      await page.goto('/privacy');
      await page.getByRole('heading', { name: '개인정보처리방침', exact: true }).waitFor();
      await capture('privacy');
    }
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
