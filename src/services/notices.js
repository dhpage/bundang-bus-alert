import { buildFunctionUrl } from './apiBase.js';
import { DEFAULT_NOTICES } from './defaultNotices.js';

export const NOTICE_CACHE = 'bundang-notices:v1';
export function cachedNotices() {
  if (typeof window === 'undefined') return DEFAULT_NOTICES;
  try {
    const saved = JSON.parse(localStorage.getItem(NOTICE_CACHE));
    if (Array.isArray(saved) && saved.every(n => typeof n?.content === 'string' &&
      typeof n.title === 'string' && typeof n.tag === 'string')) return saved;
  } catch { /* Offline first visit or unavailable device storage. */ }
  return DEFAULT_NOTICES;
}

export async function requestNotices({ method = 'GET', token, body, signal } = {}) {
  const res = await fetch(buildFunctionUrl('notices'), {
    method, signal, cache: 'no-store',
    headers: token ? { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok || !result.ok || !Array.isArray(result.data?.notices)) {
    throw Object.assign(new Error(result.error?.message || '공지사항을 불러오지 못했습니다.'), { status: res.status });
  }
  const items = result.data.notices;
  if (!signal?.aborted) {
    try { localStorage.setItem(NOTICE_CACHE, JSON.stringify(items)); } catch { /* Display the network result. */ }
  }
  return items;
}
