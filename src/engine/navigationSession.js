import {
  createMobilityState, distanceMeters, point, updateMobility, normalizeRoute,
  estimateRideMinutes, matchingVehicleEta, handleCardBeep,
} from './mobilityTracker.js';
import { distanceToPolylineMeters } from './routeGeometry.js';
import { boardingEvidence, routeProgress, trackRide } from './navigationProgress.js';
import { EVENTS_KEY, LEDGER_KEY, RIDERS, emptyLedger, mergeConfirmations, priceRides, updateLedger } from './fareLedger.js';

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

export function createNavigation(plan, id, rider) {
  const last = plan.legs.at(-1);
  return {
    id, plan, rider, index: 0, rides: [], tracker: createMobilityState(),
    destination: last.mode === 'WALK' ? last.to || plan.destination : plan.destination || last.alightStation,
    phase: plan.legs[0].mode === 'WALK' ? 'walk' : 'wait',
    rerouted: false, saved: false, choices: [], near: false,
  };
}

export function activeBus(state, plan = state.plan) {
  return plan.legs.slice(state.index).find(l => l.mode === 'BUS');
}

const routeCache = new WeakMap();
function trackerRoute(leg) {
  if (!routeCache.has(leg)) routeCache.set(leg, normalizeRoute({
    id: leg.routeId, routeNo: leg.routeName, routeType: leg.routeType,
    stops: busStops(leg), path: legPath(leg),
  }));
  return routeCache.get(leg);
}

function enterStep(state, index) {
  const leg = state.plan.legs[index];
  return {
    ...state, index, phase: !leg ? 'arrived' : leg.mode === 'WALK' ? 'walk' : 'wait',
    tracker: { ...createMobilityState(), position: state.tracker.position },
    near: false, choices: [], evidence: null,
  };
}

function boardBus(state, leg, now, evidence) {
  const route = trackerRoute(leg);
  const anchor = evidence?.anchor ?? state.tracker.position;
  const ride = {
    id: state.id + '-' + state.rides.length, timestamp: evidence?.since ?? now,
    routeNo: leg.routeName, routeType: leg.routeType, rider: state.rider,
    routeTypeLabel: leg.routeTypeLabel || '', boardStop: stopName(leg.boardStation),
    alightStop: '', isTransfer: state.rides.length > 0,
  };
  const tracker = {
    ...state.tracker, status: 'onboard', selectedRouteId: route.id, routeProgressIndex: 0,
    targetStopId: route.stops.at(-1)?.id, boardStop: route.stops[0], anchor,
    offRouteSince: null, deviated: false, prompt: null, atTargetSince: null,
  };
  return {
    ...state, phase: 'ride', near: false, choices: [], evidence: null,
    rides: [...state.rides, ride],
    tracker: trackRide(tracker, routeProgress(leg, route), anchor, tracker.position),
  };
}

export function confirmedRides(state, now) {
  if (state.phase !== 'ride') return state.rides;
  const ride = state.rides.at(-1);
  const { riddenMeters, lastOnRoute } = state.tracker;
  const partial = { ...ride, alightedAt: Math.max(ride.timestamp, lastOnRoute?.timestamp ?? now),
    distanceMeters: riddenMeters ?? 0, distanceSource: 'gps' };
  return [...state.rides.slice(0, -1), partial];
}

function alightBus(state, leg, now) {
  const rides = confirmedRides(state, now);
  rides.at(-1).alightStop = stopName(leg.alightStation);
  rides.at(-1).alightedAt = now;
  return enterStep({ ...state, rides }, state.index + 1);
}

export function navigationBeep(state) {
  if (state?.phase !== 'ride') return state;
  return { ...state, tracker: handleCardBeep(state.tracker) };
}

function deviation(previous, position, path) {
  const off = path.length > 0 && distanceToPolylineMeters([position.lng, position.lat], path) > 250;
  const offRouteSince = off ? previous.offRouteSince ?? position.timestamp : null;
  return { offRouteSince, deviated: off && position.timestamp - offRouteSince >= 30000 };
}

export function navigationFixError(fix, now) {
  if (!point(fix) || !Number.isFinite(fix.timestamp)) return 'GPS 위치를 확인할 수 없습니다. 위치 권한을 확인해 주세요.';
  if (now - fix.timestamp > 20000 || fix.timestamp > now + 2000) return '최신 GPS 위치를 기다리고 있습니다.';
  if (!(fix.accuracy > 0 && fix.accuracy <= 50)) return 'GPS 정확도가 낮습니다. 위치가 정확해진 뒤 다시 시도해 주세요.';
  return '';
}

