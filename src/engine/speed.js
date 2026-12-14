/**
 * Pure bus speed estimation engine (Browser & Node.js compatible).
 * Estimates segment speed (km/h) from consecutive bus GPS snapshots using Haversine distance
 * with a road curvature multiplier (~1.18), without React, DOM, storage, or fetch.
 */

const EARTH_RADIUS_METERS = 6371000;
const ROAD_TORTUOSITY_FACTOR = 1.18;
const MIN_ELAPSED_SEC = 4;
const MAX_ELAPSED_SEC = 600;
const MIN_SPEED_KMH = 5;
const MAX_SPEED_KMH = 95;
const MOVED_THRESHOLD_METERS = 8;

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function toTimestampMs(isoOrDate) {
  if (!isoOrDate) return null;
  const ms = Date.parse(isoOrDate);
  return Number.isFinite(ms) ? ms : null;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

function getBusSnapshotKey(bus) {
  if (!bus || typeof bus !== 'object') return null;
  if (typeof bus.busId === 'string' && bus.busId.trim()) return bus.busId.trim();
  if (typeof bus.vehicleNo === 'string' && bus.vehicleNo.trim()) {
    return `${bus.routeId || 'ROUTE'}:${bus.vehicleNo.trim()}`;
  }
  return null;
}

/**
 * Estimates speedKmh for buses lacking upstream telemetry by comparing against prevSnapshots.
 * Holds the last moved segment speed across intermediate polls where discrete GBIS station
 * coordinates have not yet changed, and only recomputes when stationSeq changes or the bus
 * moves >= 8m using (currentMs - (prev.stationEnteredAtMs || prevMs)) / 1000.
 *
 * @param {object} [params]
 * @param {Array<object>} [params.buses=[]] NormalizedBus[]
 * @param {Record<string, { lat: number, lng: number, updatedAt: string, stationSeq?: number|null, speedKmh?: number|null, stationEnteredAtMs?: number|null, lastMovedSpeedKmh?: number|null }>} [params.prevSnapshots={}]
 * @param {string} [params.nowIso] Fallback ISO timestamp if bus.updatedAt is missing
 * @returns {{
 *   buses: Array<object>,
 *   nextSnapshots: Record<string, { lat: number, lng: number, updatedAt: string, stationSeq: number|null, speedKmh: number|null, stationEnteredAtMs: number|null, lastMovedSpeedKmh: number|null }>
 * }}
 */
export function estimateBusSpeeds({ buses = [], prevSnapshots = {}, nowIso = '' } = {}) {
  const list = Array.isArray(buses) ? buses : [];
  const prevMap = prevSnapshots && typeof prevSnapshots === 'object' ? prevSnapshots : {};
  const nextSnapshots = {};

  const enrichedBuses = list.map((bus) => {
    if (!bus || typeof bus !== 'object') return bus;

    const key = getBusSnapshotKey(bus);
    const lat = toFiniteNumber(bus.position?.lat);
    const lng = toFiniteNumber(bus.position?.lng);
    const existingRaw = toFiniteNumber(bus.position?.speedKmh);
    const existingSpeed =
      existingRaw !== null && existingRaw > 0
        ? Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, Math.round(existingRaw)))
        : null;
    const currentTimestamp = bus.updatedAt || nowIso || null;
    const currentMs = toTimestampMs(currentTimestamp);
    const stationSeq = toFiniteNumber(bus.currentStationSeq);

    const prev = key ? prevMap[key] : null;
    const prevLat = toFiniteNumber(prev?.lat);
    const prevLng = toFiniteNumber(prev?.lng);
    const prevMs = toTimestampMs(prev?.updatedAt);
    const prevSeq = toFiniteNumber(prev?.stationSeq);
    const prevEnteredMs = toFiniteNumber(prev?.stationEnteredAtMs) ?? prevMs;
    const prevMovedRaw = toFiniteNumber(prev?.lastMovedSpeedKmh) ?? toFiniteNumber(prev?.speedKmh);
    const prevMovedSpeed =
      prevMovedRaw !== null && prevMovedRaw > 0
        ? Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, Math.round(prevMovedRaw)))
        : null;

    const straightMeters =
      prevLat !== null && prevLng !== null && lat !== null && lng !== null
        ? haversineMeters(prevLat, prevLng, lat, lng)
        : null;
    const seqChanged = stationSeq !== null && prevSeq !== null && stationSeq !== prevSeq;
    const movedEnough = straightMeters !== null && straightMeters >= MOVED_THRESHOLD_METERS;
    const hasProgressed = Boolean(prev && (seqChanged || movedEnough));

    let resolvedSpeed = existingSpeed;

    if (resolvedSpeed === null && key && lat !== null && lng !== null) {
      if (prev && prevLat !== null && prevLng !== null && currentMs !== null) {
        if (hasProgressed) {
          const anchorMs = prevEnteredMs ?? prevMs;
          const elapsedSec = anchorMs !== null ? (currentMs - anchorMs) / 1000 : null;
          if (elapsedSec !== null && elapsedSec >= MIN_ELAPSED_SEC && elapsedSec <= MAX_ELAPSED_SEC) {
            if (straightMeters !== null && straightMeters > 0) {
              const roadMeters = straightMeters * ROAD_TORTUOSITY_FACTOR;
              const rawKmh = (roadMeters / elapsedSec) * 3.6;
              resolvedSpeed = Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, Math.round(rawKmh)));
            } else {
              resolvedSpeed = prevMovedSpeed;
            }
          } else if (elapsedSec !== null && elapsedSec < MIN_ELAPSED_SEC) {
            resolvedSpeed = prevMovedSpeed;
          }
        } else {
          resolvedSpeed = prevMovedSpeed;
        }
      }
    }

    if (key && lat !== null && lng !== null) {
      const nextStationEnteredAtMs = !prev || hasProgressed ? currentMs : prevEnteredMs ?? currentMs;
      const nextLastMovedSpeedKmh =
        resolvedSpeed !== null && resolvedSpeed > 0 ? resolvedSpeed : prevMovedSpeed;

      nextSnapshots[key] = {
        lat,
        lng,
        updatedAt: currentTimestamp || '',
        stationSeq,
        speedKmh: resolvedSpeed,
        stationEnteredAtMs: nextStationEnteredAtMs,
        lastMovedSpeedKmh: nextLastMovedSpeedKmh,
      };
    }

    return {
      ...bus,
      position: {
        ...(bus.position || {}),
        lat,
        lng,
        speedKmh: resolvedSpeed,
      },
    };
  });

  return {
    buses: enrichedBuses,
    nextSnapshots,
  };
}
