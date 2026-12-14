/** Deterministic, serializable arrival calculation shared with server tools. */
const EARTH_RADIUS_METERS = 6371000;
function nonNegative(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
export function getValidRawEtaSec(bus) {
  return nonNegative(bus?.rawEtaSec);
}
function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function coordinates(point) {
  const lat = finite(Array.isArray(point) ? point[1] : point?.lat);
  const lng = finite(Array.isArray(point) ? point[0] : point?.lng);
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
function distance(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}
function buildRoute(geometry) {
  const points = (Array.isArray(geometry) ? geometry : []).map(coordinates).filter(Boolean);
  const cumulative = [0];
  for (let i = 1; i < points.length; i += 1) cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
  return { points, cumulative };
}
function project(route, position) {
  const target = coordinates(position);
  if (!target || route.points.length < 2) return null;
  let best = null;
  for (let i = 0; i < route.points.length - 1; i += 1) {
    const a = route.points[i], b = route.points[i + 1];
    const x = Math.cos(target.lat * Math.PI / 180);
    const dx = (b.lng - a.lng) * x, dy = b.lat - a.lat;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) continue;
    const t = Math.max(0, Math.min(1, (((target.lng - a.lng) * x * dx) + (target.lat - a.lat) * dy) / lengthSquared));
    const nearest = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
    const offset = distance(target, nearest);
    if (!best || offset < best.offset) best = { offset, along: route.cumulative[i] + distance(a, b) * t, a, b };
  }
  return best;
}
function directionMatches(signal, projection) {
  if (signal.appliesToBusDirection === true) return true;
  if (!projection || typeof signal.movementDirection !== 'string') return false;
  const direction = signal.movementDirection.toUpperCase();
  const dy = projection.b.lat - projection.a.lat;
  const dx = (projection.b.lng - projection.a.lng) * Math.cos(projection.a.lat * Math.PI / 180);
  const expected = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? 'S_TO_N' : 'N_TO_S') : (dx >= 0 ? 'W_TO_E' : 'E_TO_W');
  return direction === expected;
}
function relevant(item, route, start, end, maxOffset = 60) {
  if (item?.affectsRoute === true || item?.isOnRoute === true) return { explicit: true, projection: project(route, item.position) };
  const p = project(route, item?.position);
  if (!p || !start || !end || start.offset > 80 || end.offset > 80 || end.along <= start.along ||
      p.offset > maxOffset || p.along < start.along || p.along > end.along) return null;
  return { explicit: false, projection: p };
}
function fresh(item, nowIso, maxAgeSec) {
  if (!item?.updatedAt || !nowIso) return false;
  const delta = (Date.parse(nowIso) - Date.parse(item.updatedAt)) / 1000;
  return Number.isFinite(delta) && delta >= -10 && delta <= maxAgeSec;
}
function targetFor(arrival, target) {
  if (target && typeof target === 'object') return target;
  if (!arrival || typeof arrival !== 'object') return null;
  return target === 'second' || target === 'secondBus' ? arrival.secondBus : arrival.firstBus ?? (arrival.rawEtaSec !== undefined ? arrival : null);
}

/**
 * The upstream ETA is the baseline. Route geometry is [lng,lat][] and is used
 * to locate signals between bus and stop, not merely near the map viewport.
 * Future V2X signals must have a fresh updatedAt, real phase, and matching
 * movement direction (or appliesToBusDirection:true). Optional traffic entries
 * require affectsRoute:true, measured distance/speeds and a fresh timestamp;
 * intersections require an explicit estimatedDelaySec. Grounded AI estimates
 * may be supplied as {etaSec, confidence, grounded:true}; all contributions
 * are estimates, never substitutes for a missing live arrival.
 */