function stepTarget(state, plan) {
  const leg = plan.legs[state.index];
  if (state.phase === 'ride') return { stop: leg.alightStation, radius: 100 };
  if (state.phase === 'wait') return { stop: leg.boardStation, radius: 80 };
  return { stop: leg.to, radius: activeBus(state, plan) ? 65 : 45 };
}

// All user-facing progression actions, including an overlapping route selection,
// check the current fix. An observed departure can replace proximity at boarding.
export function manualNavigationStep(state, { plan = state.plan, now = Date.now(), choice } = {}) {
  if (state.phase === 'arrived') return { state };
  const { position } = state.tracker;
  const error = state.fixError || navigationFixError(position, now);
  if (error) return { state, error };
  const { stop, radius } = stepTarget(state, plan);
  const distance = distanceMeters(position, stop);
  if (!Number.isFinite(distance)) return { state, error: '다음 단계의 위치를 확인할 수 없습니다. 경로를 다시 찾아보세요.' };
  const evidence = choice && state.choices.some(c => c.id === choice.id) && state.evidence;
  if (!evidence && distance > radius) {
    const name = stopName(stop) || '다음 지점';
    const suffix = state.phase === 'walk' && !activeBus(state, plan) || name.endsWith('정류장') ? '' : ' 정류장';
    return { state, error: '아직 다음 단계 위치에 도달하지 않았습니다 (' + name + suffix + '까지 약 ' + Math.round(distance) + 'm 남음)' };
  }
  if (state.phase === 'walk') return { state: enterStep(state, state.index + 1) };
  const leg = plan.legs[state.index];
  if (state.phase === 'ride') {
    const path = routeProgress(leg, trackerRoute(leg));
    if (!state.tracker.onPath || path.length - state.tracker.along > 150) {
      return { state, error: '아직 다음 단계 위치에 도달하지 않았습니다. 하차 정류장의 진행 방향을 확인해 주세요.' };
    }
    return { state: alightBus(state, leg, now) };
  }
  if (state.choices.length && !evidence) return { state, error: '실제로 탑승한 버스를 선택하세요.' };
  if (!choice || choice.id === String(leg.routeId)) return { state: boardBus(state, leg, now, evidence) };

  const stops = choice.stops;
  const from = stops.findIndex(s => String(s.stationId ?? s.id) === String(leg.boardStation.stationId));
  const to = stops.findIndex((s, i) => i > from && String(s.stationId ?? s.id) === String(leg.alightStation.stationId));
  if (from < 0 || to < 0) return { state, error: '선택한 버스의 하차 지점을 확인할 수 없습니다. 경로를 다시 찾아보세요.' };
  const replacement = {
    ...leg, routeId: choice.id, routeName: choice.routeNo, routeType: choice.route?.routeType ?? choice.routeType,
    routeTypeLabel: choice.route?.routeTypeLabel ?? choice.routeTypeLabel,
    boardStation: stops[from], alightStation: stops[to], stopCount: to - from,
    passStations: stops.slice(from + 1, to), coordinates: [], geometrySource: 'station_fallback', distanceMeters: null,
  };
  replacement.coordinates = legPath(replacement);
  const next = { ...state, plan: { ...state.plan, legs: state.plan.legs.map((l, i) => i === state.index ? replacement : l) } };
  return { state: boardBus(next, replacement, now, evidence) };
}

