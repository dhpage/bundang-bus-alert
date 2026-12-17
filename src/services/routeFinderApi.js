import { isBlockedTrip, AIRPORT_NOTICE, isAirportStation, isAirportQuery } from './transitPolicy.js';
/**
 * Frontend client for verified /api/route-plan results.
 */

import { buildFunctionUrl } from './apiBase.js';
import { DATA_STATUS } from './gbisApi.js';
import { getKstIsoString } from './mockBundangData.js';

const DEFAULT_TIMEOUT_MS = 20000;

export async function planTransitRoute({
  origin,
  destination,
  sortBy = 'FASTEST',
  departAt = null,
  signal,
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const airport = [origin, destination].some(s => isAirportStation(s) || isAirportQuery(s?.stationName || s?.name || s));
  if (airport || !origin || !destination) {
    return {
      status: DATA_STATUS.NO_BUSES,
      ok: false,
      isFallback: false,
      reason: airport ? AIRPORT_NOTICE : '출발지와 도착지를 모두 선택해 주세요.',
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

  const buildFallback = (reason) => ({
    status: DATA_STATUS.NO_BUSES, ok: false, isFallback: false,
    reason: reason || '실제 버스 경로를 확인할 수 없습니다.', fetchedAt: getKstIsoString(),
    origin: null, destination: null, sortBy, candidates: [],
  });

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
      return buildFallback('실제 버스 경로를 확인할 수 없습니다.');
    }

    if (!response.ok || !parsed || parsed.ok !== true || !parsed.data) {
      return buildFallback(
        parsed?.error?.message || `실제 버스 경로를 확인할 수 없습니다. (HTTP ${response.status})`
      );
    }

    const data = parsed.data;
    if (data.isFallback) return buildFallback();
    const isFallback = false;
    return {
      status: DATA_STATUS.LIVE,
      ok: true,
      isFallback,
      reason: null,
      fetchedAt: parsed.fetchedAt || getKstIsoString(),
      origin: data.origin || null,
      destination: data.destination || null,
      sortBy: data.sortBy || sortBy,
      departAt: data.departAt || null,
      serviceStatus: data.serviceStatus || null,
      firstDeparture: data.firstDeparture || null,
      taxiAlternative: data.taxiAlternative || null,
      candidates: Array.isArray(data.candidates) ? data.candidates.filter(c => !isBlockedTrip(c)) : [],
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return buildFallback('네트워크 연결 오류로 실제 버스 경로를 확인할 수 없습니다.');
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}
