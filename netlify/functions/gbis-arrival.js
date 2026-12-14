import {
  RESPONSE_HEADERS,
  errorEnvelope,
  fetchGbisOperation,
  handleEndpointError,
  jsonResponse,
  okEnvelope,
  toKstIsoString,
} from './_lib/gbisClient.js';
import {
  cleanStr,
  getRouteMetadataBundle,
  normalizeArrivals,
} from './_lib/normalizers.js';

/**
 * Core handler logic for /api/gbis-arrival (supports DI for unit testing).
 * - ?stationId=<id> (required)
 * - ?routeId=<id> (optional filter)
 * - ?stationName=<hint> & ?mobileNo=<hint> (optional metadata hints)
 */
export async function executeGbisArrival(event, deps = {}) {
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
  const stationId = cleanStr(query.stationId);
  const routeId = cleanStr(query.routeId);
  const stationNameHint = cleanStr(query.stationName);
  const mobileNoHint = cleanStr(query.mobileNo);

  if (!stationId) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', 'stationId 파라미터는 필수입니다.', false, fetchedAt)
    );
  }

  try {
    const arrivalPromise = fetchGbisOperation({
      servicePath: 'busarrivalservice/v2',
      operation: 'getBusArrivalListv2',
      params: { stationId },
      listKey: 'busArrivalList',
      cacheTtlMs: 0,
      ...deps,
    });

    const routeBundlePromise = routeId
      ? getRouteMetadataBundle(routeId, deps).catch(() => null)
      : Promise.resolve(null);

    const [arrivalRes, routeBundle] = await Promise.all([
      arrivalPromise,
      routeBundlePromise,
    ]);

    if (arrivalRes.empty || arrivalRes.items.length === 0) {
      return jsonResponse(200, okEnvelope([], fetchedAt));
    }

    const filteredItems = routeId
      ? arrivalRes.items.filter((item) => cleanStr(item.routeId) === routeId)
      : arrivalRes.items;

    if (filteredItems.length === 0) {
      return jsonResponse(200, okEnvelope([], fetchedAt));
    }

    const arrivals = normalizeArrivals(filteredItems, {
      stationId,
      stationNameHint,
      mobileNoHint,
      routeBundle,
      fetchedAt,
    });

    return jsonResponse(200, okEnvelope(arrivals, fetchedAt));
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisArrival(event);
}
