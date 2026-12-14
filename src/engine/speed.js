/**
 * Pure bus speed estimation engine (Browser & Node.js compatible).
 * Estimates segment speed (km/h) from consecutive bus GPS snapshots using Haversine distance
 * with a road curvature multiplier (~1.18), without React, DOM, storage, or fetch.
 */

const EARTH_RADIUS_METERS = 6371000;
const ROAD_TORTUOSITY_FACTOR = 1.18;
const MIN_ELAPSED_SEC = 4;
const MAX_ELAPSED_SEC = 600;
const MAX_SPEED_KMH = 100;
const STATIONARY_THRESHOLD_METERS = 3;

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
 *
 * @param {object} [params]
 * @param {Array<object>} [params.buses=[]] NormalizedBus[]
 * @param {Record<string, { lat: number, lng: number, updatedAt: string, stationSeq?: number|null, speedKmh?: number|null }>} [params.prevSnapshots={}]
 * @param {string} [params.nowIso] Fallback ISO timestamp if bus.updatedAt is missing
 * @returns {{
 *   buses: Array<object>,
 *   nextSnapshots: Record<string, { lat: number, lng: number, updatedAt: string, stationSeq: number|null, speedKmh: number|null }>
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
    const existingSpeed = toFiniteNumber(bus.position?.speedKmh);
    const currentTimestamp = bus.updatedAt || nowIso || null;
    const currentMs = toTimestampMs(currentTimestamp);
    const stationSeq = toFiniteNumber(bus.currentStationSeq);

    let resolvedSpeed = existingSpeed !== null ? Math.max(0, Math.min(MAX_SPEED_KMH, Math.round(existingSpeed))) : null;

    if (resolvedSpeed === null && key && lat !== null && lng !== null) {
      const prev = prevMap[key];
      const prevLat = toFiniteNumber(prev?.lat);
      const prevLng = toFiniteNumber(prev?.lng);
      const prevMs = toTimestampMs(prev?.updatedAt);

      if (prevLat !== null && prevLng !== null && prevMs !== null && currentMs !== null) {
        const elapsedSec = (currentMs - prevMs) / 1000;
        if (elapsedSec >= MIN_ELAPSED_SEC && elapsedSec <= MAX_ELAPSED_SEC) {
          const straightMeters = haversineMeters(prevLat, prevLng, lat, lng);
          if (straightMeters < STATIONARY_THRESHOLD_METERS && (stationSeq === null || stationSeq === prev?.stationSeq)) {
            resolvedSpeed = 0;
          } else if (straightMeters >= STATIONARY_THRESHOLD_METERS) {
            const roadMeters = straightMeters * ROAD_TORTUOSITY_FACTOR;
            const rawKmh = (roadMeters / elapsedSec) * 3.6;
            resolvedSpeed = Math.max(0, Math.min(MAX_SPEED_KMH, Math.round(rawKmh)));
          } else {
            resolvedSpeed = 0;
          }
        } else if (elapsedSec < MIN_ELAPSED_SEC && toFiniteNumber(prev?.speedKmh) !== null) {
          resolvedSpeed = Math.max(0, Math.min(MAX_SPEED_KMH, Math.round(prev.speedKmh)));
        }
      }
    }

    if (key && lat !== null && lng !== null) {
      nextSnapshots[key] = {
        lat,
        lng,
        updatedAt: currentTimestamp || '',
        stationSeq,
        speedKmh: resolvedSpeed,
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
