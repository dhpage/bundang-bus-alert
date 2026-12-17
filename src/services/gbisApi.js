import { isAirportStation, isBlockedRoute, transitRestriction, RESTRICTED_NOTICE } from './transitPolicy.js';

import { getValidRawEtaSec } from '../engine/eta.js';
import { buildFunctionUrl } from './apiBase.js';
import {
  DEFAULT_ROUTE_ID,
  DEFAULT_STATION_ID,
  getKstIsoString,
  getMockNearbyStations,
  getMockRouteOverview,
  getMockStationArrivals,
  getMockTrafficSignals,
  searchMockRoutes,
  searchMockStations,
} from './mockBundangData.js';
import { filterSeongnamCarrierRoutes, isSeongnamStation } from './seongnamCarriers.js';

export { DEFAULT_ROUTE_ID, DEFAULT_STATION_ID, DEFAULT_QUICK_ROUTES } from './mockBundangData.js';

export const NON_STOP_STATION_PATTERN =
  /\(\s*미정차\s*\)|\[\s*미정차\s*\]|미정차|\(\s*경유\s*\)|\[\s*경유\s*\]|미정차정류소|가상\s*(?:정류[소장]|경유)/i;

export function isNonStopStation(stationOrName) {
  if (isAirportStation(stationOrName)) return true;
  if (stationOrName && typeof stationOrName === 'object' && stationOrName.isNonStopException === true) {
    return false;
  }
  if (stationOrName && typeof stationOrName === 'object' && stationOrName.isNonStop === true) {
    return true;
  }
  const name =
    typeof stationOrName === 'string'
      ? stationOrName
      : stationOrName?.stationName ?? '';
  return NON_STOP_STATION_PATTERN.test(String(name).trim());
}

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
    label: '실시간 정보 지연',
    badgeTone: 'amber',
    description: '실시간 정보가 지연되고 있습니다. 잠시 후 다시 시도해 주세요.',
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

/**
 * Extracts at most 1 closest active bus with valid coordinates per route
 * from station arrival records so STATION mode displays map markers without extra API calls.
 */
export function extractClosestBusesFromArrivals(arrivals = []) {
  if (!Array.isArray(arrivals) || arrivals.length === 0) return [];
  const seenRouteIds = new Set();
  const result = [];

  for (const item of arrivals) {
    if (!item || item.status !== 'RUNNING') continue;
    const buses = [item.firstBus, item.secondBus].map((bus) => {
      const lat = Number(bus?.position?.lat), lng = Number(bus?.position?.lng);
      const position = bus?.position && Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0
        ? { lat, lng } : null;
      return { bus, position };
    });
    const selected = buses.find(({ bus }) => getValidRawEtaSec(bus) !== null) || buses.find(({ position }) => position);
    if (!selected?.position) continue;
    const first = selected.bus;
    const { lat, lng } = selected.position;

    const routeKey = String(item.routeId || item.routeName || '');
    if (routeKey && seenRouteIds.has(routeKey)) continue;
    if (routeKey) seenRouteIds.add(routeKey);

    const vehicleNo = first.vehicleNo || `${item.routeName || 'BUS'}-1`;
    result.push({
      busId: `ARR-${item.routeId}-${vehicleNo}`,
      provider: item.provider || 'GBIS',
      routeId: item.routeId,
      routeName: item.routeName,
      routeType: item.routeType || 'REGULAR',
      vehicleNo,
      position: {
        lat,
        lng,
        bearing: Number.isFinite(Number(first.position?.bearing))
          ? Number(first.position.bearing)
          : 0,
        speedKmh:
          first.position?.speedKmh !== null &&
          first.position?.speedKmh !== undefined &&
          Number.isFinite(Number(first.position.speedKmh)) &&
          Number(first.position.speedKmh) > 0
            ? Number(first.position.speedKmh)
            : null,
        speedSource: first.position?.speedSource || (first.position?.speedKmh != null ? 'ESTIMATED' : null),
      },
      currentStationSeq: first.currentStationSeq ?? null,
      currentStationId: first.currentStationId ?? null,
      currentStationName: first.currentStationName || '',
      crowding: first.crowding || 'UNKNOWN',
      remainSeats: first.remainSeats ?? null,
      isLowFloor: Boolean(first.isLowFloor),
      isLastBus: Boolean(first.isLastBus),
      stopsAway: first.stopsAway ?? null,
      rawEtaSec: first.rawEtaSec ?? null,
      updatedAt: item.fetchedAt || getKstIsoString(),
    });
  }

  return result;
}

const DEFAULT_TIMEOUT_MS = 9000;

// Mock positions and arrivals remain useful offline, but their sample route
// hours must never be presented as an actual timetable.
function withoutMockTimetable(value = {}) {
  return {
    ...value,
    upFirstTime: '', upLastTime: '', downFirstTime: '', downLastTime: '',
    firstTime: '', lastTime: '', peekAlloc: null, nPeekAlloc: null,
    status: 'quota_or_fetch_failed',
    source: null, upcomingTimes: [], directionFallback: false, issue: 'temporary',
    metadataProvider: null,
  };
}

