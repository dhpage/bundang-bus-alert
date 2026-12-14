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
  normalizeBusLocations,
} from './_lib/normalizers.js';

/**
 * Core handler logic for /api/gbis-location (supports DI for unit testing).
 * - ?routeId=<id> (required) -> NormalizedBus[]
 */
export async function executeGbisLocation(event, deps = {}) {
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
  const routeId = cleanStr(query.routeId);

  if (!routeId) {
    return jsonResponse(
      400,
      errorEnvelope('INVALID_PARAMETER', 'routeId 파라미터는 필수입니다.', false, fetchedAt)
    );
  }

  try {
    const [locationRes, routeBundle] = await Promise.all([
      fetchGbisOperation({
        servicePath: 'buslocationservice/v2',
        operation: 'getBusLocationListv2',
        params: { routeId },
        listKey: 'busLocationList',
        cacheTtlMs: 0,
        ...deps,
      }),
      getRouteMetadataBundle(routeId, deps).catch(() => null),
    ]);

    if (locationRes.empty || locationRes.items.length === 0) {
      return jsonResponse(200, okEnvelope([], fetchedAt));
    }

    const buses = normalizeBusLocations(locationRes.items, {
      routeId,
      routeBundle,
      queryTime: locationRes.queryTime,
      fetchedAt,
    });

    return jsonResponse(200, okEnvelope(buses, fetchedAt));
  } catch (err) {
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeGbisLocation(event);
}
