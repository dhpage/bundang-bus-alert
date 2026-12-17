import { isAirportStation } from '../services/transitPolicy.js';
import { useCallback, useEffect, useState } from 'react';

export const ROUTE_PLANS_KEY = 'bundang-bus:favorites:route-plans:v1';

function normalizeEndpoint(endpoint) {
  if (!endpoint || typeof endpoint !== 'object' || isAirportStation(endpoint)) return null;
  const stationId = endpoint.stationId != null ? String(endpoint.stationId).trim() : '';
  const stationName = String(endpoint.stationName || endpoint.name || '').trim();
  const lat = Number(endpoint.position?.lat ?? endpoint.lat);
  const lng = Number(endpoint.position?.lng ?? endpoint.lng);
  const position =
    Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0
      ? { lat, lng }
      : null;

  if (!stationId && !stationName && !position) return null;

  return {
    stationId: stationId || null,
    stationName: stationName || (position ? '내 위치' : '정류장'),
    mobileNo: endpoint.mobileNo ? String(endpoint.mobileNo) : '',
    directionLabel: endpoint.directionLabel ? String(endpoint.directionLabel) : '',
    position,
  };
}

function endpointKey(endpoint) {
  if (!endpoint) return '';
  if (endpoint.stationId) return `id:${endpoint.stationId}`;
  if (endpoint.position) {
    return `geo:${endpoint.position.lat.toFixed(4)},${endpoint.position.lng.toFixed(4)}`;
  }
  return `name:${endpoint.stationName}`;
}

export function buildRoutePlanId(origin, destination) {
  const normOrigin = normalizeEndpoint(origin);
  const normDest = normalizeEndpoint(destination);
  if (!normOrigin || !normDest) return '';
  return `${endpointKey(normOrigin)}=>${endpointKey(normDest)}`;
}

function normalizeRoutePlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const origin = normalizeEndpoint(plan.origin);
  const destination = normalizeEndpoint(plan.destination);
  if (!origin || !destination) return null;
  const id = String(plan.id || buildRoutePlanId(origin, destination)).trim();
  if (!id) return null;

  return {
    id,
    origin,
    destination,
    sortBy: plan.sortBy || 'FASTEST',
    passengerType: plan.passengerType === 'YOUTH' ? 'YOUTH' : 'ADULT',
    createdAt: plan.createdAt || new Date().toISOString(),
  };
}

function readPlans() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const parsed = JSON.parse(window.localStorage.getItem(ROUTE_PLANS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeRoutePlan).filter(Boolean);
  } catch {
    return [];
  }
}

function persistPlans(plans) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(ROUTE_PLANS_KEY, JSON.stringify(plans));
  } catch {
    /* Memory state remains usable when storage is unavailable. */
  }
}

export function useRouteFavorites() {
  const [favoriteRoutePlans, setFavoriteRoutePlans] = useState(() => readPlans());

  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return undefined;
    function handleStorage(event) {
      if (event.key === ROUTE_PLANS_KEY || event.key === null) {
        setFavoriteRoutePlans(readPlans());
      }
    }
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const addFavoriteRoutePlan = useCallback((plan) => {
    const normalized = normalizeRoutePlan(plan);
    if (!normalized) return;
    setFavoriteRoutePlans((previous) => {
      const exists = previous.some((item) => item.id === normalized.id);
      const next = exists
        ? previous.map((item) => (item.id === normalized.id ? { ...item, ...normalized } : item))
        : [normalized, ...previous];
      persistPlans(next);
      return next;
    });
  }, []);

  const removeFavoriteRoutePlan = useCallback((planOrId) => {
    const targetId =
      typeof planOrId === 'string'
        ? planOrId
        : planOrId?.id || buildRoutePlanId(planOrId?.origin, planOrId?.destination);
    if (!targetId) return;
    setFavoriteRoutePlans((previous) => {
      const next = previous.filter((item) => item.id !== targetId);
      persistPlans(next);
      return next;
    });
  }, []);

  const toggleFavoriteRoutePlan = useCallback((plan) => {
    const normalized = normalizeRoutePlan(plan);
    if (!normalized) return;
    setFavoriteRoutePlans((previous) => {
      const exists = previous.some((item) => item.id === normalized.id);
      const next = exists
        ? previous.filter((item) => item.id !== normalized.id)
        : [normalized, ...previous];
      persistPlans(next);
      return next;
    });
  }, []);

  const isFavoriteRoutePlan = useCallback(
    (originOrPlan, maybeDestination) => {
      const id =
        maybeDestination !== undefined
          ? buildRoutePlanId(originOrPlan, maybeDestination)
          : typeof originOrPlan === 'string'
            ? originOrPlan
            : originOrPlan?.id || buildRoutePlanId(originOrPlan?.origin, originOrPlan?.destination);
      if (!id) return false;
      return favoriteRoutePlans.some((item) => item.id === id);
    },
    [favoriteRoutePlans]
  );

  return {
    favoriteRoutePlans,
    addFavoriteRoutePlan,
    removeFavoriteRoutePlan,
    toggleFavoriteRoutePlan,
    isFavoriteRoutePlan,
  };
}
