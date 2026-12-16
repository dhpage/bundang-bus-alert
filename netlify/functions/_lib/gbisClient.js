import { XMLParser } from 'fast-xml-parser';

const GBIS_BASE_URL = 'https://apis.data.go.kr/6410000';
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ROUTE_META_CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours
const MAX_CACHE_ENTRIES = 200;

export const RESPONSE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
});

// Warm-instance TTL caches (shared across endpoints in the same function process)
const responseCache = new Map(); // cacheKey -> { expiresAt, value }
const inflightRequests = new Map(); // cacheKey -> Promise
const stationMetaCache = new Map(); // stationId -> { stationName, mobileNo, regionName, position, updatedAtMs }
const routeMetaCache = new Map(); // routeId -> { routeInfo, stations, stationsBySeq, stationsById, updatedAtMs }
const cacheClearHooks = new Set();

/**
 * Custom error representing structured GBIS / gateway / validation failures.
 */
export class GbisError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ retryable?: boolean, statusCode?: number, upstreamCode?: string }} [options]
   */
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'GbisError';
    this.code = code;
    this.retryable = options.retryable ?? true;
    this.statusCode = options.statusCode ?? 502;
    this.upstreamCode = options.upstreamCode ?? null;
  }
}

/**
 * Formats a Date or timestamp into a KST (+09:00) ISO-8601 string.
 * Independent of host OS timezone.
 */
export function toKstIsoString(dateInput = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const ms = Number.isNaN(date.getTime()) ? Date.now() : date.getTime();
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mi = String(kst.getUTCMinutes()).padStart(2, '0');
  const ss = String(kst.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+09:00`;
}

/**
 * Converts GBIS queryTime (e.g. "2026-12-14 10:07:52.123") into KST ISO-8601.
 */
export function parseGbisTimestampToKstIso(queryTime, fallbackIso) {
  const raw = typeof queryTime === 'string' ? queryTime.trim() : '';
  if (!raw) {
    return fallbackIso ?? toKstIsoString();
  }
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2}):(\d{2})/);
  if (match) {
    return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+09:00`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return toKstIsoString(parsed);
  }
  return fallbackIso ?? toKstIsoString();
}

/**
 * Normalizes null, undefined, empty string, single object, or array into an array.
 * Filters out empty primitive placeholders produced by empty XML tags.
 */
export function toArray(value) {
  if (value === null || value === undefined || value === '') {
    return [];
  }
  if (Array.isArray(value)) {
    return value.filter((item) => item !== null && item !== undefined && item !== '');
  }
  if (typeof value === 'object') {
    if ('item' in value && Object.keys(value).length === 1) {
      return toArray(value.item);
    }
    return [value];
  }
  return [];
}

/**
 * Builds a StandardEnvelope success response.
 */
export function okEnvelope(data, fetchedAt = toKstIsoString()) {
  return {
    ok: true,
    provider: 'GBIS',
    fetchedAt,
    data,
    error: null,
  };
}

/**
 * Builds a StandardEnvelope failure response.
 */
export function errorEnvelope(code, message, retryable = true, fetchedAt = toKstIsoString()) {
  return {
    ok: false,
    provider: 'GBIS',
    fetchedAt,
    data: null,
    error: {
      code,
      message,
      retryable,
    },
  };
}

/**
 * Converts an envelope and HTTP status into a Netlify Function JSON response.
 */
export function jsonResponse(statusCode, envelope) {
  return {
    statusCode,
    headers: RESPONSE_HEADERS,
    body: JSON.stringify(envelope),
  };
}

/**
 * Wraps an arbitrary caught error into a safe StandardEnvelope HTTP response.
 */
export function handleEndpointError(err, fetchedAt = toKstIsoString()) {
  if (err instanceof GbisError) {
    // Upstream error text can include request URLs or credentials. Only expose
    // fixed messages while keeping the structured code and retry information.
    const messages = {
      MISSING_API_KEY: 'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.',
      GATEWAY_ERROR: '공공데이터포털 게이트웨이 오류가 발생했습니다.',
      UPSTREAM_ERROR: 'GBIS API 오류가 발생했습니다.',
      UPSTREAM_HTTP_ERROR: 'GBIS API HTTP 오류가 발생했습니다.',
      UPSTREAM_TIMEOUT: 'GBIS API 응답 시간이 초과되었습니다.',
      NETWORK_ERROR: 'GBIS API 네트워크 호출에 실패했습니다.',
      PARSE_ERROR: 'GBIS 응답 파싱에 실패했습니다.',
      INVALID_UPSTREAM_RESPONSE: 'GBIS 응답 형식이 올바르지 않습니다.',
      EMPTY_UPSTREAM_RESPONSE: 'GBIS 응답 본문이 비어 있습니다.',
      RUNTIME_ERROR: 'GBIS 요청을 처리할 수 없는 런타임입니다.',
    };
    const knownCode = Object.hasOwn(messages, err.code);
    return jsonResponse(
      err.statusCode,
      errorEnvelope(
        knownCode ? err.code : 'UPSTREAM_ERROR',
        knownCode ? messages[err.code] : 'GBIS 요청 처리 중 오류가 발생했습니다.',
        err.retryable,
        fetchedAt
      )
    );
  }
  return jsonResponse(500, errorEnvelope(
    'INTERNAL_ERROR', 'GBIS 서버리스 처리 중 예기치 않은 오류가 발생했습니다.', true, fetchedAt
  ));
}

