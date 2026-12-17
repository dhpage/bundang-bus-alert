/**
 * LocalStorage-backed recent search history helper for routes and stations.
 * Protected with try/catch so SSR/Node.js, private browsing, or quota errors never crash the app.
 */

import { isAirportStation, isBlockedRoute } from './transitPolicy.js';
import { formatDirectionLabel, sanitizeNextStationName } from './directionLabels.js';

const STORAGE_KEY = 'bundang_bus_search_history_v1';
export const MAX_SEARCH_HISTORY = 8;

function getSafeLocalStorage() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeHistoryItem(item) {
  if (!item || typeof item !== 'object') return null;

  const rawType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : '';
  const inferredType =
    rawType === 'route' || rawType === 'station'
      ? rawType
      : item.routeId
        ? 'route'
        : item.stationId
          ? 'station'
          : '';

  if (inferredType === 'route') {
    const routeId = String(item.routeId || item.id || '').trim();
    if (!routeId || isBlockedRoute(item)) return null;
    const routeName = String(item.routeName || '').trim();
    const label = String(item.label || (routeName ? `${routeName}번` : routeId)).trim();
    const stationId = String(item.stationId || '').trim();
    const rawOrder = item.staOrder ?? item.schedule?.staOrder;
    const orderText = String(rawOrder ?? '').trim();
    const staOrder = /^\d+$/.test(orderText) ? Number(orderText) : null;
    return {
      key: `route:${routeId}`,
      type: 'route',
      id: routeId,
      label,
      routeId,
      routeName,
      routeType: String(item.routeType || 'REGULAR').trim().toUpperCase(),
      routeTypeLabel: String(item.routeTypeLabel || '').trim(),
      startStationName: String(item.startStationName || '').trim(),
      endStationName: String(item.endStationName || '').trim(),
      companyName: String(item.companyName || '').trim(),
      regionName: String(item.regionName || '').trim(),
      ...(stationId ? { stationId } : {}),
      ...(stationId && Number.isSafeInteger(staOrder) && staOrder > 0 ? { staOrder } : {}),
      searchedAt:
        typeof item.searchedAt === 'string' && item.searchedAt
          ? item.searchedAt
          : new Date().toISOString(),
    };
  }

  if (inferredType === 'station') {
    const stationId = String(item.stationId || item.id || '').trim();
    if (!stationId || isAirportStation(item)) return null;
    const stationName = String(item.stationName || item.label || stationId).trim();
    const lat = Number(item.position?.lat);
    const lng = Number(item.position?.lng);
    const position =
      Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0
        ? { lat, lng }
        : null;

    return {
      key: `station:${stationId}`,
      type: 'station',
      id: stationId,
      label: stationName,
      stationId,
      stationName,
      mobileNo: String(item.mobileNo || '').trim(),
      regionName: String(item.regionName || '').trim(),
      nextStationName: sanitizeNextStationName(item.nextStationName),
      directionLabel: formatDirectionLabel(item.directionLabel),
      position,
      searchedAt:
        typeof item.searchedAt === 'string' && item.searchedAt
          ? item.searchedAt
          : new Date().toISOString(),
    };
  }

  return null;
}

function saveSearchHistory(items) {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota or private mode storage errors safely
  }
}

export function loadSearchHistory() {
  const storage = getSafeLocalStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const seenKeys = new Set();
    const result = [];
    for (const entry of parsed) {
      const normalized = normalizeHistoryItem(entry);
      if (!normalized || seenKeys.has(normalized.key)) continue;
      seenKeys.add(normalized.key);
      result.push(normalized);
      if (result.length >= MAX_SEARCH_HISTORY) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function addSearchHistoryItem(item) {
  const normalized = normalizeHistoryItem({
    ...item,
    searchedAt: new Date().toISOString(),
  });
  const current = loadSearchHistory();
  if (!normalized) return current;

  const deduped = current.filter((entry) => entry.key !== normalized.key);
  const next = [normalized, ...deduped].slice(0, MAX_SEARCH_HISTORY);
  saveSearchHistory(next);
  return next;
}

export function removeSearchHistoryItem(keyOrItem) {
  let targetKey = '';
  if (typeof keyOrItem === 'string') {
    targetKey = keyOrItem.trim();
  } else if (keyOrItem && typeof keyOrItem === 'object') {
    if (typeof keyOrItem.key === 'string' && keyOrItem.key.trim()) {
      targetKey = keyOrItem.key.trim();
    } else {
      const normalized = normalizeHistoryItem(keyOrItem);
      targetKey = normalized?.key || '';
    }
  }

  const current = loadSearchHistory();
  if (!targetKey) return current;

  const next = current.filter((entry) => entry.key !== targetKey);
  saveSearchHistory(next);
  return next;
}

export function clearSearchHistory() {
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors safely
    }
  }
  return [];
}