// One fix drives at most one transition. Never carry speed or dwell evidence across legs.
export function advanceNavigation(state, sample, { plan = state.plan, nearby = [], now = Date.now() } = {}) {
  if (state.phase === 'arrived') return state;
  const old = state.tracker;
  if (old.position && sample.timestamp <= old.position.timestamp) return state;
  const fixError = navigationFixError(sample, now);
  if (fixError) return {
    ...state, fixError, near: false, choices: [], evidence: null,
    tracker: { ...old, samples: [], atTargetSince: null, offRouteSince: null, deviated: false },
  };
  const leg = plan.legs[state.index];
  const bus = activeBus(state, plan);
  const route = bus && trackerRoute(bus);
  const riding = state.phase === 'ride';
  const routes = !route ? [] : riding ? [route] : [route, ...nearby.filter(r => r.id !== route.id)];
  const tracker = updateMobility(old, sample, routes);
  const position = tracker.position;
  const { stop, radius } = stepTarget(state, plan);
  const distance = distanceMeters(position, stop);
  const path = state.phase === 'wait' ? [point(stop)].filter(Boolean).map(p => [p.lng, p.lat]) : legPath(leg);
  const next = {
    ...state, fixError: '', near: distance <= radius,
    tracker: { ...tracker, ...deviation(old, position, path) },
  };
  if (state.phase === 'wait') {
    const evidence = boardingEvidence(tracker, leg, routeProgress(leg, route));
    if (evidence && tracker.candidates.some(r => r.id === route.id)) {
      if (tracker.candidates.length === 1) return boardBus(next, bus, now, evidence);
      return { ...next, choices: tracker.candidates, evidence };
    }
    if (state.evidence && (next.tracker.deviated || now - state.evidence.since > 90000)) {
      return { ...next, choices: [], evidence: null };
    }
    return next;
  }
  if (riding) {
    const path = routeProgress(bus, route);
    next.tracker = trackRide({ ...next.tracker, routeProgressIndex: old.routeProgressIndex },
      path, old.anchor, position);
    next.near &&= next.tracker.onPath && path.length - next.tracker.along <= 150;
  }
  const stopped = position.speedKmh < 2 && distance <= 40;
  const walking = position.speedKmh < 8 && position.activity === 'WALKING';
  const atTarget = next.near && (walking || stopped);
  const continuous = old.position && position.timestamp - old.position.timestamp <= 20000;
  const since = (continuous ? old.atTargetSince : null) ?? position.timestamp;
  next.tracker.atTargetSince = atTarget ? since : null;
  const dwell = riding ? 8000 : 4000;
  if (atTarget && (position.timestamp - since >= dwell || (riding && walking && tracker.beepPhase))) {
    return riding ? alightBus(next, leg, now) : enterStep(next, state.index + 1);
  }
  return next;
}

export function navigationMetrics(state, plan, arrival) {
  const leg = plan.legs[state.index];
  const bus = activeBus(state, plan);
  const tracker = state.tracker;
  if (state.phase === 'ride') {
    const routes = [trackerRoute(bus)];
    const stops = Math.max(0, routes[0].stops.length - 1 - (tracker.routeProgressIndex ?? 0));
    const live = matchingVehicleEta(arrival, stops);
    const minutes = estimateRideMinutes(tracker, routes, live) || Math.max(1, Math.ceil(bus.rideSec / 60) || stops * 2);
    return { stops, minutes, transfer: plan.legs.slice(state.index + 1).some(l => l.mode === 'BUS') };
  }
  const distance = distanceMeters(tracker.position, leg?.to || bus?.boardStation);
  const meters = Number.isFinite(distance) ? Math.round(distance) : leg?.mode === 'WALK' ? leg.distanceMeters || 0 : null;
  return { meters, minutes: Math.ceil(meters / 75) };
}

export function replaceNavigation(state, plan, now) {
  const next = createNavigation(plan, state.id, state.rider);
  return {
    ...next, rides: confirmedRides(state, now), destination: state.destination, rerouted: true,
    tracker: { ...next.tracker, position: state.tracker.position },
  };
}

export function navigationRider(storage, selected) {
  if (Object.hasOwn(RIDERS, selected)) return selected;
  try {
    const rider = JSON.parse(storage.getItem(LEDGER_KEY))?.rider;
    if (Object.hasOwn(RIDERS, rider)) return rider;
  } catch { /* The preview can still show the default fare if storage is unavailable. */ }
  return 'adult';
}

export function previewNavigationRides(storage, rides) {
  let ledger = emptyLedger();
  try {
    const raw = storage.getItem(LEDGER_KEY);
    if (raw) ledger = JSON.parse(raw);
  } catch { /* Save reports any storage failure and keeps the trip open. */ }
  const ids = new Set(rides.map(r => r.id));
  return priceRides(mergeConfirmations(ledger, rides).rows).filter(r => ids.has(r.id));
}

export function saveNavigationRides(storage, rides) {
  if (!rides.length) return;
  const raw = storage.getItem(EVENTS_KEY);
  const existing = JSON.parse(raw || '[]');
  if (!Array.isArray(existing)) throw new Error('탑승 내역을 읽을 수 없습니다.');
  const byId = new Map(existing.map(row => [row.id, row]));
  for (const ride of rides) byId.set(ride.id, ride);
  storage.setItem(EVENTS_KEY, JSON.stringify([...byId.values()].slice(-200)));
  try {
    updateLedger(storage);
  } catch (error) {
    if (raw == null) storage.removeItem(EVENTS_KEY);
    else storage.setItem(EVENTS_KEY, raw);
    throw error;
  }
}
