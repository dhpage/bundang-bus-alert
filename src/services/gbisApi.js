/**
 * Frontend serverless API client for Bundang Bus Notifier.
 * Calls ONLY `/.netlify/functions/gbis-*` endpoints and strictly distinguishes:
 *  1. LIVE: ok: true with active route/buses/arrivals
 *  2. NO_BUSES: ok: true with 0 operating buses or no scheduled arrival (no fake buses mixed in)
 *  3. FALLBACK: network/HTTP/non-JSON/ok: false failure -> automatic Bundang mock fallback
 */

import {
  DEFAULT_ROUTE_ID,
  DEFAULT_STATION_ID,
  getKstIsoString,
  getMockRouteLocations,
  getMockRouteOverview,
  getMockStationArrivals,
  searchMockRoutes,
} from './mockBundangData.js';

export { DEFAULT_ROUTE_ID, DEFAULT_STATION_ID, DEFAULT_QUICK_ROUTES } from './mockBundangData.js';

export const DATA_STATUS = {
  LIVE: 'LIVE',
  NO_BUSES: 'NO_BUSES',
  FALLBACK: 'FALLBACK',
  LOADING: 'LOADING',
};

const STATUS_META_MAP = {
  LIVE: {
    status: 'LIVE',
    label: '실시간 연동',
    badgeTone: 'emerald',
    description: '공공데이터포털 GBIS 서버리스 응답을 실시간으로 수신하고 있습니다.',
  },
  NO_BUSES: {
    status: 'NO_BUSES',
    label: '운행 차량 없음',
    badgeTone: 'slate',
    description: 'API는 정상 연동되었으나 현재 시간대 운행 또는 도착 예정 차량이 없습니다.',
  },
  FALLBACK: {
    status: 'FALLBACK',
    label: '모의 데이터 폴백',
    badgeTone: 'amber',
    description: '서버리스 API 미연결 또는 일시적 장애로 분당 실제 좌표 모의 데이터를 표시합니다.',
  },
  LOADING: {
    status: 'LOADING',
    label: '불러오는 중',
    badgeTone: 'sky',
    description: '실시간 버스 정보를 불러오고 있습니다.',
  },
};

export function getStatusMeta(status, customReason = null) {
  const base = STATUS_META_MAP[status] || STATUS_META_MAP.FALLBACK;
  return {
    ...base,
    description: customReason || base.description,
  };
}

export function pickDefaultStation(stations, preferredStationId = DEFAULT_STATION_ID) {
  if (!Array.isArray(stations) || stations.length === 0) return null;
  const preferred = stations.find((s) => s.stationId === preferredStationId);
  if (preferred) return preferred;

  const seohyeon = stations.find((s) => typeof s.stationName === 'string' && s.stationName.includes('서현역'));
  if (seohyeon) return seohyeon;

  return stations[Math.floor(stations.length / 2)] || stations[0];
}

export function resolveBundleStatus({ overviewStatus, locationsStatus, arrivalsStatus }) {
  if (
    overviewStatus === DATA_STATUS.FALLBACK ||
    locationsStatus === DATA_STATUS.FALLBACK ||
    arrivalsStatus === DATA_STATUS.FALLBACK
  ) {
    return DATA_STATUS.FALLBACK;
  }
  if (locationsStatus === DATA_STATUS.LIVE || arrivalsStatus === DATA_STATUS.LIVE) {
    return DATA_STATUS.LIVE;
  }
  if (locationsStatus === DATA_STATUS.NO_BUSES || arrivalsStatus === DATA_STATUS.NO_BUSES) {
    return DATA_STATUS.NO_BUSES;
  }
  if (overviewStatus === DATA_STATUS.LIVE) {
    return DATA_STATUS.LIVE;
  }
  return DATA_STATUS.LOADING;
}

const DEFAULT_TIMEOUT_MS = 9000;

async function fetchServerlessEnvelope(path, queryObj = {}, { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(queryObj)) {
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      params.set(key, String(val).trim());
    }
  }
  const queryStr = params.toString();
  const url = queryStr ? `${path}?${queryStr}` : path;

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

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      return {
        ok: false,
        reason: '서버리스 함수가 JSON 대신 HTML/텍스트를 반환했습니다(Vite 단독 실행 등).',
        code: 'NON_JSON_RESPONSE',
      };
    }

    if (!parsed || typeof parsed !== 'object' || typeof parsed.ok !== 'boolean') {
      return {
        ok: false,
        reason: `서버리스 응답 규격(StandardEnvelope)을 확인할 수 없습니다 (HTTP ${response.status}).`,
        code: 'INVALID_ENVELOPE',
      };
    }

    if (!response.ok || parsed.ok === false) {
      return {
        ok: false,
        reason: parsed.error?.message || `서버리스 API 오류 (HTTP ${response.status})`,
        code: parsed.error?.code || 'UPSTREAM_ERROR',
      };
    }

    return { ok: true, envelope: parsed };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    const isTimeout = error?.message === 'REQUEST_TIMEOUT' || error?.name === 'AbortError';
    return {
      ok: false,
      reason: isTimeout
        ? '서버리스 API 응답 시간이 초과되어 모의 데이터로 전환되었습니다.'
        : '네트워크 연결 또는 로컬 서버리스 함수 미실행으로 모의 데이터를 표시합니다.',
      code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
    };
  } finally {
    clearTimeout(timerId);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}

