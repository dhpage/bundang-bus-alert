import { buildFunctionUrl } from './apiBase.js';

const key = 'bundang-community-session:v1';
let memory;
let refreshing;
export function currentSession() {
  if (memory !== undefined) return memory;
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
export function saveSession(value) {
  memory = value;
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* Private browsing can disallow storage. */ }
}

export async function request(name, method, input, token) {
  const res = await fetch(buildFunctionUrl(name, method === 'GET' ? input : null), {
    method, cache: 'no-store',
    headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(method !== 'GET' && { 'Content-Type': 'application/json' }) },
    body: method === 'GET' ? undefined : JSON.stringify(input),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.ok)
    throw Object.assign(new Error(payload?.error?.message || '서비스에 연결하지 못했습니다.'), { status: res.status });
  return payload.data;
}

export async function accessToken() {
  const session = currentSession();
  if (!session || session.expiresAt * 1000 > Date.now() + 60000) return session?.accessToken;
  if (!refreshing) {
    refreshing = request('auth', 'POST', { action: 'refresh', refreshToken: session.refreshToken })
      .then(result => {
        if (currentSession()?.refreshToken === session.refreshToken) saveSession(result.session);
        return currentSession()?.accessToken;
      }).finally(() => { refreshing = null; });
  }
  return refreshing;
}

export async function account(method, data = {}) {
  const anonymous = ['signup','login'].includes(data.action) || (method === 'DELETE' && data.email);
  return request('auth', method, data, anonymous ? undefined : await accessToken());
}
export async function community(method, data, adminToken) {
  return adminToken ? request('community-admin', method, data, adminToken)
    : request('community', method, data, await accessToken());
}