/**
 * Reads only the server-side DATA_GO_KR_API_KEY (Decoding raw key).
 */
export function getDataGoKrApiKey(overrideKey) {
  const raw = overrideKey !== undefined ? overrideKey : process.env.DATA_GO_KR_API_KEY;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Builds a GBIS v2 request URL manually so encodeURIComponent(rawKey) is applied
 * strictly once without URLSearchParams double-encoding.
 */
export function buildGbisUrl(servicePath, operation, params = {}, rawApiKey) {
  const cleanKey = (rawApiKey ?? '').trim();
  if (!cleanKey) {
    throw new GbisError(
      'MISSING_API_KEY',
      'DATA_GO_KR_API_KEY 환경변수가 설정되지 않았습니다.',
      { retryable: false, statusCode: 503 }
    );
  }

  const endpoint = `${GBIS_BASE_URL}/${servicePath}/${operation}`;
  const queryParts = [`serviceKey=${encodeURIComponent(cleanKey)}`];

  for (const [paramKey, paramValue] of Object.entries(params)) {
    if (paramValue === undefined || paramValue === null) continue;
    const strVal = String(paramValue).trim();
    if (!strVal) continue;
    queryParts.push(`${encodeURIComponent(paramKey)}=${encodeURIComponent(strVal)}`);
  }

  return `${endpoint}?${queryParts.join('&')}`;
}

/**
 * Inspects the first non-whitespace character to safely parse JSON or XML.
 */
export function parseRawGbisBody(rawText) {
  if (typeof rawText !== 'string') {
    throw new GbisError('PARSE_ERROR', 'GBIS 응답 본문이 문자열이 아닙니다.', {
      retryable: true,
      statusCode: 502,
    });
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new GbisError('EMPTY_UPSTREAM_RESPONSE', 'GBIS 응답 본문이 비어 있습니다.', {
      retryable: true,
      statusCode: 502,
    });
  }

  const firstChar = trimmed[0];
  if (firstChar === '{' || firstChar === '[') {
    try {
      return JSON.parse(trimmed);
    } catch {
      throw new GbisError('PARSE_ERROR', 'GBIS JSON 응답 파싱에 실패했습니다.', {
        retryable: true,
        statusCode: 502,
      });
    }
  }

  if (firstChar === '<') {
    try {
      return xmlParser.parse(trimmed);
    } catch {
      throw new GbisError('PARSE_ERROR', 'GBIS XML 응답 파싱에 실패했습니다.', {
        retryable: true,
        statusCode: 502,
      });
    }
  }

  throw new GbisError(
    'INVALID_UPSTREAM_RESPONSE',
    'GBIS 응답이 JSON 또는 XML 형식이 아닙니다.',
    { retryable: true, statusCode: 502 }
  );
}

function isRetryableGatewayCode(reasonCode) {
  const nonRetryableCodes = new Set(['10', '12', '20', '22', '30', '31', '32']);
  return !nonRetryableCodes.has(String(reasonCode).trim());
}

function extractGatewayError(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;

  const openApiErr = parsed.OpenAPI_ServiceResponse;
  if (openApiErr && typeof openApiErr === 'object') {
    const header = openApiErr.cmmMsgHeader ?? openApiErr;
    const reasonCode = String(header?.returnReasonCode ?? '').trim();
    const authMsg = String(header?.returnAuthMsg ?? '').trim();
    const errMsg = String(header?.errMsg ?? '').trim();
    const detail = [errMsg, authMsg, reasonCode ? `(code: ${reasonCode})` : '']
      .filter(Boolean)
      .join(' ');
    return new GbisError(
      'GATEWAY_ERROR',
      detail || '공공데이터포털 게이트웨이 오류가 발생했습니다.',
      {
        retryable: isRetryableGatewayCode(reasonCode),
        statusCode: 502,
        upstreamCode: reasonCode || null,
      }
    );
  }

  const root = parsed.response ?? parsed;
  const comHeader = root?.comMsgHeader;
  if (comHeader && typeof comHeader === 'object') {
    const successYn = String(comHeader.successYN ?? '').trim().toUpperCase();
    const returnCode = String(comHeader.returnCode ?? comHeader.returnReasonCode ?? '').trim();
    const errMsg = String(comHeader.errMsg ?? comHeader.returnAuthMsg ?? '').trim();
    const hasFailureFlag = successYn === 'N' || (returnCode !== '' && returnCode !== '0' && returnCode !== '00');
    if (hasFailureFlag || errMsg) {
      return new GbisError(
        'GATEWAY_ERROR',
        errMsg || `공공데이터포털 게이트웨이 오류 (code: ${returnCode || 'UNKNOWN'})`,
        {
          retryable: isRetryableGatewayCode(returnCode),
          statusCode: 502,
          upstreamCode: returnCode || null,
        }
      );
    }
  }

  return null;
}

/**
 * Extracts normalized GBIS result items and metadata from a parsed XML/JSON payload.
 * Treats resultCode === '4' (no results) as a normal empty result rather than an error.
 */
export function extractGbisPayload(parsed, listKey) {
  const gatewayError = extractGatewayError(parsed);
  if (gatewayError) {
    throw gatewayError;
  }

  const root = parsed?.response ?? parsed;
  if (!root || typeof root !== 'object' || !root.msgHeader || typeof root.msgHeader !== 'object') {
    throw new GbisError(
      'INVALID_UPSTREAM_RESPONSE',
      'GBIS 응답에 msgHeader가 존재하지 않습니다.',
      { retryable: true, statusCode: 502 }
    );
  }

  const msgHeader = root.msgHeader;
  const resultCode = String(msgHeader.resultCode ?? '').trim();
  const resultMessage = String(msgHeader.resultMessage ?? '').trim();
  const queryTime = String(msgHeader.queryTime ?? '').trim();

  if (resultCode === '4') {
    return {
      empty: true,
      items: [],
      resultCode,
      resultMessage,
      queryTime,
    };
  }

  if (resultCode !== '0' && resultCode !== '00') {
    throw new GbisError(
      'UPSTREAM_ERROR',
      resultMessage || `GBIS API 오류가 발생했습니다. (resultCode: ${resultCode || 'UNKNOWN'})`,
      {
        retryable: resultCode === '99' || resultCode === '5' || resultCode === '05',
        statusCode: 502,
        upstreamCode: resultCode || null,
      }
    );
  }

  const msgBody = root.msgBody && typeof root.msgBody === 'object' ? root.msgBody : {};
  let rawList = msgBody;
  if (Array.isArray(listKey)) {
    rawList = undefined;
    for (const candidateKey of listKey) {
      if (msgBody[candidateKey] !== undefined && msgBody[candidateKey] !== null && msgBody[candidateKey] !== '') {
        rawList = msgBody[candidateKey];
        break;
      }
    }
  } else if (listKey) {
    rawList = msgBody[listKey];
  }
  const items = toArray(rawList);

  return {
    empty: items.length === 0,
    items,
    resultCode,
    resultMessage,
    queryTime,
  };
}

function getCachedEntry(cacheKey) {
  const entry = responseCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(cacheKey);
    return null;
  }
  return entry.value;
}

