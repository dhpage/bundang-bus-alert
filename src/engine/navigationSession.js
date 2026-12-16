import {
  createMobilityState, distanceMeters, point, updateMobility, normalizeRoute,
  estimateRideMinutes, matchingVehicleEta, remainingStops, handleCardBeep,
} from './mobilityTracker.js';
import { distanceToPolylineMeters } from './routeGeometry.js';
import { EVENTS_KEY, updateLedger } from './fareLedger.js';

export const stopName = stop => stop?.stationName || stop?.name || '';
const sameVisit = (a, b) => a && b && a.stationId != null &&
  String(a.stationId) === String(b.stationId) && a.stationSeq === b.stationSeq;

export function busStops(leg) {
  return [leg.boardStation, ...(leg.passStations || []), leg.alightStation]
    .filter((s, i, stops) => s && !sameVisit(s, stops[i - 1]));
}

export function legPath(leg) {
  if (leg?.coordinates?.length >= 2) return leg.coordinates;
  const stops = leg?.mode === 'BUS' ? busStops(leg) : [leg?.from, leg?.to];
  return stops.map(point).filter(Boolean).map(p => [p.lng, p.lat]);
}

export function createNavigation(plan, id, simulated = false) {
  const last = plan.legs.at(-1);
  return {
    id, plan, simulated, index: 0, rides: [], tracker: createMobilityState(),
    destination: last.mode === 'WALK' ? last.to || plan.destination : plan.destination || last.alightStation,
    phase: plan.legs[0].mode === 'WALK' ? 'walk' : 'wait',
    rerouted: false, moved: false, saved: false, choices: [], near: false,
  };
}

export function activeBus(state, plan = state.plan) {
  return plan.legs.slice(state.index).find(l => l.mode === 'BUS');
}

function trackerRoute(leg) {
  return normalizeRoute({
    id: leg.routeId, routeNo: leg.routeName, routeType: leg.routeType,
    stops: busStops(leg), path: legPath(leg),
  });
}

function enterStep(state, index) {
  const leg = state.plan.legs[index];
  return {
    ...state, index, phase: !leg ? 'arrived' : leg.mode === 'WALK' ? 'walk' : 'wait',
    tracker: { ...createMobilityState(), position: state.tracker.position },
    near: false, moved: false, choices: [],
  };
}

export function boardBus(state, now, choice) {
  if (state.phase !== 'wait' && state.phase !== 'walk') return state;
  const index = state.plan.legs.findIndex((l, i) => i >= state.index && l.mode === 'BUS');
  if (index < 0) return state;
  const leg = state.plan.legs[index];
  const route = trackerRoute(leg);
  const ride = {
    id: state.id + '-' + state.rides.length, timestamp: now,
    routeNo: choice?.routeNo || leg.routeName, routeType: choice?.routeType || leg.routeType,
    routeTypeLabel: choice?.routeTypeLabel || leg.routeTypeLabel,
    boardStop: stopName(leg.boardStation), alightStop: '', isTransfer: state.rides.length > 0,
    ...(state.simulated && { navigationDemo: true }),
  };
  return {
    ...state, index, phase: 'ride', near: false, choices: [], moved: false,
    rides: [...state.rides, ride],
    tracker: {
      ...state.tracker, status: 'onboard', selectedRouteId: route.id, routeProgressIndex: 0,
      targetStopId: route.stops.at(-1)?.id, boardStop: route.stops[0],
      offRouteSince: null, deviated: false, prompt: null,
    },
  };
}

export function alightBus(state, now) {
  if (state.phase !== 'ride') return state;
  const leg = state.plan.legs[state.index];
  const ride = {
    ...state.rides.at(-1), alightedAt: now, alightStop: stopName(leg.alightStation),
    distanceMeters: leg.distanceMeters,
  };
  return enterStep({ ...state, rides: [...state.rides.slice(0, -1), ride] }, state.index + 1);
}

export function navigationBeep(state) {
  if (!state || state.simulated || state.phase !== 'ride') return state;
  return { ...state, tracker: handleCardBeep(state.tracker) };
}

function deviation(previous, position, path) {
  const off = path.length > 0 && position.accuracy > 0 && position.accuracy <= 100 &&
    distanceToPolylineMeters([position.lng, position.lat], path) > 250;
  const offRouteSince = off ? previous.offRouteSince ?? position.timestamp : null;
  return { offRouteSince, deviated: off && position.timestamp - offRouteSince >= 30000 };
}

