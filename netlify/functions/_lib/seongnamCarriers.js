import { SEONGNAM_CARRIERS as carriers } from '../../../src/services/seongnamCarriers.js';
import { isSupportedRoute, isBlockedRoute } from '../../../src/services/transitPolicy.js';
import { cleanStr, getRouteMetadataBundle } from './normalizers.js';
import { getCachedRouteMeta } from './gbisClient.js';
export { isSeongnamStation } from '../../../src/services/seongnamCarriers.js';
export { isSeongnamCarrier as isAllowedSeongnamCarrier, normalizeCarrierName } from '../../../src/services/transitPolicy.js';
export const SEONGNAM_CARRIERS = Object.freeze(carriers.map(c => c.normalized));

/**
 * Runs async tasks with a strict concurrency cap while preserving order.
 */
export async function runWithConcurrency(items, limit = 5, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(runners);
  return results;
}

// Only server records and GBIS responses can authorize an ID. Query hints may veto it.
export function knownRoute(routeId) {
  const routeInfo = getCachedRouteMeta(cleanStr(routeId))?.routeInfo;
  return isSupportedRoute({ routeId, routeInfo });
}

/**
 * Final v5.0 rule (see src/services/transitPolicy.js routeDecision):
 * - airport / catalogued other-region IDs are rejected with zero GBIS calls;
 * - catalogued Seongnam IDs pass without a lookup;
 * - uncatalogued IDs are looked up once (route info cached 3h) and pass only when the
 *   GBIS carrier is a Seongnam carrier. A Seongnam stop never grants a licence.
 */
export async function loadSupportedRouteBundle(routeId, deps = {}, candidate = null) {
  const id = cleanStr(routeId);
  if (!id || isBlockedRoute({ routeId: id }) || (candidate && isBlockedRoute(candidate))) return null;
  const bundle = await getRouteMetadataBundle(id, deps, candidate);
  if (!bundle) return null;
  return isSupportedRoute({ ...(candidate || {}), routeId: id, routeInfo: bundle.routeInfo }) ? bundle : null;
}

// Synchronous veto without network access: catalogued airport / other-region IDs, or a cached
// GBIS routeInfo naming another region's carrier.
export function knownBlockedRoute(routeId) {
  const id = cleanStr(routeId);
  return !id || isBlockedRoute({ routeId: id, routeInfo: getCachedRouteMeta(id)?.routeInfo });
}

export async function isRouteAccessible(routeId, deps = {}) {
  const id = cleanStr(routeId);
  if (!id || isBlockedRoute({ routeId: id })) return false;
  if (knownRoute(id)) return true;
  return Boolean(await loadSupportedRouteBundle(id, deps));
}

export async function evaluateSeongnamRouteEligibility(candidate, deps = {}) {
  const routeId = cleanStr(candidate?.routeId);
  if (!routeId || isBlockedRoute(candidate)) return { isEligible: false };
  const routeBundle = await loadSupportedRouteBundle(routeId, deps, candidate);
  if (!routeBundle) return { isEligible: false };
  const companyName = cleanStr(routeBundle.routeInfo?.companyName || candidate.companyName);
  return { isEligible: true, candidate, companyName, routeBundle };
}

export async function filterEligibleSeongnamRoutes(candidates = [], deps = {}, { concurrency = 5 } = {}) {
  const evaluated = await runWithConcurrency(candidates, concurrency,
    candidate => evaluateSeongnamRouteEligibility(candidate, deps));
  return evaluated.filter(entry => entry.isEligible);
}
