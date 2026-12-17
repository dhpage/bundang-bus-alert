import { isBlockedRoute } from './transitPolicy.js';
import { isRouteShape } from '../engine/routeGeometry.js';
import { buildFunctionUrl } from './apiBase.js';

const STORAGE_KEY = 'bundang-route-shapes-v1';
const SHAPE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const FALLBACK_TTL_MS = 60 * 1000;
const MAX_MEMORY_ENTRIES = 64;
const MAX_STORAGE_ENTRIES = 12;
const MAX_STORAGE_CHARS = 512_000;
const ROUTE_ID_PATTERN = /^\d{1,20}$/;

function fallback() {
  return { coordinates: [], geometrySource: 'station_fallback' };
}

function isValidEntry(entry, nowMs) {
  return Number.isFinite(entry?.expiresAt) && entry.expiresAt > nowMs &&
    entry.expiresAt <= nowMs + SHAPE_TTL_MS && isRouteShape(entry.coordinates);
}

function readStored(storage, nowMs) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw || raw.length > MAX_STORAGE_CHARS) return [];
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    return items.filter((pair) => Array.isArray(pair) && typeof pair[0] === 'string' &&
      ROUTE_ID_PATTERN.test(pair[0]) && isValidEntry(pair[1], nowMs));
  } catch {
    return [];
  }
}

function touchStored(storage, entries, routeId, entry) {
  if (!storage || JSON.stringify([[routeId, entry]]).length > MAX_STORAGE_CHARS) return;
  const latest = entries.at(-1);
  if (latest?.[0] === routeId && latest[1].expiresAt === entry.expiresAt) return;
  const next = [...entries.filter(([id]) => id !== routeId), [routeId, entry]].slice(-MAX_STORAGE_ENTRIES);
  while (next.length) {
    const serialized = JSON.stringify(next);
    if (serialized.length <= MAX_STORAGE_CHARS) {
      try {
        storage.setItem(STORAGE_KEY, serialized);
        return;
      } catch {
        // Evict the least recently used entry when storage has reached its quota.
      }
    }
    next.shift();
  }
}

export function createRouteShapeClient({
  fetchImpl = (...args) => globalThis.fetch(...args),
  storage,
  now = Date.now,
  baseUrl,
  timeoutMs = 12000,
} = {}) {
  const memory = new Map();
  const inFlight = new Map();

  function getStorage() {
    try {
      return storage === undefined ? globalThis.localStorage : storage;
    } catch {
      return null;
    }
  }

  function remember(routeId, entry) {
    memory.delete(routeId);
    memory.set(routeId, entry);
    if (memory.size > MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value);
  }

  return async (rawId, route = null) => {
    const routeId = String(rawId ?? '').trim();
    if (!ROUTE_ID_PATTERN.test(routeId) || isBlockedRoute({ routeId, route })) return fallback();
    const nowMs = now();
    const disk = getStorage();
    const cached = memory.get(routeId);
    if (cached?.expiresAt > nowMs) {
      remember(routeId, cached);
      if (!cached.coordinates.length) return fallback();
      touchStored(disk, readStored(disk, nowMs), routeId, cached);
      return { coordinates: cached.coordinates, geometrySource: 'cache' };
    }
    memory.delete(routeId);

    if (inFlight.has(routeId)) return inFlight.get(routeId);
    const entries = readStored(disk, nowMs);
    const saved = entries.find(([id]) => id === routeId)?.[1];
    if (saved) {
      remember(routeId, saved);
      touchStored(disk, entries, routeId, saved);
      return { coordinates: saved.coordinates, geometrySource: 'cache' };
    }

    const load = async () => {
      try {
        const response = await fetchImpl(buildFunctionUrl('gbis-route-shape', { routeId }, { baseUrl }), {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        const envelope = response.ok ? await response.json() : null;
        const { geometrySource, coordinates, expiresAt, routeId: responseId } =
          envelope?.ok === true ? envelope.data ?? {} : {};
        const cacheTime = now();
        const entry = {
          coordinates,
          expiresAt: Number.isFinite(expiresAt) ? Math.min(expiresAt, cacheTime + SHAPE_TTL_MS) : cacheTime + SHAPE_TTL_MS,
        };
        if ((responseId == null || String(responseId) === routeId) &&
            (geometrySource === 'cache' || geometrySource === 'gbis_road') && isValidEntry(entry, cacheTime)) {
          remember(routeId, entry);
          touchStored(disk, readStored(disk, cacheTime), routeId, entry);
          return { coordinates, geometrySource };
        }
      } catch {
        // The itinerary already contains the station geometry for this leg.
      }
      remember(routeId, { coordinates: [], expiresAt: now() + FALLBACK_TTL_MS });
      return fallback();
    };

    const pending = load().finally(() => inFlight.delete(routeId));
    inFlight.set(routeId, pending);
    return pending;
  };
}

export const fetchRouteShape = createRouteShapeClient();
