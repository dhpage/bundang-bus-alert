import { isAirportStation, isBlockedRoute } from '../services/transitPolicy.js';
import { useCallback, useEffect, useState } from 'react';
import { useRouteFavorites } from './useRouteFavorites.js';

const STATIONS_KEY = 'bundang-bus:favorites:stations:v1';
const ROUTES_KEY = 'bundang-bus:favorites:routes:v1';

function readList(key, idField) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter((item) => item && item[idField] != null &&
      !(key === STATIONS_KEY ? isAirportStation(item) : isBlockedRoute(item))) : [];
  } catch {
    return [];
  }
}

function persist(key, items) {
  try { window.localStorage.setItem(key, JSON.stringify(items)); } catch { /* Memory remains usable. */ }
}

function sameId(a, b) { return a != null && b != null && String(a) === String(b); }

export function useFavorites() {
  const [favoriteStations, setStations] = useState(() => readList(STATIONS_KEY, 'stationId'));
  const [favoriteRoutes, setRoutes] = useState(() => readList(ROUTES_KEY, 'routeId'));

  useEffect(() => {
    function sync(event) {
      if (event.key === STATIONS_KEY || event.key === null) setStations(readList(STATIONS_KEY, 'stationId'));
      if (event.key === ROUTES_KEY || event.key === null) setRoutes(readList(ROUTES_KEY, 'routeId'));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const update = useCallback((setList, key, idField, value, action) => {
    const id = action === 'remove' ? value : value?.[idField];
    if (id == null || String(id).trim() === '') return;
    if (action !== 'remove' && (key === STATIONS_KEY ? isAirportStation(value) : isBlockedRoute(value))) return;
    setList((previous) => {
      const exists = previous.some((item) => sameId(item[idField], id));
      const next = action === 'remove' || (action === 'toggle' && exists)
        ? previous.filter((item) => !sameId(item[idField], id))
        : exists ? previous : [...previous, value];
      persist(key, next);
      return next;
    });
  }, []);

  const addFavoriteStation = useCallback((station) => update(setStations, STATIONS_KEY, 'stationId', station, 'add'), [update]);
  const removeFavoriteStation = useCallback((id) => update(setStations, STATIONS_KEY, 'stationId', id, 'remove'), [update]);
  const toggleFavoriteStation = useCallback((station) => update(setStations, STATIONS_KEY, 'stationId', station, 'toggle'), [update]);
  const addFavoriteRoute = useCallback((route) => update(setRoutes, ROUTES_KEY, 'routeId', route, 'add'), [update]);
  const removeFavoriteRoute = useCallback((id) => update(setRoutes, ROUTES_KEY, 'routeId', id, 'remove'), [update]);
  const toggleFavoriteRoute = useCallback((route) => update(setRoutes, ROUTES_KEY, 'routeId', route, 'toggle'), [update]);
  const isFavoriteStation = useCallback((id) => favoriteStations.some((item) => sameId(item.stationId, id)), [favoriteStations]);
  const isFavoriteRoute = useCallback((id) => favoriteRoutes.some((item) => sameId(item.routeId, id)), [favoriteRoutes]);
  const routeFavorites = useRouteFavorites();

  return {
    favoriteStations,
    favoriteRoutes,
    isFavoriteStation,
    isFavoriteRoute,
    addFavoriteStation,
    removeFavoriteStation,
    toggleFavoriteStation,
    addFavoriteRoute,
    removeFavoriteRoute,
    toggleFavoriteRoute,
    ...routeFavorites,
  };
}
