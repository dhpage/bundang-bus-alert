/**
 * Frontend client for /api/route-plan with automatic Bundang local graph fallback
 * when offline, in vite preview, or when serverless functions are unavailable.
 */

import { planLocalTransitRoutes } from '../../netlify/functions/_lib/transitGraph.js';
import { buildFunctionUrl } from './apiBase.js';
import { DATA_STATUS } from './gbisApi.js';
import { getKstIsoString } from './mockBundangData.js';

const DEFAULT_TIMEOUT_MS = 6500;

export async function planTransitRoute({
  origin,
  destination,
  sortBy = 'FASTEST',
  departAt = null,
  signal,
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!origin || !destination) {
    return {
      status: DATA_STATUS.NO_BUSES,
      ok: false,
      isFallback: false,
      reason: '출발지와 도착지를 모두 선택해 주세요.',
      fetchedAt: getKstIsoString(),
      origin: null,
      destination: null,
      sortBy,
      candidates: [],
    };
  }

  const url = buildFunctionUrl('route-plan', null, { baseUrl });
  const timeoutController = new AbortController();
  const timerId = setTimeout(() => timeoutController.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);

  const forwardAbort = () => timeoutController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timerId);
      throw signal.reason instanceof Error ? signal.reason : new Error('Aborted');
    }
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const buildFallback = (reason) => {
    const local = planLocalTransitRoutes({ origin, destination, sortBy, departAt });
    return {
      status: DATA_STATUS.FALLBACK,
      ok: true,
      isFallback: true,
      reason,
      fetchedAt: getKstIsoString(),
      origin: local.origin,
      destination: local.destination,
      sortBy: local.sortBy,
      candidates: local.candidates,
    };
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      body: JSON.stringify({ origin, destination, sortBy, departAt }),
      signal: timeoutController.signal,
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      return buildFallback('서버리스 경로 탐색 응답이 JSON 형식이 아니어서 로컬 분당 노선 그래프로 계산했습니다.');
    }

    if (!response.ok || !parsed || parsed.ok !== true || !parsed.data) {
      return buildFallback(
        parsed?.error?.message || `경로 탐색 서버 오류(HTTP ${response.status})로 로컬 노선 그래프로 전환했습니다.`
      );
    }

    const data = parsed.data;
    const isFallback = Boolean(data.isFallback);
    return {
      status: isFallback ? DATA_STATUS.FALLBACK : DATA_STATUS.LIVE,
      ok: true,
      isFallback,
      reason: isFallback ? '분당 핵심 노선 그래프 기반으로 탐색한 결과입니다.' : null,
      fetchedAt: parsed.fetchedAt || getKstIsoString(),
      origin: data.origin || null,
      destination: data.destination || null,
      sortBy: data.sortBy || sortBy,
      candidates: Array.isArray(data.candidates) ? data.candidates : [],
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return buildFallback('네트워크 연결 또는 서버리스 미실행으로 로컬 분당 노선 그래프로 탐색했습니다.');
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}
