/**
 * Common API base URL and Netlify Function URL builder for Web + Capacitor hybrid apps.
 * Only reads the public VITE_API_BASE_URL configuration (never any secret keys).
 */

function readRawApiBase(overrideBase) {
  if (overrideBase !== undefined && overrideBase !== null) {
    return String(overrideBase);
  }
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.__VITE_API_BASE_URL__ !== undefined &&
    globalThis.__VITE_API_BASE_URL__ !== null
  ) {
    return String(globalThis.__VITE_API_BASE_URL__);
  }
  try {
    const viteEnvUrl = import.meta.env?.MODE === 'capacitor' ? import.meta.env.VITE_API_BASE_URL : '';
    if (viteEnvUrl !== undefined && viteEnvUrl !== null) {
      return String(viteEnvUrl);
    }
  } catch {
    // Ignore when import.meta.env is unavailable
  }
  return '';
}

/**
 * Returns the normalized API origin without trailing slashes, or "" for same-origin web relative paths.
 */
export function getApiBaseUrl(overrideBase) {
  const raw = readRawApiBase(overrideBase).trim();
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

/**
 * Normalizes a function name or path (e.g. 'gbis-station', '/gbis-station',
 * '/.netlify/functions/gbis-station?foo=1') and safely merges query parameters.
 */
export function buildFunctionUrl(functionNameOrPath, queryParams = null, options = {}) {
  const rawInput = String(functionNameOrPath ?? '').trim();
  const qIndex = rawInput.indexOf('?');
  const rawPath = qIndex >= 0 ? rawInput.slice(0, qIndex) : rawInput;
  const rawExistingQuery = qIndex >= 0 ? rawInput.slice(qIndex + 1) : '';

  const stripped = rawPath
    .replace(/^\/+/, '')
    .replace(/^(?:\.netlify\/functions\/|api\/)+/i, '')
    .replace(/^\/+/, '');

  const canonicalPath = stripped ? `/.netlify/functions/${stripped}` : '/.netlify/functions';

  const searchParams = new URLSearchParams(rawExistingQuery);
  if (queryParams instanceof URLSearchParams) {
    for (const [key, val] of queryParams.entries()) {
      if (val !== null && val !== undefined) {
        searchParams.set(key, String(val));
      }
    }
  } else if (queryParams && typeof queryParams === 'object') {
    for (const [key, val] of Object.entries(queryParams)) {
      if (val !== null && val !== undefined) {
        searchParams.set(key, String(val));
      }
    }
  }

  const queryString = searchParams.toString();
  const baseUrl = getApiBaseUrl(options?.baseUrl);
  const pathWithQuery = queryString ? `${canonicalPath}?${queryString}` : canonicalPath;

  return baseUrl ? `${baseUrl}${pathWithQuery}` : pathWithQuery;
}
