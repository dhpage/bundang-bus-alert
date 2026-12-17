const R = 6371000;
export function point(value) {
  const p = Array.isArray(value) ? { lng: value[0], lat: value[1] } : value?.position || value;
  const lat = Number(p?.lat ?? p?.latitude ?? p?.y),
    lng = Number(p?.lng ?? p?.longitude ?? p?.x);
  return Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    lat !== 0 &&
    lng !== 0
    ? { lat, lng }
    : null;
}
export function distanceMeters(a, b) {
  a = point(a);
  b = point(b);
  if (!a || !b) return Infinity;
  const rad = Math.PI / 180,
    dlat = (a.lat - b.lat) * rad,
    dlng = (a.lng - b.lng) * rad;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dlng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function normalizeRoute(entry) {
  const meta = entry?.route || entry || {};
  const rawStops = entry?.stops || entry?.stations || [];
  const physicalId = (s, i) => String(s.stationId ?? s.id ?? i);
  const counts = new Map();
  rawStops.forEach((s, i) => counts.set(physicalId(s, i), (counts.get(physicalId(s, i)) || 0) + 1));
  const stops = rawStops.map((s, i) => ({
    ...s,
    ...(counts.get(physicalId(s, i)) > 1 && s.stationId == null ? { stationId: physicalId(s, i) } : {}),
    id: counts.get(physicalId(s, i)) > 1 ? `__visit__${i}:${encodeURIComponent(physicalId(s, i))}` : String(s.id ?? s.stationId ?? i),
    name: s.name || s.stationName || '정류장',
    ...point(s),
  }));
  return {
    ...entry,
    id: String(meta.id ?? meta.routeId ?? meta.routeNo ?? meta.routeName ?? ''),
    routeNo: String(meta.routeNo ?? meta.routeName ?? meta.name ?? ''),
    stops,
    path: (entry?.path || entry?.geometry || []).map(point).filter(Boolean),
  };
}
const stopId = (stop) => String(stop?.id ?? stop?.stationId ?? '');
const physicalStopId = (stop) => String(stop?.stationId ?? stop?.id ?? '');
const stopSeq = (stop) => stop?.stationSeq ?? stop?.staOrder;
function findPlanStop(route, planned) {
  if (!planned) return null;
  return route?.stops.find((s) => physicalStopId(s) === physicalStopId(planned) &&
    (stopSeq(planned) == null || String(stopSeq(s)) === String(stopSeq(planned)))) || null;
}
function nearestStop(route, position, progress = 0) {
  let index = -1, distance = Infinity;
  route.stops.forEach((stop, i) => {
    if (i < progress) return;
    const d = distanceMeters(position, stop);
    if (d < distance) { index = i; distance = d; }
  });
  if (index >= 0) {
    const physical = physicalStopId(route.stops[index]);
    const earlier = route.stops.findIndex((stop, i) => i >= progress && i < index &&
      physicalStopId(stop) === physical && distanceMeters(position, stop) <= distance + 120);
    if (earlier >= 0) return { index: earlier, distance: distanceMeters(position, route.stops[earlier]) };
  }
  return { index, distance };
}
function lineDistance(p, a, b) {
  const scale = Math.cos((p.lat * Math.PI) / 180),
    x = (p.lng - a.lng) * scale,
    y = p.lat - a.lat,
    dx = (b.lng - a.lng) * scale,
    dy = b.lat - a.lat;
  const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
  return ((Math.hypot(x - t * dx, y - t * dy) * Math.PI) / 180) * R;
}
export function routeDistance(p, route) {
  p = point(p);
  if (!p) return Infinity;
  const path = route.path?.length > 1 ? route.path : route.stops.map(point).filter(Boolean);
  if (path.length === 1) return distanceMeters(p, path[0]);
  let distance = Infinity;
  for (let i = 1; i < path.length; i++) distance = Math.min(distance, lineDistance(p, path[i - 1], path[i]));
  return distance;
}
export function createMobilityState() {
  return {
    samples: [],
    status: 'idle',
    candidates: [],
    selectedRouteId: null,
    targetStopId: null,
    position: null,
    stopCount: 0,
    walkingApproach: false,
    slowNearStop: false,
    offRouteSince: null,
    deviated: false,
    transferPhase: null,
    transferDetected: false,
    beepPhase: null,
    prompt: null,
    boardStop: null,
    planBusIndex: 0,
    activeTripId: null,
    nextRideIsTransfer: false,
  };
}
export function updateMobility(state, sample, rawRoutes = [], plan = null) {
  const p = point(sample);
  if (!p) return state;
  const timestamp = Number.isFinite(Number(sample.timestamp)) ? Number(sample.timestamp) : Date.now();
  if (state.position && timestamp <= state.position.timestamp) return state;
  const speedKmh = Math.max(0, Number(sample.speedKmh) || 0);
  const position = {
    ...p,
    speedKmh,
    heading: Number.isFinite(sample.heading) && sample.heading >= 0 && sample.heading < 360 ? sample.heading : null,
    accuracy: Number(sample.accuracy) || null,
    timestamp,
    activity: String(sample.activity || '').toUpperCase(),
  };
  const samples = [...state.samples, position].filter((s) => timestamp - s.timestamp <= 120000).slice(-40);
  const routes = rawRoutes.map(normalizeRoute).filter((r) => r.id && r.routeNo);
  const nearStop = routes.some((r) => r.stops.some((s) => distanceMeters(position, s) <= 75));
  const recentWalk = samples.filter(
    (s) => s.speedKmh >= 1 && s.speedKmh <= 7 && timestamp - s.timestamp <= 30000,
  );
  const walking =
    position.activity === 'WALKING' ||
    (recentWalk.length >= 3 &&
      recentWalk.at(-1).timestamp - recentWalk[0].timestamp >= 10000 &&
      distanceMeters(recentWalk[0], recentWalk.at(-1)) >= 15);
  const walkingApproach = state.walkingApproach || (walking && nearStop);
  const slowNearStop = nearStop && speedKmh < 7;
  const stopCount = state.stopCount + (slowNearStop && !state.slowNearStop ? 1 : 0);
  const fast = samples.filter((s) => s.speedKmh >= 12 && timestamp - s.timestamp <= 45000);
  const sustained = fast.length >= 3 && fast.at(-1).timestamp - fast[0].timestamp >= 10000;
  const candidates = routes
    .map((route) => {
      const recent = samples.slice(-5);
      const matches = recent.filter((s) => routeDistance(s, route) <= 100).length;
      const trajectory =
        recent.length >= 2 &&
        matches >= 2 &&
        matches / recent.length >= 0.6 &&
        distanceMeters(recent[0], recent.at(-1)) >= 15;
      const signals = { speed: sustained, trajectory, stops: stopCount >= 2, walking: walkingApproach };
      const score = Object.values(signals).filter(Boolean).length;
      return { ...route, score, signals, distance: routeDistance(position, route) };
    })
    .filter((r) => r.distance <= 120 && r.score >= 2 && r.signals.speed && r.signals.trajectory)
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
  let status = state.status;
  if (status !== 'onboard') status = candidates.length ? 'candidate' : 'idle';
  let transferPhase = state.transferPhase,
    transferDetected = state.transferDetected,
    transferWalkSince = state.transferWalkSince;
  const stoppedSince =
    state.selectedRouteId && slowNearStop ? (state.stoppedSince ?? timestamp) : state.stoppedSince;
  if (state.selectedRouteId && slowNearStop) transferPhase = transferPhase || 'stopped';
  if (
    transferPhase === 'stopped' &&
    walking &&
    (position.activity === 'WALKING' || recentWalk.filter((s) => s.timestamp > stoppedSince).length >= 3)
  ) {
    transferPhase = 'walking';
    transferWalkSince = timestamp;
  }
  const afterWalkFast = samples.filter((s) => s.timestamp > transferWalkSince && s.speedKmh >= 12);
  const accelerated =
    afterWalkFast.length >= 3 &&
    afterWalkFast.at(-1).timestamp - afterWalkFast[0].timestamp >= 10000 &&
    afterWalkFast.at(-1).speedKmh > afterWalkFast[0].speedKmh;
  if (
    transferPhase === 'walking' &&
    accelerated &&
    candidates.some((r) => r.id !== (state.selectedRouteId || state.previousRouteId))
  ) {
    transferDetected = true;
    transferPhase = 'detected';
  }
  const selected = routes.find((r) => r.id === state.selectedRouteId);
  const progress = selected && state.status === 'onboard'
    ? nearestStop(selected, position, state.routeProgressIndex ?? 0).index : -1;
  const planPath = (plan?.legs || []).flatMap((leg) => (leg.coordinates || []).map(point).filter(Boolean));
  const plannedRoute = planPath.length > 1 ? { path: planPath, stops: [] } : null;
  const deviationRoute = plannedRoute || selected;
  const off =
    deviationRoute &&
    routeDistance(position, deviationRoute) > 250 &&
    position.accuracy != null &&
    position.accuracy <= 100;
  const offRouteSince = off ? (state.offRouteSince ?? timestamp) : null;
  const deviated = !!off && timestamp - offRouteSince >= 30000;
  const busLegs = (plan?.legs || []).filter((leg) => leg.mode === 'BUS');
  const legIndex = state.planBusIndex || 0;
  const activeLeg = busLegs[legIndex];
  const plannedBoard = activeLeg?.boardStation || (legIndex === 0 ? plan?.boardStop : null);
  const plannedTransfer = legIndex < busLegs.length - 1 ? activeLeg?.alightStation : null;
  const target =
    selected?.stops.find((s) => s.id === state.targetStopId) ||
    (state.selectedRouteId === String(activeLeg?.routeId) ? findPlanStop(selected, activeLeg?.alightStation) || activeLeg?.alightStation : null);
  const targetIndex = selected?.stops.findIndex((s) => s.id === target?.id) ?? -1;
  let prompt = state.prompt;
  if (
    !prompt &&
    target &&
    state.dismissedPrompt !== `alight:${target.id || target.stationId || target.name}` &&
    state.dismissedPrompt !== `transfer:${target.id || target.stationId || target.name}` &&
    distanceMeters(position, target) <= 120 &&
    (targetIndex < 0 || progress >= targetIndex - 1) &&
    state.status === 'onboard'
  )
    prompt = {
      type: plannedTransfer && findPlanStop(selected, plannedTransfer)?.id === target.id ? 'transfer' : 'alight',
      stop: target,
    };
  if (
    !prompt &&
    plannedBoard &&
    state.dismissedPrompt !== `board:${plannedBoard.id || plannedBoard.stationId || plannedBoard.name}` &&
    distanceMeters(position, plannedBoard) <= 120 &&
    state.status !== 'onboard'
  )
    prompt = { type: 'board', stop: plannedBoard };
  return {
    ...state,
    samples,
    position,
    status,
    candidates,
    stopCount,
    walkingApproach,
    slowNearStop,
    transferPhase,
    transferWalkSince,
    transferDetected,
    stoppedSince,
    offRouteSince,
    deviated,
    prompt,
    routeProgressIndex: progress >= 0 ? progress : state.routeProgressIndex,
  };
}
const stopName = (stop) => stop?.name || stop?.stationName || '';
export function selectRoute(state, id, routes = []) {
  const route =
    routes.map(normalizeRoute).find((r) => r.id === String(id)) ||
    state.candidates.find((r) => r.id === String(id));
  if (!route || (state.selectedRouteId === route.id && state.status === 'onboard')) return state;
  const boardStop = route.stops.reduce(
    (best, s) => (distanceMeters(state.position, s) < distanceMeters(state.position, best) ? s : best),
    null,
  );
  return {
    ...state,
    selectedRouteId: route.id,
    previousRouteId: state.selectedRouteId || state.previousRouteId,
    activeTripId: null,
    status: 'onboard',
    boardStop,
    routeProgressIndex: Math.max(0, route.stops.indexOf(boardStop)),
    targetStopId: null,
    dismissedPrompt: null,
    transferDetected: false,
    transferPhase: null,
    stoppedSince: null,
    offRouteSince: null,
    deviated: false,
    prompt: null,
  };
}
export function confirmMobility(state, type, routes = [], plan = null) {
  const legs = (plan?.legs || []).filter((leg) => leg.mode === 'BUS');
  const index = state.planBusIndex || 0,
    leg = legs[index];
  const routeId =
    type === 'board' ? state.selectedRouteId || String(leg?.routeId || '') : state.selectedRouteId;
  const route =
    routes.map(normalizeRoute).find((r) => r.id === routeId) ||
    state.candidates.find((r) => r.id === routeId);
  const matchesLeg = leg && String(leg.routeId) === routeId;
  const dismissedPrompt = state.prompt
    ? `${state.prompt.type}:${stopId(state.prompt.stop) || stopName(state.prompt.stop)}`
    : state.dismissedPrompt;
  if (type === 'board') {
    if (!routeId) return state;
    const board = matchesLeg
      ? findPlanStop(route, leg.boardStation) || leg.boardStation
      : state.boardStop;
    const target = matchesLeg ? findPlanStop(route, leg.alightStation) : null;
    return {
      ...state,
      selectedRouteId: routeId,
      status: 'onboard',
      boardStop: board,
      routeProgressIndex: Math.max(0, route?.stops.indexOf(board) ?? 0),
      targetStopId: target?.id || (matchesLeg ? stopId(leg.alightStation) : state.targetStopId),
      prompt: null,
      dismissedPrompt,
      transferDetected: false,
      transferPhase: null,
      deviated: false,
      offRouteSince: null,
    };
  }
  if (!routeId) return { ...state, prompt: null, transferDetected: false };
  return {
    ...state,
    status: 'idle',
    previousRouteId: routeId,
    selectedRouteId: null,
    targetStopId: null,
    boardStop: null,
    routeProgressIndex: null,
    activeTripId: null,
    planBusIndex: matchesLeg ? index + 1 : index,
    nextRideIsTransfer: type === 'transfer',
    prompt: null,
    dismissedPrompt,
    transferDetected: false,
    transferPhase: null,
    stoppedSince: null,
    beepPhase: null,
    deviated: false,
    offRouteSince: null,
  };
}

export function recordConfirmation(
  events,
  state,
  type,
  routes = [],
  plan = null,
  now = Date.now(),
  id = `${now}-${Math.random().toString(36).slice(2, 8)}`,
) {
  const leg = (plan?.legs || []).filter((item) => item.mode === 'BUS')[state.planBusIndex || 0];
  const routeId = state.selectedRouteId || (type === 'board' ? String(leg?.routeId || '') : '');
  if (!routeId) return { events, activeTripId: state.activeTripId || null };
  const route =
    routes.map(normalizeRoute).find((r) => r.id === routeId) ||
    state.candidates.find((r) => r.id === routeId);
  const list = events.map((event) => ({ ...event }));
  let tripId = state.activeTripId,
    event = list.find((item) => item.id === tripId);
  if (type === 'board' && event) return { events: list, activeTripId: tripId };
  if (!event) {
    tripId = id;
    event = {
      id: tripId,
      timestamp: now,
      routeNo: route?.routeNo || leg?.routeName || '',
      boardStop: stopName(state.boardStop) || stopName(leg?.boardStation),
      alightStop: '',
      isTransfer: !!state.nextRideIsTransfer,
    };
    list.push(event);
  }
  if (type !== 'board')
    event.alightStop =
      stopName(state.prompt?.stop) ||
      stopName(route?.stops.find((s) => s.id === state.targetStopId)) ||
      (String(leg?.routeId) === routeId ? stopName(leg?.alightStation) : '');
  return { events: list.slice(-200), activeTripId: type === 'board' ? tripId : null };
}

export function matchingVehicleEta(arrival, stopsLeft) {
  if (!Number.isInteger(stopsLeft) || stopsLeft < 0) return null;
  const choices = [arrival?.firstBus, arrival?.secondBus]
    .filter(
      (bus) =>
        bus &&
        Number.isFinite(Number(bus.rawEtaSec)) &&
        Number(bus.rawEtaSec) > 0 &&
        bus.stopsAway != null &&
        Number.isFinite(Number(bus.stopsAway)),
    )
    .map((bus) => ({ bus, difference: Math.abs(Number(bus.stopsAway) - stopsLeft) }))
    .sort((a, b) => a.difference - b.difference);
  if (
    !choices.length ||
    choices[0].difference !== 0 ||
    (choices[1] && choices[0].difference === choices[1].difference)
  )
    return null;
  return Number(choices[0].bus.rawEtaSec);
}
export function handleCardBeep(state) {
  if (state.status === 'onboard' && !state.beepPhase)
    return {
      ...state,
      beepPhase: 'alight',
      transferPhase: 'stopped',
      prompt: { type: 'alight', stop: null },
    };
  if (state.beepPhase === 'walking')
    return { ...state, beepPhase: null, transferDetected: true, transferPhase: 'detected' };
  return state;
}
export function markWalkingAfterBeep(state) {
  return state.beepPhase === 'alight' ? { ...state, beepPhase: 'walking', transferPhase: 'walking' } : state;
}
export function remainingStops(state, routes) {
  const route =
    routes.map(normalizeRoute).find((r) => r.id === state.selectedRouteId) ||
    state.candidates.find((r) => r.id === state.selectedRouteId);
  if (!route || !state.position || !state.targetStopId) return null;
  const { index: nearest, distance: d } = nearestStop(route, state.position, state.routeProgressIndex ?? 0);
  const target = route.stops.findIndex((s) => s.id === state.targetStopId);
  if (target < nearest || nearest < 0) return null;
  return target === nearest && nearest > 0 && d > 120 ? 1 : target - nearest;
}

// Estimate the remaining ride from GPS position, the ordered stop geometry and recent speed.
export function estimateRideMinutes(state, routes, liveEtaSec = null) {
  const route =
    routes.map(normalizeRoute).find((r) => r.id === state.selectedRouteId) ||
    state.candidates.find((r) => r.id === state.selectedRouteId);
  if (!route || !state.position || !state.targetStopId) return null;
  let { index: nearest, distance: nearestDistance } = nearestStop(route, state.position, state.routeProgressIndex ?? 0);
  const target = route.stops.findIndex((stop) => stop.id === state.targetStopId);
  if (nearest < 0 || target < nearest) return null;
  let remaining = nearestDistance;
  if (nearest < target && nearest + 1 < route.stops.length) {
    const a = route.stops[nearest],
      b = route.stops[nearest + 1];
    const segment = distanceMeters(a, b),
      toNext = distanceMeters(state.position, b);
    if (segment > 0 && lineDistance(state.position, a, b) < 100 && toNext < segment) {
      remaining = toNext;
      nearest++;
    }
  }
  for (let i = nearest + 1; i <= target; i++) remaining += distanceMeters(route.stops[i - 1], route.stops[i]);
  const recent = state.samples.filter(
    (sample) => sample.speedKmh >= 8 && state.position.timestamp - sample.timestamp <= 90000,
  );
  const speed = recent.length
    ? recent.reduce((sum, sample) => sum + sample.speedKmh, 0) / recent.length
    : state.position.speedKmh || 8;
  if (!Number.isFinite(remaining) || !Number.isFinite(speed) || speed < 1) {
    return Number.isFinite(liveEtaSec) && liveEtaSec > 0 ? Math.max(1, Math.ceil(liveEtaSec / 60)) : null;
  }
  const gpsMinutes = remaining / ((Math.max(8, Math.min(speed, 80)) * 1000) / 60);
  const liveMinutes = Number.isFinite(liveEtaSec) && liveEtaSec > 0 ? liveEtaSec / 60 : null;
  return Math.max(1, Math.ceil(liveMinutes == null ? gpsMinutes : gpsMinutes * 0.5 + liveMinutes * 0.5));
}
