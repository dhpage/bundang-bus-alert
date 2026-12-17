import { useEffect, useMemo, useRef, useState } from 'react';
import { loadRouteOverview, loadStationArrivals } from '../services/gbisApi.js';
import { distanceMeters, normalizeRoute } from '../engine/mobilityTracker.js';
import { useMobilitySession } from './useMobilitySession.js';

// Keep live GPS discovery separate from the station and route currently open on screen.
// A station lookup costs several upstream requests, so reuse the last corridor.
const MAX_NEARBY_ROUTES = 8;
const POLL_MS = 20000;

function rideRoute(route, stations, polyline) {
  const path = (polyline || []).map(p => Array.isArray(p) ? { lng: p[0], lat: p[1] } : p);
  return normalizeRoute({ route, stations, path });
}

export function useRideData({ plan, route, stations, polyline, nearbyStations, onReroute, onLocation, navigation }) {
  const [nearbyRoutes, setNearbyRoutes] = useState([]);
  const [arrivals, setArrivals] = useState([]);
  const [stationId, setStationId] = useState(null);
  const lastLookup = useRef(null);
  const pinned = useRef(null);
  const routes = useMemo(() => {
    const byId = new Map(nearbyRoutes.map(r => [r.id, r]));
    if (route) byId.set(String(route.routeId), rideRoute(route, stations, polyline));
    for (const leg of plan?.legs || []) {
      if (leg.mode !== 'BUS') continue;
      // transitGraph returns *intermediate* stops only, even for a one-stop ride.
      const stops = [leg.boardStation, ...(leg.passStations || []), leg.alightStation]
        .filter((stop, i, list) => stop && (!i || stop.stationId !== list[i - 1]?.stationId ||
          stop.stationSeq !== list[i - 1]?.stationSeq));
      byId.set(String(leg.routeId), rideRoute(leg, stops, leg.coordinates));
    }
    if (pinned.current && !byId.has(pinned.current.id)) byId.set(pinned.current.id, pinned.current);
    return [...byId.values()];
  }, [nearbyRoutes, plan, route, stations, polyline]);

  const session = useMobilitySession({ routes, plan, arrivals, onReroute, navigation });
  const live = session.enabled && session.permissions.location === 'granted' && !navigation?.paused;
  const position = live ? (navigation || session.map).position : null;
  const routeId = navigation ? navigation.routeId : live ? session.selectedRouteId : null;
  const target = navigation ? navigation.targetStop : live ? session.map.targetStop : null;
  const targetId = target?.stationId || target?.id;
  const targetSeq = target?.stationSeq;

  useEffect(() => {
    pinned.current = routes.find(r => r.id === routeId) || null;
  }, [routes, routeId]);

  useEffect(() => {
    if (position && (position.accuracy == null || position.accuracy <= 100)) onLocation(position);
  }, [position, onLocation]);

  useEffect(() => {
    if (!live) {
      lastLookup.current = null;
      setStationId(null);
      setNearbyRoutes([]);
      return;
    }
    if (!position || position.accuracy > 100) return;
    if (lastLookup.current && distanceMeters(position, lastLookup.current) < 180 &&
        position.timestamp - lastLookup.current.timestamp < 120000) return;
    let nearest = null, distance = 350;
    for (const stop of nearbyStations) {
      const meters = distanceMeters(position, stop);
      if (meters < distance) { nearest = stop; distance = meters; }
    }
    if (nearest) {
      lastLookup.current = position;
      setStationId({ id: nearest.stationId });
    }
  }, [position, live, nearbyStations]);

  useEffect(() => {
    if (!stationId || !live) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    async function discover() {
      const result = await loadStationArrivals({ stationId: stationId.id }, options);
      if (result.isFallback || controller.signal.aborted) return;
      const ids = new Set(result.arrivals.filter(a => !a.isLinkedArrival && a.routeId)
        .sort((a, b) => Number(!!b.firstBus) - Number(!!a.firstBus)).map(a => String(a.routeId)));
      const found = await Promise.all([...ids].slice(0, MAX_NEARBY_ROUTES).map(async id => {
        const data = await loadRouteOverview(id, options);
        return data.isFallback ? null : rideRoute(data.route, data.stations, data.polyline);
      }));
      if (!controller.signal.aborted) setNearbyRoutes(found.filter(Boolean));
    }
    discover().catch(() => { /* Keep the previous routes during a network interruption. */ });
    return () => controller.abort();
  }, [stationId, live]);

  useEffect(() => {
    setArrivals([]);
    if (!routeId || !targetId) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const result = await loadStationArrivals(
          { stationId: targetId, routeId, stationSeq: targetSeq }, { signal: controller.signal }
        );
        if (!controller.signal.aborted) setArrivals(result.isFallback ? [] : result.arrivals);
      } catch {
        if (!controller.signal.aborted) setArrivals([]);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, POLL_MS);
    }
    poll();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [routeId, targetId, targetSeq]);
  return { ...session, nearbyRoutes, arrivals };
}