export function calculateAdjustedEta({ arrival = null, signals = [], incidents = [], targetBus = 'firstBus',
  routeGeometry = [], stationPosition = null, traffic = [], intersections = [], modelEstimate = null, roadContext = null } = {}) {
  const bus = targetFor(arrival, targetBus);
  const raw = nonNegative(bus?.rawEtaSec);
  if (raw === null) return { rawEtaSec: null, adjustedEtaSec: null, predictedSpeedKmh: null, routeDistanceMeters: null, deltaSec: 0, signalPenaltySec: 0, incidentPenaltySec: 0, contextPenaltySec: 0, modelDeltaSec: 0, roadPenaltySec: 0, confidence: 0, factors: [] };
  const rawEtaSec = Math.round(raw);
  const nowIso = arrival?.fetchedAt || bus?.updatedAt || '';
  const route = buildRoute(routeGeometry);
  const start = project(route, bus?.position);
  const end = project(route, stationPosition || arrival?.position);
  const factors = [];
  const seenIntersections = new Set();
  let signalPenaltySec = 0;
  for (const signal of Array.isArray(signals) ? signals : []) {
    if (!signal || signal.isSimulated === true || !fresh(signal, nowIso, 30) || String(signal.phaseState || '').toUpperCase() !== 'RED') continue;
    const relation = relevant(signal, route, start, end, 35);
    if (!relation || !directionMatches(signal, relation.projection)) continue;
    const remain = nonNegative(signal.remainSec);
    if (remain === null) continue;
    const intersectionKey = signal.intersectionId || signal.signalId;
    if (intersectionKey && seenIntersections.has(intersectionKey)) continue;
    if (intersectionKey) seenIntersections.add(intersectionKey);
    let approachSec = nonNegative(signal.approachSec);
    if (approachSec === null && relation.projection && start && end && end.along > start.along) {
      approachSec = rawEtaSec * (relation.projection.along - start.along) / (end.along - start.along);
    }
    if (approachSec === null || approachSec < 0 || approachSec > rawEtaSec) continue;
    const ageSec = Math.max(0, (Date.parse(nowIso) - Date.parse(signal.updatedAt)) / 1000);
    const penalty = Math.max(0, Math.min(90, Math.round(remain - ageSec - approachSec)));
    if (penalty) {
      signalPenaltySec += penalty;
      factors.push({ kind: 'SIGNAL', id: signal.signalId ?? null, label: signal.intersectionName || '교차로 신호', penaltySec: penalty, estimated: true });
    }
  }
  signalPenaltySec = Math.min(180, signalPenaltySec);
  let incidentPenaltySec = 0;
  for (const incident of Array.isArray(incidents) ? incidents : []) {
    if (!incident || incident.isSimulated === true || !relevant(incident, route, start, end, nonNegative(incident.radiusMeters) ?? 60)) continue;
    const delay = nonNegative(incident.estimatedDelaySec);
    const now = Date.parse(nowIso), from = Date.parse(incident.startedAt || ''), to = Date.parse(incident.endsAt || '');
    if (delay === null || !Number.isFinite(now) || (Number.isFinite(from) && from > now) || (Number.isFinite(to) && to < now)) continue;
    const penalty = Math.min(1800, Math.round(delay));
    incidentPenaltySec += penalty;
    factors.push({ kind: 'INCIDENT', id: incident.incidentId ?? null, label: incident.title || '도로 돌발상황', penaltySec: penalty, estimated: true });
  }
  incidentPenaltySec = Math.min(1800, incidentPenaltySec);
  let contextPenaltySec = 0;
  for (const segment of Array.isArray(traffic) ? traffic : []) {
    const kmh = nonNegative(segment?.speedKmh), freeKmh = nonNegative(segment?.referenceSpeedKmh), meters = nonNegative(segment?.distanceMeters);
    if (segment?.affectsRoute !== true || !fresh(segment, nowIso, 120) || !kmh || !freeKmh || !meters || kmh >= freeKmh) continue;
    // Upstream ETA may already include traffic: apply a conservative half-difference.
    const penalty = Math.min(rawEtaSec * 0.5, Math.round((meters / (kmh / 3.6) - meters / (freeKmh / 3.6)) * 0.5));
    contextPenaltySec += penalty;
    factors.push({ kind: 'TRAFFIC', id: segment.id ?? null, penaltySec: penalty, estimated: true });
  }
  for (const crossing of Array.isArray(intersections) ? intersections : []) {
    if (crossing?.affectsRoute !== true || seenIntersections.has(crossing.intersectionId)) continue;
    const delay = nonNegative(crossing.estimatedDelaySec);
    if (delay === null) continue;
    const penalty = Math.min(60, Math.round(delay));
    contextPenaltySec += penalty;
    factors.push({ kind: 'INTERSECTION', id: crossing.intersectionId ?? null, penaltySec: penalty, estimated: true });
  }
  contextPenaltySec = Math.min(rawEtaSec, contextPenaltySec);
  let modelDeltaSec = 0;
  const modelEta = nonNegative(modelEstimate?.etaSec), modelConfidence = nonNegative(modelEstimate?.confidence);
  if (modelEstimate?.grounded === true && modelEta !== null && modelConfidence !== null && modelConfidence <= 1) {
    modelDeltaSec = Math.round((modelEta - rawEtaSec) * Math.min(0.35, modelConfidence * 0.35));
    modelDeltaSec = Math.max(-Math.round(rawEtaSec * 0.5), Math.min(rawEtaSec, modelDeltaSec));
    factors.push({ kind: 'MODEL', deltaSec: modelDeltaSec, estimated: true });
  }
  // Route polyline length, rather than straight-line distance, captures bends
  // and is a lower bound when the source contains only stop-to-stop segments.
  const routeDistanceMeters = start && end && start.offset <= 80 && end.offset <= 80 && end.along > start.along
    ? Math.round(end.along - start.along) : null;
  const withoutRoad = Math.max(0, rawEtaSec + signalPenaltySec + incidentPenaltySec + contextPenaltySec + modelDeltaSec);
  const speedLimit = nonNegative(roadContext?.speedLimitKmh);
  const minimumTravelSec = routeDistanceMeters && speedLimit > 0 && speedLimit <= 130
    ? Math.ceil(routeDistanceMeters / (speedLimit / 3.6)) : 0;
  const roadPenaltySec = Math.max(0, minimumTravelSec - withoutRoad);
  if (roadPenaltySec) factors.push({ kind: 'ROAD', label: '경로 거리·제한속도', penaltySec: roadPenaltySec, estimated: true });
  const adjustedEtaSec = withoutRoad + roadPenaltySec;
  const speed = routeDistanceMeters && adjustedEtaSec > 0 ? routeDistanceMeters / adjustedEtaSec * 3.6 : null;
  const predictedSpeedKmh = speed !== null && speed >= 0 && speed <= 130 ? Math.round(speed) : null;
  const deltaSec = adjustedEtaSec - rawEtaSec;
  const validStates = new Set(['GREEN', 'ARROW', 'YELLOW', 'RED', 'FLASHING']);
  const knownSignalCount = (Array.isArray(signals) ? signals : []).filter((signal) => validStates.has(String(signal?.phaseState || '').toUpperCase())).length;
  const severityPenalty = { LOW: 0.03, MODERATE: 0.06, HIGH: 0.1, CRITICAL: 0.15 };
  const incidentDrop = (Array.isArray(incidents) ? incidents : []).reduce((total, incident) => {
    if (!incident || typeof incident !== 'object') return total;
    return total + (severityPenalty[String(incident.severity || '').toUpperCase()] ?? 0.06);
  }, 0);
  let confidence = rawEtaSec <= 300 ? 0.91 : rawEtaSec <= 900 ? 0.86 : 0.8;
  if (bus.stopsAway == null) confidence -= 0.04;
  if (knownSignalCount > 0) confidence += 0.04;
  confidence -= Math.min(0.3, incidentDrop);
  confidence = Math.round(Math.max(0.35, Math.min(0.98, confidence)) * 100) / 100;
  return { rawEtaSec, adjustedEtaSec, predictedSpeedKmh, routeDistanceMeters, deltaSec, signalPenaltySec, incidentPenaltySec, contextPenaltySec, modelDeltaSec, roadPenaltySec, confidence, factors };
}