async function fetchServerlessEnvelope(path, queryObj = {}, { signal, timeoutMs = DEFAULT_TIMEOUT_MS, baseUrl } = {}) {
  const cleanQuery = {};
  for (const [key, val] of Object.entries(queryObj)) {
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      cleanQuery[key] = String(val).trim();
    }
  }
  const url = buildFunctionUrl(path, cleanQuery, { baseUrl });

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
      reason: STATUS_META_MAP.FALLBACK.description,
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
 * Search bus routes by route number or keyword (filtered to Seongnam carriers).
 */
function unavailable(reason, data) {
  return { status: DATA_STATUS.NO_BUSES, reason, isFallback: false, fetchedAt: getKstIsoString(), ...data };
}
const emptyOverview = { route: null, stations: [], polyline: [], defaultStation: null };

export async function searchBusRoutes(keyword = '', options = {}) {
  const trimmed = String(keyword || '').trim();
  const restriction = transitRestriction({ keyword: trimmed });
  if (restriction) return unavailable(restriction, { routes: [] });
  if (!trimmed) {
    return {
      status: DATA_STATUS.LIVE,
      reason: null,
      fetchedAt: getKstIsoString(),
      routes: filterSeongnamCarrierRoutes(searchMockRoutes('')),
      isFallback: false,
    };
  }

  const result = await fetchServerlessEnvelope('gbis-route', { keyword: trimmed }, options);

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      routes: filterSeongnamCarrierRoutes(searchMockRoutes(trimmed)),
      isFallback: true,
    };
  }

  const rawRoutes = Array.isArray(result.envelope.data?.routes) ? result.envelope.data.routes : [];
  const routes = filterSeongnamCarrierRoutes(rawRoutes);

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    routes,
    isFallback: false,
  };
}

/**
 * Load nearby Bundang/Seongnam bus stations for IDLE/STATION map discovery.
 */
export async function loadNearbyStations({ lat = 37.3852, lng = 127.1232, bounds = null } = {}, options = {}) {
  const result = await fetchServerlessEnvelope(
    'gbis-station',
    { lat, lng },
    options
  );

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      stations: getMockNearbyStations({ lat, lng, bounds }).filter((st) => !isNonStopStation(st)),
      isFallback: true,
    };
  }

  const rawStations = Array.isArray(result.envelope.data?.stations)
    ? result.envelope.data.stations
    : Array.isArray(result.envelope.data)
      ? result.envelope.data
      : [];

  const visibleStations = rawStations.filter((st) => !isNonStopStation(st));
  const filtered = visibleStations.filter(isSeongnamStation);

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    stations: filtered.length > 0 ? filtered : visibleStations,
    isFallback: false,
  };
}

/**
 * Search Seongnam bus stations by name or mobileNo.
 */
export async function searchStations(keyword = '', options = {}) {
  const restriction = transitRestriction({ keyword });
  if (restriction) return unavailable(restriction, { stations: [] });
  const trimmed = String(keyword || '').trim();
  if (!trimmed) {
    return {
      status: DATA_STATUS.LIVE,
      reason: null,
      fetchedAt: getKstIsoString(),
      stations: [],
      isFallback: false,
    };
  }

  const result = await fetchServerlessEnvelope(
    'gbis-station',
    { keyword: trimmed, directions: options.directions },
    options
  );

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      stations: searchMockStations(trimmed).filter((st) => !isNonStopStation(st)),
      isFallback: true,
    };
  }

  const rawStations = Array.isArray(result.envelope.data?.stations)
    ? result.envelope.data.stations
    : Array.isArray(result.envelope.data)
      ? result.envelope.data
      : [];

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    stations: rawStations.filter((st) => !isNonStopStation(st) && isSeongnamStation(st)),
    isFallback: false,
  };
}

/**
 * Load intersection traffic signals when map zoom >= 15.
 */
export async function loadTrafficSignals(
  { lat = 37.3852, lng = 127.1232, zoom = 14.4, bounds = null } = {},
  options = {}
) {
  if (Number(zoom) < 15) {
    return {
      status: DATA_STATUS.LIVE,
      reason: null,
      fetchedAt: getKstIsoString(),
      signals: [],
      isFallback: false,
    };
  }

  const query = { lat, lng, zoom: Number(zoom).toFixed(2) };
  if (bounds && [bounds.minLat, bounds.maxLat, bounds.minLng, bounds.maxLng].every(Number.isFinite)) {
    query.minLat = bounds.minLat.toFixed(5);
    query.maxLat = bounds.maxLat.toFixed(5);
    query.minLng = bounds.minLng.toFixed(5);
    query.maxLng = bounds.maxLng.toFixed(5);
  }

  const result = await fetchServerlessEnvelope('traffic-signals', query, options);

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      signals: getMockTrafficSignals({ bounds }),
      isFallback: true,
    };
  }

  const signals = Array.isArray(result.envelope.data)
    ? result.envelope.data
    : Array.isArray(result.envelope.data?.signals)
      ? result.envelope.data.signals
      : [];

  return {
    status: DATA_STATUS.LIVE,
    reason: null,
    fetchedAt: result.envelope.fetchedAt || getKstIsoString(),
    signals,
    isFallback: false,
  };
}

