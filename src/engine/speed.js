/** Pure speed estimation; inputs and outputs are serializable in browser and Node. */
const EARTH_RADIUS_METERS = 6371000;
const MIN_ELAPSED_SEC = 4;
const MAX_ELAPSED_SEC = 600;
const MAX_SPEED_KMH = 95;
const MOVED_THRESHOLD_METERS = 8;
const ESTIMATE_MAX_AGE_MS = 45000;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function timestamp(value) {
  const parsed = typeof value === 'number' ? value : Date.parse(value || '');
  return Number.isFinite(parsed) ? parsed : null;
}
function distance(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lng2 - lng1) * r / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}
function keyFor(bus) {
  return bus?.busId ? String(bus.busId) : bus?.vehicleNo ? `${bus.routeId || 'ROUTE'}:${bus.vehicleNo}` : null;
}

/**
 * Speed telemetry is preserved; otherwise a recent segment is estimated from
 * distinct timestamped positions. Optional contextByBus[key].roadDistanceMeters
 * can supply measured route distance between the two snapshots. Missing, stale,
 * implausible or stationary observations never become fabricated live speeds.
 */
export function estimateBusSpeeds({ buses = [], prevSnapshots = {}, nowIso = '', contextByBus = {} } = {}) {
  const nextSnapshots = {};
  const enriched = (Array.isArray(buses) ? buses : []).map((bus) => {
    if (!bus || typeof bus !== 'object') return bus;
    const key = keyFor(bus);
    const lat = finite(bus.position?.lat);
    const lng = finite(bus.position?.lng);
    const validPosition = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const currentTime = timestamp(bus.updatedAt || nowIso);
    const prev = key ? prevSnapshots?.[key] : null;
    const prevTime = timestamp(prev?.updatedAt);
    const anchorLat = finite(prev?.anchorLat) ?? finite(prev?.lat);
    const anchorLng = finite(prev?.anchorLng) ?? finite(prev?.lng);
    const anchorTime = finite(prev?.anchorTime) ?? timestamp(prev?.updatedAt);
    const observed = finite(bus.position?.speedKmh);
    let speed = observed !== null && observed >= 0 && observed <= MAX_SPEED_KMH ? Math.round(observed) : null;
    let source = speed !== null ? (bus.position?.speedSource || 'TELEMETRY') : null;
    let lastSpeed = finite(prev?.lastMovedSpeedKmh);
    let lastSpeedTime = finite(prev?.lastMovedAtMs);
    let nextAnchorLat = anchorLat;
    let nextAnchorLng = anchorLng;
    let nextAnchorTime = anchorTime;

    if (validPosition && currentTime !== null) {
      if (anchorLat === null || anchorLng === null || anchorTime === null || currentTime < anchorTime) {
        nextAnchorLat = lat; nextAnchorLng = lng; nextAnchorTime = currentTime;
        lastSpeed = null; lastSpeedTime = null;
      } else {
        const meters = distance(anchorLat, anchorLng, lat, lng);
        const elapsed = (currentTime - anchorTime) / 1000;
        if (meters >= MOVED_THRESHOLD_METERS && elapsed >= MIN_ELAPSED_SEC) {
          const roadMeters = finite(contextByBus?.[key]?.roadDistanceMeters);
          const actualMeters = roadMeters !== null && roadMeters >= meters && roadMeters <= meters * 3 ? roadMeters : meters;
          const calculated = actualMeters / elapsed * 3.6;
          if (elapsed <= MAX_ELAPSED_SEC && calculated > 0 && calculated <= MAX_SPEED_KMH) {
            lastSpeed = Math.round(calculated);
            lastSpeedTime = currentTime;
            if (speed === null) { speed = lastSpeed; source = 'ESTIMATED'; }
          } else { lastSpeed = null; lastSpeedTime = null; }
          nextAnchorLat = lat; nextAnchorLng = lng; nextAnchorTime = currentTime;
        } else if (elapsed > MAX_ELAPSED_SEC) {
          nextAnchorLat = lat; nextAnchorLng = lng; nextAnchorTime = currentTime;
          lastSpeed = null; lastSpeedTime = null;
        }
        if (speed === null && lastSpeed !== null && lastSpeedTime !== null &&
            currentTime >= lastSpeedTime && currentTime - lastSpeedTime <= ESTIMATE_MAX_AGE_MS) {
          speed = lastSpeed; source = 'ESTIMATED';
        }
      }
      if (key && (prevTime === null || currentTime >= prevTime)) {
        nextSnapshots[key] = { lat, lng, updatedAt: bus.updatedAt || nowIso, stationSeq: finite(bus.currentStationSeq),
          anchorLat: nextAnchorLat, anchorLng: nextAnchorLng, anchorTime: nextAnchorTime,
          lastMovedSpeedKmh: lastSpeed, lastMovedAtMs: lastSpeedTime };
      } else if (key && prev) {
        nextSnapshots[key] = prev;
        if (observed === null) { speed = null; source = null; }
      }
    }
    return { ...bus, position: { ...(bus.position || {}), lat, lng, speedKmh: speed, speedSource: source } };
  });
  return { buses: enriched, nextSnapshots };
}
