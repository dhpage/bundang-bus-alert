import {
  DEFAULT_CACHE_TTL_MS,
  RESPONSE_HEADERS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, isNonStopStationName, normalizeStationList } from './_lib/normalizers.js';
import { isSeongnamStation } from './_lib/seongnamCarriers.js';

function parseOptionalCoord(value) {
  const str = cleanStr(value);
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num === 0) return null;
  return num;
}

function sortStationSearchResults(stations, keyword) {
  const kw = cleanStr(keyword).toLowerCase();
  const cleanKw = kw.replace(/-/g, '');
  if (!kw) return stations;

  const score = (st) => {
    const name = st.stationName.toLowerCase();
    const mobile = st.mobileNo.toLowerCase().replace(/-/g, '');
    if (name === kw || (cleanKw && mobile === cleanKw)) return 0;
    if (name.startsWith(kw) || (cleanKw && mobile.startsWith(cleanKw))) return 1;
    if (name.includes(kw) || (cleanKw && mobile.includes(cleanKw))) return 2;
    return 3;
  };

  return [...stations].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sa - sb;
    return a.stationName.localeCompare(b.stationName, 'ko');
  });
}

/**
 * Core handler logic for /api/gbis-station (supports DI for unit testing).
 * - ?lat=<lat>&lng=<lng> -> mode: "around"
 * - ?keyword=<query>     -> mode: "search"
 */
export async function executeGbisStation(event, deps = {}) {
  const fetchedAt = toKstIsoString();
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
  const keyword = cleanStr(query.keyword);
  const lat = parseOptionalCoord(query.lat);
  const lng = parseOptionalCoord(query.lng);

  const hasAroundParams = query.lat !== undefined || query.lng !== undefined;

  if (!keyword && (lat === null || lng === null)) {
    const msg = hasAroundParams
      ? '유효한 lat, lng 좌표 파라미터가 필요합니다.'
      : 'lat/lng 또는 keyword 파라미터 중 하나는 필수입니다.';
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', msg, false, fetchedAt)
    );
  }

  try {
    if (lat !== null && lng !== null) {
      // Round coordinates slightly (~110m) in query params if desired or keep precise for GBIS while hitting 5-min cache
      const aroundRes = await fetchGbisOperation({
        servicePath: 'busstationservice/v2',
        operation: 'getBusStationAroundListv2',
        params: {
          x: lng.toFixed(4),
          y: lat.toFixed(4),
        },
        listKey: ['busStationAroundList', 'busStationList'],
        cacheTtlMs: DEFAULT_CACHE_TTL_MS,
        ...deps,
      });

      const stations = aroundRes.empty
        ? []
        : normalizeStationList(aroundRes.items).filter(
            (s) => !isNonStopStationName(s.stationName) && isSeongnamStation(s)
          );

      return jsonResponse(
        200,
        okEnvelope(
          {
            mode: 'around',
            stations,
          },
          fetchedAt
        )
      );
    }

    const searchRes = await fetchGbisOperation({
      servicePath: 'busstationservice/v2',
      operation: 'getBusStationListv2',
      params: { keyword },
      listKey: ['busStationList', 'busStationAroundList'],
      cacheTtlMs: DEFAULT_CACHE_TTL_MS,
      ...deps,
    });

    const filtered = searchRes.empty
      ? []
      : normalizeStationList(searchRes.items).filter(
          (s) => !isNonStopStationName(s.stationName) && isSeongnamStation(s)
        );

    const stations = sortStationSearchResults(filtered, keyword);

    return jsonResponse(
      200,
      okEnvelope(
        {
          mode: 'search',
          stations,
        },
        fetchedAt
      )
    );
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisStation(event);
}