function setCachedEntry(cacheKey, value, ttlMs) {
  if (!ttlMs || ttlMs <= 0) return;
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) {
      responseCache.delete(oldestKey);
    }
  }
  responseCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

export function registerCacheClearHook(fn) {
  if (typeof fn === 'function') {
    cacheClearHooks.add(fn);
  }
}

/**
 * Clears all in-memory warm caches (used in unit tests).
 */
export function clearGbisCache() {
  responseCache.clear();
  inflightRequests.clear();
  stationMetaCache.clear();
  routeMetaCache.clear();
  for (const hook of cacheClearHooks) {
    try {
      hook();
    } catch {
      // ignore hook failures
    }
  }
}

export function cacheStationMeta(station) {
  if (!station || !station.stationId) return;
  if (stationMetaCache.size >= MAX_CACHE_ENTRIES * 5) {
    const oldestKey = stationMetaCache.keys().next().value;
    if (oldestKey !== undefined) stationMetaCache.delete(oldestKey);
  }
  stationMetaCache.set(String(station.stationId), {
    stationName: station.stationName || '',
    mobileNo: station.mobileNo || '',
    regionName: station.regionName || '',
    position: station.position ?? null,
    updatedAtMs: Date.now(),
  });
}

export function getCachedStationMeta(stationId) {
  if (!stationId) return null;
  const entry = stationMetaCache.get(String(stationId));
  if (!entry) return null;
  if (Date.now() - entry.updatedAtMs > DEFAULT_CACHE_TTL_MS * 3) {
    stationMetaCache.delete(String(stationId));
    return null;
  }
  return entry;
}

