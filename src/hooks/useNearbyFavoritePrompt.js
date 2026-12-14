import { useCallback, useEffect, useRef, useState } from 'react';

export const FAVORITE_PROXIMITY_RADIUS_METERS = 40;
export const FAVORITE_MAX_ACCURACY_METERS = 50;
export const FAVORITE_DWELL_MS = 12000;
export const FAVORITE_DECLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_FIX_AGE_MS = 8000;
const RECHECK_INTERVAL_MS = 4500;
const COOLDOWN_KEY = 'bundang-bus:favorites:declined:v1';

function number(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
export function distanceMeters(a, b) {
  const rad = Math.PI / 180;
  const lat = (b.lat - a.lat) * rad;
  const lng = (b.lng - a.lng) * rad;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(lng / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function getFix(location) {
  const lat = number(location?.lat), lng = number(location?.lng), accuracy = number(location?.accuracy);
  const timestamp = number(location?.timestamp) ?? Date.parse(location?.updatedAt || '');
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
      accuracy === null || accuracy < 0 || accuracy > FAVORITE_MAX_ACCURACY_METERS || !Number.isFinite(timestamp)) return null;
  return { lat, lng, timestamp };
}
function readDeclines() {
  try {
    const value = JSON.parse(window.localStorage.getItem(COOLDOWN_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function nearestStation(fix, stations, favorites, declines, now) {
  const saved = new Set((Array.isArray(favorites) ? favorites : []).map((item) => String(item.stationId)));
  let nearest = null, nearestDistance = Infinity;
  for (const station of Array.isArray(stations) ? stations : []) {
    if (!station?.stationId || saved.has(String(station.stationId))) continue;
    if (now - Number(declines[String(station.stationId)] || 0) < FAVORITE_DECLINE_COOLDOWN_MS) continue;
    const lat = number(station.position?.lat), lng = number(station.position?.lng);
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const dist = distanceMeters(fix, { lat, lng });
    if (dist <= FAVORITE_PROXIMITY_RADIUS_METERS && dist < nearestDistance) { nearest = station; nearestDistance = dist; }
  }
  return nearest;
}

export function useNearbyFavoritePrompt({ userLocation, stations = [], favoriteStations = [], addFavoriteStation, onUserLocationChange } = {}) {
  const [suggestedStation, setSuggestedStation] = useState(null);
  const suggestedRef = useRef(null), dwellRef = useRef(null), sessionRef = useRef(null);
  const declinesRef = useRef(null), fixRef = useRef(null), requestRef = useRef({ pending: false, id: 0, lastAt: 0, denied: false });
  const currentRef = useRef({}), activeRef = useRef(false);
  if (declinesRef.current === null) declinesRef.current = readDeclines();
  currentRef.current = { stations, favoriteStations, addFavoriteStation, onUserLocationChange };

  const clearCandidate = useCallback(() => {
    dwellRef.current = null;
    requestRef.current.id += 1;
    requestRef.current.pending = false;
    if (suggestedRef.current) { suggestedRef.current = null; setSuggestedStation(null); }
  }, []);

  const evaluate = useCallback(() => {
    const now = Date.now(), fix = fixRef.current;
    if (!fix || fix.timestamp > now + 1000) { clearCandidate(); return; }
    if (now - fix.timestamp > MAX_FIX_AGE_MS) {
      // Once shown, do not make a dialog disappear merely because no callback
      // arrived. A failed recheck or an explicit bad/outside fix clears it.
      if (!suggestedRef.current) clearCandidate();
      return;
    }
    if (sessionRef.current) {
      const location = sessionRef.current.position;
      if (location && distanceMeters(fix, location) <= FAVORITE_PROXIMITY_RADIUS_METERS) return;
      sessionRef.current = null;
      clearCandidate();
    }
    const { stations: list, favoriteStations: favorites } = currentRef.current;
    const station = nearestStation(fix, list, favorites, declinesRef.current, now);
    if (!station) { clearCandidate(); return; }
    const id = String(station.stationId), prev = dwellRef.current;
    if (!prev || prev.id !== id || fix.timestamp < prev.lastFix || fix.timestamp - prev.lastFix > MAX_FIX_AGE_MS) {
      if (prev?.id !== id) clearCandidate();
      dwellRef.current = { id, since: fix.timestamp, lastFix: fix.timestamp, fixes: 1 };
      return;
    }
    if (fix.timestamp > prev.lastFix) { prev.lastFix = fix.timestamp; prev.fixes += 1; }
    if (!suggestedRef.current && prev.fixes >= 2 && fix.timestamp - prev.since >= FAVORITE_DWELL_MS) {
      suggestedRef.current = station;
      sessionRef.current = { position: { lat: Number(station.position.lat), lng: Number(station.position.lng) } };
      setSuggestedStation(station);
    }
  }, [clearCandidate]);

  useEffect(() => {
    const fix = getFix(userLocation);
    // External location updates are evaluated immediately, including invalid or
    // out-of-radius updates, rather than waiting for the timer.
    if (!fix || !fixRef.current || fix.timestamp >= fixRef.current.timestamp) {
      fixRef.current = fix;
      if (fix) requestRef.current.denied = false;
      evaluate();
    }
  }, [userLocation, stations, favoriteStations, evaluate]);

  useEffect(() => {
    activeRef.current = true;
    const timer = setInterval(() => {
      evaluate();
      const dwell = dwellRef.current, fix = fixRef.current, request = requestRef.current;
      if (!dwell || !fix || (sessionRef.current && !suggestedRef.current) || request.pending || request.denied ||
          !navigator.geolocation?.getCurrentPosition) return;
      const now = Date.now();
      const dueForDwell = now - dwell.since >= FAVORITE_DWELL_MS && fix.timestamp - dwell.since < FAVORITE_DWELL_MS;
      if (now - request.lastAt < RECHECK_INTERVAL_MS && !dueForDwell) return;
      // Avoid repeated immediate calls if a provider returns a cached timestamp.
      if (dueForDwell && now - request.lastAt < 1500) return;
      request.pending = true;
      request.lastAt = now;
      const id = ++request.id;
      navigator.geolocation.getCurrentPosition((position) => {
        if (!activeRef.current || id !== requestRef.current.id) return;
        requestRef.current.pending = false;
        const location = { lat: position.coords.latitude, lng: position.coords.longitude,
          accuracy: position.coords.accuracy, timestamp: position.timestamp };
        fixRef.current = getFix(location);
        evaluate();
        currentRef.current.onUserLocationChange?.(location);
      }, (error) => {
        if (!activeRef.current || id !== requestRef.current.id) return;
        requestRef.current.pending = false;
        if (error?.code === 1) requestRef.current.denied = true;
        fixRef.current = null;
        clearCandidate();
        currentRef.current.onUserLocationChange?.(null);
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 4500 });
    }, 1000);
    return () => { activeRef.current = false; requestRef.current.id += 1; requestRef.current.pending = false; clearInterval(timer); };
  }, [evaluate, clearCandidate]);

  const acceptSuggestion = useCallback(() => {
    const station = suggestedRef.current;
    if (!station) return;
    currentRef.current.addFavoriteStation?.(station);
    clearCandidate();
  }, [clearCandidate]);
  const dismissSuggestion = useCallback(() => {
    const station = suggestedRef.current;
    if (!station) return;
    declinesRef.current[String(station.stationId)] = Date.now();
    try { window.localStorage.setItem(COOLDOWN_KEY, JSON.stringify(declinesRef.current)); } catch { /* In-memory cooldown still applies. */ }
    clearCandidate();
  }, [clearCandidate]);
  return { suggestedStation, acceptSuggestion, dismissSuggestion };
}