/**
 * Load route metadata, stop list, and polyline coordinates.
 */
export async function loadRouteOverview(routeId = DEFAULT_ROUTE_ID, options = {}) {
  const targetRouteId = String(routeId || DEFAULT_ROUTE_ID).trim();
  const restriction = transitRestriction({ ...options, routeId: targetRouteId });
  if (restriction) return unavailable(restriction, emptyOverview);
  const result = await fetchServerlessEnvelope(
    'gbis-route',
    { routeId: targetRouteId },
    options
  );

  if (result.code === 'TRANSIT_RESTRICTED') return unavailable(result.reason, emptyOverview);
  if (!result.ok || !result.envelope.data?.route) {
    const fallback = getMockRouteOverview(targetRouteId);
    if (!fallback.route) return { ...unavailable(STATUS_META_MAP.FALLBACK.description, emptyOverview), status: DATA_STATUS.FALLBACK, isFallback: true };
    const fallbackStations = (fallback.stations || []).filter((s) => !isNonStopStation(s));
    return {
      status: DATA_STATUS.FALLBACK,
      reason: STATUS_META_MAP.FALLBACK.description,
      fetchedAt: getKstIsoString(),
      route: withoutMockTimetable(fallback.route),
      stations: fallbackStations,
      polyline: fallback.polyline,
      defaultStation: pickDefaultStation(fallbackStations, DEFAULT_STATION_ID),
      isFallback: true,
    };
  }

  const { route, stations: rawStations, polyline: rawPolyline } = result.envelope.data;
  if (isBlockedRoute(route) || String(route.routeId) !== targetRouteId) return unavailable(RESTRICTED_NOTICE, emptyOverview);
  const allStations = Array.isArray(rawStations) ? rawStations.filter(s => !isAirportStation(s)) : [];
  const validPolyline =
    Array.isArray(rawPolyline) && rawPolyline.length > 0
      ? rawPolyline
      : allStations
          .filter((s) => s?.position && typeof s.position.lng === 'number' && typeof s.position.lat === 'number')
          .map((s) => [s.position.lng, s.position.lat]);
  const stations = allStations.filter((s) => !isNonStopStation(s));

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
  const restriction = transitRestriction({ ...options, routeId: targetRouteId });
  if (restriction) return unavailable(restriction, { buses: [] });
  const result = await fetchServerlessEnvelope(
    'gbis-location',
    { routeId: targetRouteId },
    options
  );

  if (!result.ok) {
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      buses: [],
      isFallback: true,
    };
  }

  const buses = Array.isArray(result.envelope.data) ? result.envelope.data.filter(b => !isBlockedRoute(b) && !isAirportStation(b) && (!b.routeId || String(b.routeId) === targetRouteId)) : [];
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
  { stationId, routeId = null, stationSeq = null, stationName = '', mobileNo = '', ...hints } = {},
  options = {}
) {
  const restriction = transitRestriction({ ...hints, stationId, routeId, stationName, mobileNo });
  if (restriction) return unavailable(restriction, { arrivals: [] });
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
  if (stationSeq !== null && stationSeq !== undefined && stationSeq !== '') query.stationSeq = stationSeq;
  if (stationName) query.stationName = stationName;
  if (mobileNo) query.mobileNo = mobileNo;

  const result = await fetchServerlessEnvelope('gbis-arrival', query, options);

  if (!result.ok) {
    if (result.code === 'TRANSIT_RESTRICTED') return unavailable(result.reason, { arrivals: [] });
    const mockArrivals = getMockStationArrivals({ stationId, routeId, stationSeq, stationName, mobileNo })
      .map((arrival) => ({ ...arrival, schedule: withoutMockTimetable(arrival.schedule) }));
    return {
      status: DATA_STATUS.FALLBACK,
      reason: result.reason,
      fetchedAt: getKstIsoString(),
      arrivals: mockArrivals,
      isFallback: true,
    };
  }

  const arrivals = Array.isArray(result.envelope.data) ? result.envelope.data.filter(item => !isBlockedRoute(item) && !isAirportStation(item) &&
    (!routeId || String(item.routeId) === String(routeId))) : [];
  const hasActiveVehicle = arrivals.some(
    (item) => item && [item.firstBus, item.secondBus].some((bus) => getValidRawEtaSec(bus) !== null)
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
