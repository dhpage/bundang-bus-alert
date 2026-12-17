import { withCors } from './_lib/cors.js';
import { serviceKey } from './_lib/supabaseClient.js';

function publicConfig(env) {
  const { SUPABASE_URL: rawUrl, SUPABASE_ANON_KEY: anonKey } = env;
  if (!rawUrl || !anonKey || anonKey === serviceKey(env) || anonKey === env.SUPABASE_SERVICE_ROLE_KEY) return {};
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(anonKey)) {
    const parts = anonKey.split('.');
    if (parts.length !== 3) return {};
    try {
      if (JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role !== 'anon') return {};
    } catch { return {}; }
  }
  try {
    const url = new URL(rawUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') return {};
    return { url: url.origin, anonKey };
  } catch { return {}; }
}

export const executeChatConfig = withCors((event, deps = {}) => {
  const ok = event.httpMethod === 'GET';
  return {
    statusCode: ok ? 200 : 405,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    body: JSON.stringify(ok ? { ok, data: publicConfig(deps.env ?? process.env) }
      : { ok, error: { message: '지원하지 않는 요청입니다.' } }),
  };
}, 'GET');

export const handler = executeChatConfig;
