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
import { BUNDANG_INTERSECTIONS, correctIntersectionPosition } from '../../src/services/intersectionData.js';
export { BUNDANG_INTERSECTIONS, correctIntersectionPosition } from '../../src/services/intersectionData.js';

const KLID_RTI_BASE_URL = 'https://apis.data.go.kr/B551982/rti';
const KLID_PROBE_TIMEOUT_MS = 1800;
const KLID_FAILURE_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes negative cache when Seongnam live phase is unavailable

let klidUnavailableUntilMs = 0;

const VIEWPORT_BBOX_PADDING_DEG = 0.003;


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
        item.lat >= minLat - VIEWPORT_BBOX_PADDING_DEG &&
        item.lat <= maxLat + VIEWPORT_BBOX_PADDING_DEG &&
        item.lng >= minLng - VIEWPORT_BBOX_PADDING_DEG &&
        item.lng <= maxLng + VIEWPORT_BBOX_PADDING_DEG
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
      const rawIntersectionId = cleanStr(item.intersectionId ?? item.itstId);
      const intersectionId = rawIntersectionId || `41135-${idx + 1}`;
      const intersectionName = cleanStr(item.intersectionName ?? item.itstNm);
      if (lat === null || lng === null || !intersectionName) return null;

      return {
        signalId: `KLID-${intersectionId}`,
        provider: 'KLID',
        intersectionId,
        intersectionName,
        position: correctIntersectionPosition({ intersectionId: rawIntersectionId, intersectionName, position: { lat, lng } }),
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
