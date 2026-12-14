import {
  GbisError,
  RESPONSE_HEADERS,
  errorEnvelope,
  getDataGoKrApiKey,
  handleEndpointError,
  jsonResponse,
  parseRawGbisBody,
  toArray,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, toFiniteCoord, toOptionalInt } from './_lib/normalizers.js';

const KLID_RTI_BASE_URL = 'https://apis.data.go.kr/B551982/rti';
const KLID_PROBE_TIMEOUT_MS = 1800;
const KLID_FAILURE_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes negative cache when Seongnam live phase is unavailable

let klidUnavailableUntilMs = 0;

/**
 * Key Bundang & Seongnam intersections with verified WGS84 coordinates
 * and deterministic cycle timings (120s ~ 150s) for Canary signal-phase fallback.
 */
export const BUNDANG_INTERSECTIONS = Object.freeze([
  { id: '41135-001', name: '서현역사거리', lat: 37.3851, lng: 127.1235, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 12 },
  { id: '41135-002', name: '서현사거리(분당구청)', lat: 37.3827, lng: 127.1190, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 38 },
  { id: '41135-003', name: '수내사거리', lat: 37.3782, lng: 127.1144, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 65 },
  { id: '41135-004', name: '초림사거리', lat: 37.3788, lng: 127.1211, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 24 },
  { id: '41135-005', name: '효자촌사거리', lat: 37.3768, lng: 127.1394, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 47 },
  { id: '41135-006', name: '이매사거리', lat: 37.3961, lng: 127.1282, direction: 'N_TO_S', cycleSec: 140, greenSec: 62, offsetSec: 81 },
  { id: '41135-007', name: '이매촌한신사거리', lat: 37.3910, lng: 127.1258, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 19 },
  { id: '41135-008', name: '야탑역사거리', lat: 37.4112, lng: 127.1287, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 103 },
  { id: '41135-009', name: '성남터미널사거리', lat: 37.4136, lng: 127.1285, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 54 },
  { id: '41135-010', name: '정자역사거리', lat: 37.3670, lng: 127.1082, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 29 },
  { id: '41135-011', name: '정자일로사거리', lat: 37.3622, lng: 127.1066, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 73 },
  { id: '41135-012', name: '미금역사거리', lat: 37.3499, lng: 127.1089, direction: 'N_TO_S', cycleSec: 150, greenSec: 62, offsetSec: 91 },
  { id: '41135-013', name: '오리역사거리', lat: 37.3396, lng: 127.1091, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 41 },
  { id: '41135-014', name: '판교역사거리', lat: 37.3948, lng: 127.1112, direction: 'E_TO_W', cycleSec: 150, greenSec: 64, offsetSec: 7 },
  { id: '41135-015', name: '판교IC사거리', lat: 37.3988, lng: 127.1008, direction: 'E_TO_W', cycleSec: 150, greenSec: 66, offsetSec: 88 },
  { id: '41135-016', name: '백현사거리', lat: 37.3895, lng: 127.1125, direction: 'N_TO_S', cycleSec: 130, greenSec: 55, offsetSec: 52 },
  { id: '41135-017', name: '서판교사거리', lat: 37.3924, lng: 127.0815, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 33 },
  { id: '41135-018', name: '판교테크노밸리사거리', lat: 37.4013, lng: 127.1088, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 77 },
  { id: '41133-019', name: '모란역사거리', lat: 37.4322, lng: 127.1290, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 115 },
  { id: '41133-020', name: '도촌사거리', lat: 37.4170, lng: 127.1520, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 44 },
]);

