// CORS is a browser access policy, not authentication.
const FIXED_ORIGINS = new Set([
  'https://localhost', 'http://localhost', 'capacitor://localhost',
  'https://bundang-bus-alert.netlify.app',
  'https://bundang-bus-alert.vercel.app',
]);
export function isAllowedOrigin(origin) {
  if (typeof origin !== 'string') return false;
  if (FIXED_ORIGINS.has(origin)) return true;
  if (/^https:\/\/(?:bundang-bus-alert-[a-z0-9-]+\.vercel\.app|[a-z0-9-]+--bundang-bus-alert\.netlify\.app)$/i.test(origin)) {
    return new URL(origin).hostname.split('.')[0].length <= 63;
  }
  if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i.test(origin)) return false;
  try { const url = new URL(origin); return !url.username && !url.password; } catch { return false; }
}
export function corsHeaders(event, methods) {
  const origin = Object.entries(event?.headers || {}).find(([key]) => key.toLowerCase() === 'origin')?.[1];
  return {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': `${methods}, OPTIONS`,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    ...(isAllowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}
export function withCors(execute, methods) {
  return async (event = {}, ...args) => {
    const cors = corsHeaders(event, methods);
    if (String(event.httpMethod || '').toUpperCase() === 'OPTIONS') {
      return { statusCode: 204, headers: { 'Cache-Control': 'no-store', ...cors }, body: '' };
    }
    try {
      const response = await execute(event, ...args);
      const headers = { ...response.headers };
      let vary = 'Origin';
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'vary') {
          const values = String(headers[key]).split(',').map(value => value.trim()).filter(Boolean);
          if (!values.some(value => value.toLowerCase() === 'origin')) values.push('Origin');
          vary = values.join(', ');
          delete headers[key];
        } else if (key.toLowerCase().startsWith('access-control-')) delete headers[key];
      }
      return { ...response, headers: { ...headers, ...cors, Vary: vary } };
    } catch {
      return { statusCode: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors }, body: JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR', message: '요청을 처리하지 못했습니다.' } }) };
    }
  };
}