/**
 * Search bus routes by route number or keyword.
 */
export async function searchBusRoutes(keyword = '', options = {}) {
  const trimmed = String(keyword || '').trim();
  if (!trimmed) {
    return {
      status: DATA_STATUS.LIVE,
      reason: null,
      fetchedAt: getKstIsoString(),
      routes: searchMockRoutes(''),
      isFallback: false,
    };
  }

  const result = await fetchServerlessEnvelope('/.netlify/functions/gbis-route', { keyword: trimmed }, options);

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      routes: searchMockRoutes(trimmed),
      isFallback: true,
    };
  }

  const routes = Array.isArray(result.envelope.data?.routes) ? result.envelope.data.routes : [];
  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    routes,
    isFallback: false,
  };
}

/**
 * Load route metadata, stop list, and polyline coordinates.
 */
export async function loadRouteOverview(routeId = DEFAULT_ROUTE_ID, options = {}) {
  const targetRouteId = String(routeId || DEFAULT_ROUTE_ID).trim();
  const result = await fetchServerlessEnvelope(
    '/.netlify/functions/gbis-route',
    { routeId: targetRouteId },
    options
  );

  if (!result.ok || !result.envelope.data?.route) {
    const fallback = getMockRouteOverview(targetRouteId);
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.ok ? '노선 상세 정보가 비어 있어 분당 모의 데이터로 전환되었습니다.' : result.reason,
      fetchedAt: getKstIsoString(),
      route: fallback.route,
      stations: fallback.stations,
      polyline: fallback.polyline,
      defaultStation: pickDefaultStation(fallback.stations, DEFAULT_STATION_ID),
      isFallback: true,
    };
  }

  const { route, stations: rawStations, polyline: rawPolyline } = result.envelope.data;
  const stations = Array.isArray(rawStations) ? rawStations : [];
  const validPolyline =
    Array.isArray(rawPolyline) && rawPolyline.length > 0
      ? rawPolyline
      : stations
          .filter((s) => s?.position && typeof s.position.lng === 'number' && typeof s.position.lat === 'number')
          .map((s) => [s.position.lng, s.position.lat]);

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    route,
    stations,
    polyline: validPolyline,
    defaultStation: pickDefaultStation(stations, DEFAULT_STATION_ID),
    isFallback: false,
  };
}

/**
 * Load real-time bus locations (NormalizedBus[]) for a route.
 * Distinguishes LIVE (buses > 0), NO_BUSES (ok: true & buses === 0), and FALLBACK.
 */
export async function loadRouteLocations(routeId = DEFAULT_ROUTE_ID, options = {}) {
  const targetRouteId = String(routeId || DEFAULT_ROUTE_ID).trim();
  const result = await fetchServerlessEnvelope(
    '/.netlify/functions/gbis-location',
    { routeId: targetRouteId },
    options
  );

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      buses: getMockRouteLocations(targetRouteId),
      isFallback: true,
    };
  }

  const buses = Array.isArray(result.envelope.data) ? result.envelope.data : [];
  if (buses.length === 0) {
    return {
      status: DATA_STATUS.NO_BUSES,
      reason: '현재 시간대 이 노선에 운행 중인 버스가 없습니다.',
      fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
      buses: [],
      isFallback: false,
    };
  }

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    buses,
    isFallback: false,
  };
}

/**
 * Load station arrival predictions (NormalizedArrival[]).
 * Distinguishes LIVE, NO_BUSES (ok: true with empty or all null firstBus/secondBus), and FALLBACK.
 */
export async function loadStationArrivals(
  { stationId, routeId = null, stationName = '', mobileNo = '' } = {},
  options = {}
) {
  if (!stationId) {
    return {
      status: DATA_STATUS.NO_BUSES,
      reason: '조회할 정류소가 선택되지 않았습니다.',
      fetchedAt: getKstIsoString(),
      arrivals: [],
      isFallback: false,
    };
  }

  const query = { stationId };
  if (routeId) query.routeId = routeId;
  if (stationName) query.stationName = stationName;
  if (mobileNo) query.mobileNo = mobileNo;

  const result = await fetchServerlessEnvelope('/.netlify/functions/gbis-arrival', query, options);

  if (!result.ok) {
    const mockArrivals = getMockStationArrivals({ stationId, routeId, stationName, mobileNo });
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      arrivals: mockArrivals,
      isFallback: true,
    };
  }

  const arrivals = Array.isArray(result.envelope.data) ? result.envelope.data : [];
  const hasActiveVehicle = arrivals.some(
    (item) => item && (item.firstBus !== null || item.secondBus !== null)
  );

  if (arrivals.length === 0 || !hasActiveVehicle) {
    return {
      status: DATA_STATUS.NO_BUSES,
      reason: '선택한 정류소에 현재 도착 예정 버스가 없습니다.',
      fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
      arrivals,
      isFallback: false,
    };
  }

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    arrivals,
    isFallback: false,
  };
}