export function cacheRouteMeta(routeId, meta) {
  if (!routeId || !meta) return;
  if (routeMetaCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = routeMetaCache.keys().next().value;
    if (oldestKey !== undefined) routeMetaCache.delete(oldestKey);
  }
  routeMetaCache.set(String(routeId), {
    ...meta,
    updatedAtMs: Date.now(),
  });
}

export function getCachedRouteMeta(routeId) {
  if (!routeId) return null;
  const entry = routeMetaCache.get(String(routeId));
  if (!entry) return null;
  if (Date.now() - entry.updatedAtMs > ROUTE_META_CACHE_TTL_MS) {
    routeMetaCache.delete(String(routeId));
    return null;
  }
  return entry;
}

/**
 * Fetches and parses a GBIS v2 operation with timeout, XML/JSON dual parsing,
 * and optional warm-instance caching.
 */
export async function fetchGbisOperation({
  servicePath,
  operation,
  params = {},
  listKey,
  cacheTtlMs = 0,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey,
}) {
  const resolvedKey = getDataGoKrApiKey(apiKey);
  const requestUrl = buildGbisUrl(servicePath, operation, { ...params, format: 'json' }, resolvedKey);

  const cacheKey = `${servicePath}/${operation}?${Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v).trim()}`)
    .join('&')}`;

  if (cacheTtlMs > 0) {
    const cached = getCachedEntry(cacheKey);
    if (cached) {
      return cached;
    }
    const existingPromise = inflightRequests.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const runFetch = async () => {
    if (typeof fetchImpl !== 'function') {
      throw new GbisError('RUNTIME_ERROR', 'Fetch API를 사용할 수 없는 런타임입니다.', {
        retryable: false,
        statusCode: 500,
      });
    }

    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), timeoutMs);

    let response;
    let rawBody = '';
    try {
      response = await fetchImpl(requestUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
        signal: controller.signal,
      });
      rawBody = await response.text();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new GbisError(
          'UPSTREAM_TIMEOUT',
          `GBIS API(${operation}) 응답 시간이 초과되었습니다.`,
          { retryable: true, statusCode: 504 }
        );
      }
      throw new GbisError(
        'NETWORK_ERROR',
        `GBIS API(${operation}) 네트워크 호출에 실패했습니다.`,
        { retryable: true, statusCode: 502 }
      );
    } finally {
      clearTimeout(timerId);
    }

    if (!rawBody.trim()) {
      const status = response?.status ?? 502;
      throw new GbisError(
        'UPSTREAM_HTTP_ERROR',
        `GBIS API(${operation})가 빈 응답을 반환했습니다. (HTTP ${status})`,
        { retryable: status >= 500 || status === 429, statusCode: 502 }
      );
    }

    const isHttpOk =
      response?.ok !== undefined ? Boolean(response.ok) : (response?.status ?? 200) < 400;

    let parsed;
    try {
      parsed = parseRawGbisBody(rawBody);
    } catch (parseErr) {
      if (!isHttpOk) {
        const status = response?.status ?? 502;
        throw new GbisError(
          'UPSTREAM_HTTP_ERROR',
          `GBIS API(${operation}) HTTP 오류 (status: ${status})`,
          { retryable: status >= 500 || status === 429, statusCode: 502 }
        );
      }
      throw parseErr;
    }

    const payload = extractGbisPayload(parsed, listKey);

    if (!isHttpOk && payload.empty) {
      const status = response?.status ?? 502;
      throw new GbisError(
        'UPSTREAM_HTTP_ERROR',
        `GBIS API(${operation}) HTTP 오류 (status: ${status})`,
        { retryable: status >= 500 || status === 429, statusCode: 502 }
      );
    }

    if (cacheTtlMs > 0) {
      setCachedEntry(cacheKey, payload, cacheTtlMs);
    }

    return payload;
  };

  if (cacheTtlMs > 0) {
    const promise = runFetch().finally(() => {
      inflightRequests.delete(cacheKey);
    });
    inflightRequests.set(cacheKey, promise);
    return promise;
  }

  return runFetch();
}

export { DEFAULT_CACHE_TTL_MS, ROUTE_META_CACHE_TTL_MS };