// One sample drives one transition. A new leg never inherits speed evidence or deviation time.
export function advanceNavigation(state, sample, { plan = state.plan, nearby = [], now = Date.now() } = {}) {
  if (state.phase === 'arrived' || !point(sample)) return state;
  const old = state.tracker;
  if (old.position && sample.timestamp <= old.position.timestamp) return state;
  const leg = plan.legs[state.index];
  const bus = activeBus(state, plan);
  const route = bus && trackerRoute(bus);
  const riding = state.phase === 'ride';
  const routes = !route ? [] : riding ? [route] : [route, ...nearby.filter(r => r.id !== route.id)];
  const tracker = updateMobility(old, sample, routes);
  const position = tracker.position;
  const accurate = position.accuracy > 0 && position.accuracy <= 100;
  const target = riding ? bus.alightStation : leg.mode === 'WALK' ? leg.to : bus.boardStation;
  const distance = distanceMeters(position, target);
  const path = state.phase === 'wait' ? [point(target)].filter(Boolean).map(p => [p.lng, p.lat])
    : legPath(leg);
  const progress = riding && (!accurate || distanceToPolylineMeters([position.lng, position.lat], path) > 180)
    ? old.routeProgressIndex : tracker.routeProgressIndex;
  const next = {
    ...state, tracker: { ...tracker, routeProgressIndex: progress, ...deviation(old, position, path) },
    near: accurate && distance <= (riding ? 120 : 80),
  };
  if (!accurate) return next;
  if (state.phase === 'walk' && distance <= (bus ? 65 : 45)) {
    return { ...enterStep(next, state.index + 1), near: true };
  }
  if (riding) {
    const near = next.near && progress >= route.stops.length - 2;
    const walking = position.activity === 'WALKING' && position.speedKmh < 8;
    const stopped = distance <= 40 && position.speedKmh < 2;
    const stoppedAt = stopped ? old.atTargetSince ?? position.timestamp : null;
    next.tracker.atTargetSince = stoppedAt;
    if (near && (walking || (stopped && position.timestamp - stoppedAt >= 8000))) {
      return alightBus(next, now);
    }
    return { ...next, near };
  }
  if (bus && tracker.candidates.some(r => r.id === route.id) &&
      tracker.samples.some(p => distanceMeters(p, bus.boardStation) <= 150)) {
    if (tracker.candidates.length === 1) return boardBus(next, now);
    next.choices = tracker.candidates;
  }
  return next;
}

export function navigationMetrics(state, plan, arrival) {
  const leg = plan.legs[state.index];
  const bus = activeBus(state, plan);
  const tracker = state.tracker;
  if (state.phase === 'ride') {
    const routes = [trackerRoute(bus)];
    const stops = remainingStops(tracker, routes) ?? bus.stopCount ?? routes[0].stops.length - 1;
    const live = matchingVehicleEta(arrival, stops);
    const minutes = estimateRideMinutes(tracker, routes, live) || Math.max(1, Math.ceil(bus.rideSec / 60) || stops * 2);
    return { stops, minutes, transfer: plan.legs.slice(state.index + 1).some(l => l.mode === 'BUS') };
  }
  const distance = distanceMeters(tracker.position, leg?.to || bus?.boardStation);
  const meters = Number.isFinite(distance) ? Math.round(distance) : leg?.mode === 'WALK' ? leg.distanceMeters || 0 : null;
  return { meters, minutes: Math.ceil(meters / 75) };
}

export function replaceNavigation(state, plan, now) {
  const next = createNavigation(plan, state.id, state.simulated);
  // A route change is not evidence that the originally planned alighting stop was reached.
  const rides = state.rides.flatMap(ride => {
    if (ride.alightedAt) return [ride];
    return state.simulated ? [] : [{ ...ride, alightedAt: now }];
  });
  return {
    ...next, rides, destination: state.destination, rerouted: true,
    tracker: { ...next.tracker, position: state.tracker.position },
  };
}

export function saveNavigationRides(storage, rides) {
  if (!rides.length) return;
  const existing = JSON.parse(storage.getItem(EVENTS_KEY) || '[]');
  if (!Array.isArray(existing)) throw new Error('탑승 내역을 읽을 수 없습니다.');
  const byId = new Map(existing.map(row => [row.id, row]));
  for (const ride of rides) byId.set(ride.id, ride);
  storage.setItem(EVENTS_KEY, JSON.stringify([...byId.values()].slice(-200)));
  updateLedger(storage);
}