function parseOptionalNumber(val) {
  const s = cleanStr(val);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function filterIntersectionsByViewport(intersections, query) {
  const minLat = parseOptionalNumber(query.minLat);
  const maxLat = parseOptionalNumber(query.maxLat);
  const minLng = parseOptionalNumber(query.minLng);
  const maxLng = parseOptionalNumber(query.maxLng);

  if (minLat !== null && maxLat !== null && minLng !== null && maxLng !== null) {
    return intersections.filter(
      (item) =>
        item.lat >= minLat &&
        item.lat <= maxLat &&
        item.lng >= minLng &&
        item.lng <= maxLng
    );
  }

  const lat = parseOptionalNumber(query.lat);
  const lng = parseOptionalNumber(query.lng);
  const zoom = parseOptionalNumber(query.zoom);

  if (lat === null || lng === null) {
    return intersections;
  }

  // Match generous viewport radius by zoom so zooming around Bundang returns nearby intersections
  let radiusMeters = 3500;
  if (zoom !== null) {
    if (zoom >= 16) radiusMeters = 1500;
    else if (zoom >= 15) radiusMeters = 2400;
    else if (zoom >= 14) radiusMeters = 3800;
    else radiusMeters = 7000;
  }

  return intersections.filter(
    (item) => haversineMeters(lat, lng, item.lat, item.lng) <= radiusMeters
  );
}

/**
 * Generates deterministic time-synchronized NormalizedSignal[] for Bundang intersections.
 */
export function buildSimulatedSignals(
  intersections,
  { nowMs = Date.now(), updatedAt = toKstIsoString(nowMs) } = {}
) {
  const nowSec = Math.floor(nowMs / 1000);
  const yellowSec = 4;

  return intersections.map((item) => {
    const cycleSec = item.cycleSec;
    const greenSec = item.greenSec;
    const posInCycle = (((nowSec + item.offsetSec) % cycleSec) + cycleSec) % cycleSec;

    let phaseState = 'RED';
    let remainSec = cycleSec - posInCycle;

    if (posInCycle < greenSec) {
      phaseState = 'GREEN';
      remainSec = greenSec - posInCycle;
    } else if (posInCycle < greenSec + yellowSec) {
      phaseState = 'YELLOW';
      remainSec = greenSec + yellowSec - posInCycle;
    }

    return {
      signalId: `KLID-${item.id}`,
      provider: 'KLID',
      intersectionId: item.id,
      intersectionName: item.name,
      position: {
        lat: item.lat,
        lng: item.lng,
      },
      movementDirection: item.direction,
      phaseState,
      remainSec,
      cycleSec,
      updatedAt,
      isSimulated: true,
    };
  });
}

function mapKlidPhaseState(rawState) {
  const s = cleanStr(rawState).toUpperCase();
  if (s.includes('GREEN') || s.includes('녹')) return 'GREEN';
  if (s.includes('ARROW') || s.includes('좌회전')) return 'ARROW';
  if (s.includes('YELLOW') || s.includes('황') || s.includes('주황')) return 'YELLOW';
  if (s.includes('RED') || s.includes('적')) return 'RED';
  if (s.includes('FLASH') || s.includes('점멸')) return 'FLASHING';
  return 'UNKNOWN';
}

function normalizeKlidSignals(items, updatedAt) {
  return items
    .map((item, idx) => {
      const lat = toFiniteCoord(item.lat ?? item.y ?? item.la);
      const lng = toFiniteCoord(item.lng ?? item.x ?? item.lo);
      const intersectionId = cleanStr(item.intersectionId ?? item.itstId ?? `41135-${idx + 1}`);
      const intersectionName = cleanStr(item.intersectionName ?? item.itstNm);
      if (lat === null || lng === null || !intersectionName) return null;

      return {
        signalId: `KLID-${intersectionId}`,
        provider: 'KLID',
        intersectionId,
        intersectionName,
        position: { lat, lng },
        movementDirection: cleanStr(item.movementDirection) || 'N_TO_S',
        phaseState: mapKlidPhaseState(item.phaseState ?? item.ntStsgColorNm ?? item.stsgNm),
        remainSec: toOptionalInt(item.remainSec ?? item.ntStsgRmdrTime),
        cycleSec: toOptionalInt(item.cycleSec) ?? 140,
        updatedAt,
        isSimulated: false,
      };
    })
    .filter(Boolean);
}

/**
 * Safely probes KLID RTI API for Seongnam-si (41135). Returns null if unavailable or unsubscribed.
 */
async function tryFetchKlidSignals({ fetchImpl = globalThis.fetch, apiKey, updatedAt }) {
  const rawKey = getDataGoKrApiKey(apiKey);
  if (!rawKey || typeof fetchImpl !== 'function') return null;
  if (Date.now() < klidUnavailableUntilMs) return null;

  const url = `${KLID_RTI_BASE_URL}/getSignal?serviceKey=${encodeURIComponent(rawKey)}&ctyCd=41135&type=json&numOfRows=50&pageNo=1`;
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), KLID_PROBE_TIMEOUT_MS);

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json, application/xml, text/xml;q=0.9' },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok || !text.trim()) {
      klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
      return null;
    }
    const parsed = parseRawGbisBody(text);
    const body = parsed?.response?.body ?? parsed?.body ?? parsed?.response?.msgBody ?? {};
    const items = toArray(body?.items ?? body?.item ?? parsed?.data);
    const normalized = normalizeKlidSignals(items, updatedAt);
    if (normalized.length === 0) {
      klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
      return null;
    }
    return normalized;
  } catch {
    klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
    return null;
  } finally {
    clearTimeout(timerId);
  }
}

export function resetKlidSignalCooldown() {
  klidUnavailableUntilMs = 0;
}

/**
 * Core handler logic for /api/traffic-signals (supports DI for unit testing).
 * - ?lat=<lat>&lng=<lng>&zoom=<zoom> (or minLat,maxLat,minLng,maxLng)
 */
export async function executeTrafficSignals(event, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const fetchedAt = toKstIsoString(nowMs);
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...RESPONSE_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      },
      body: '',
    };
  }

  if (method !== 'GET') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};

  try {
    const liveSignals = await tryFetchKlidSignals({
      fetchImpl: deps.fetchImpl,
      apiKey: deps.apiKey,
      updatedAt: fetchedAt,
    });

    if (liveSignals && liveSignals.length > 0) {
      const filteredLive = filterIntersectionsByViewport(
        liveSignals.map((sig) => ({
          ...sig,
          lat: sig.position.lat,
          lng: sig.position.lng,
        })),
        query
      ).map(({ lat: _lat, lng: _lng, ...sig }) => sig);

      return jsonResponse(
        200,
        {
          ok: true,
          provider: 'KLID',
          fetchedAt,
          data: filteredLive,
          error: null,
        }
      );
    }

    const viewportIntersections = filterIntersectionsByViewport(BUNDANG_INTERSECTIONS, query);
    const simulated = buildSimulatedSignals(viewportIntersections, {
      nowMs,
      updatedAt: fetchedAt,
    });

    return jsonResponse(200, {
      ok: true,
      provider: 'KLID',
      fetchedAt,
      data: simulated,
      error: null,
    });
  } catch (err) {
    if (err instanceof GbisError) {
      return handleEndpointError(err, fetchedAt);
    }
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeTrafficSignals(event);
}
