/**
 * Pure Bundang/Seongnam transit route-finding & sorting engine (Browser & Node.js compatible).
 * Supports DIRECT (0-transfer) and 1-TRANSFER routes with walking access/egress & transfer walk.
 * Never uses React hooks, window, document, localStorage, or fetch.
 */

import { evaluateTransferOption } from './transfer.js';
import { compareTaxiAndBus } from './taxiFare.js';

export const ROUTE_SORT_OPTIONS = Object.freeze({
  FASTEST: 'FASTEST',
  MIN_TRANSFER: 'MIN_TRANSFER',
  LOWEST_FARE: 'LOWEST_FARE',
});

const MAX_ACCESS_WALK_METERS = 850;
const MAX_TRANSFER_WALK_METERS = 350;
const WALK_SPEED_MPS = 1.25;
const YATAP3_NONSTOP_ID = '206000373';
const NON_STOP_NAME_REGEX =
  /\(\s*미정차\s*\)|\[\s*미정차\s*\]|미정차|\(\s*경유\s*\)|\[\s*경유\s*\]|미정차정류소|가상\s*(?:정류[소장]|경유)/i;

function isValidCoord(pos) {
  if (!pos || typeof pos !== 'object') return false;
  const lat = Number(pos.lat);
  const lng = Number(pos.lng);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat !== 0 &&
    lng !== 0 &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function normalizePosition(item) {
  if (!item || typeof item !== 'object') return null;
  if (isValidCoord(item.position)) {
    return { lat: Number(item.position.lat), lng: Number(item.position.lng) };
  }
  if (isValidCoord(item)) {
    return { lat: Number(item.lat), lng: Number(item.lng) };
  }
  return null;
}

function haversineMeters(a, b) {
  if (!isValidCoord(a) || !isValidCoord(b)) return Infinity;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function isNonStopForRouting(station) {
  if (!station || typeof station !== 'object') return true;
  if (String(station.stationId || '') === YATAP3_NONSTOP_ID) return true;
  if (station.isNonStop === true && !station.isNonStopException) return true;
  const name = String(station.stationName || '').trim();
  return NON_STOP_NAME_REGEX.test(name);
}

function normalizeEndpoint(endpoint, stationById) {
  if (!endpoint || typeof endpoint !== 'object') return null;
  const stationId = endpoint.stationId != null ? String(endpoint.stationId).trim() : '';
  const catalogMatch = stationId ? stationById.get(stationId) : null;
  const position = normalizePosition(endpoint) || normalizePosition(catalogMatch);
  const stationName =
    endpoint.stationName ||
    endpoint.name ||
    catalogMatch?.stationName ||
    (position ? '선택 위치' : '');

  if (!stationId && !position) return null;

  return {
    stationId: stationId || null,
    stationName,
    name: stationName,
    mobileNo: endpoint.mobileNo || catalogMatch?.mobileNo || '',
    directionLabel: endpoint.directionLabel || catalogMatch?.directionLabel || '',
    nextStationName: endpoint.nextStationName || catalogMatch?.nextStationName || '',
    position,
  };
}

function normalizeRoutesCatalog(routesCatalog) {
  const rawList = Array.isArray(routesCatalog)
    ? routesCatalog
    : routesCatalog && typeof routesCatalog === 'object'
      ? Object.values(routesCatalog)
      : [];

  const normalized = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const routeMeta = entry.route && typeof entry.route === 'object' ? entry.route : entry;
    const routeId = routeMeta?.routeId != null ? String(routeMeta.routeId) : '';
    const routeName = routeMeta?.routeName != null ? String(routeMeta.routeName) : '';
    if (!routeId || !routeName) continue;

    const rawStations = Array.isArray(entry.stations) ? entry.stations : [];
    const sortedStations = [...rawStations].sort((a, b) => {
      const seqA = Number(a?.stationSeq);
      const seqB = Number(b?.stationSeq);
      if (Number.isFinite(seqA) && Number.isFinite(seqB)) return seqA - seqB;
      return 0;
    });

    const usableStations = sortedStations
      .filter((s) => s?.stationId && !isNonStopForRouting(s))
      .map((s) => ({
        ...s,
        stationId: String(s.stationId),
        position: normalizePosition(s),
      }));

    if (usableStations.length < 2) continue;

    normalized.push({
      route: {
        ...routeMeta,
        routeId,
        routeName,
        routeType: routeMeta.routeType || 'REGULAR',
      },
      stations: usableStations,
      buses: Array.isArray(entry.buses) ? entry.buses : [],
    });
  }
  return normalized;
}

function buildStationIndex(stationsCatalog, normalizedRoutes) {
  const byId = new Map();
  const add = (station) => {
    if (!station?.stationId || isNonStopForRouting(station)) return;
    const id = String(station.stationId);
    const pos = normalizePosition(station);
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, { ...station, stationId: id, position: pos });
      return;
    }
    byId.set(id, {
      ...prev,
      ...station,
      stationId: id,
      position: pos || prev.position,
      directionLabel: station.directionLabel || prev.directionLabel || '',
      nextStationName: station.nextStationName || prev.nextStationName || '',
    });
  };

  if (Array.isArray(stationsCatalog)) {
    for (const st of stationsCatalog) add(st);
  }
  for (const entry of normalizedRoutes) {
    for (const st of entry.stations) add(st);
  }
  return byId;
}

function resolveAccessPoints(endpoint, routeStations) {
  const matches = [];
  const seenIdx = new Set();

  for (let idx = 0; idx < routeStations.length; idx += 1) {
    const stop = routeStations[idx];
    if (endpoint.stationId && stop.stationId === endpoint.stationId) {
      matches.push({ stop, index: idx, walkMeters: 0 });
      seenIdx.add(idx);
    }
  }

  if (endpoint.position) {
    for (let idx = 0; idx < routeStations.length; idx += 1) {
      if (seenIdx.has(idx)) continue;
      const stop = routeStations[idx];
      if (!stop.position) continue;
      const dist = haversineMeters(endpoint.position, stop.position);
      if (dist <= MAX_ACCESS_WALK_METERS) {
        matches.push({ stop, index: idx, walkMeters: Math.round(dist) });
      }
    }
  }

  return matches;
}

function computeWalkSeconds(walkMeters) {
  if (!Number.isFinite(walkMeters) || walkMeters <= 0) return 0;
  return Math.max(30, Math.round(walkMeters / WALK_SPEED_MPS));
}

function getHeadwaySeconds(route) {
  const peek = Number(route?.peekAlloc);
  const nPeek = Number(route?.nPeekAlloc);
  const allocMin = Number.isFinite(peek) && peek > 0
    ? peek
    : Number.isFinite(nPeek) && nPeek > 0
      ? nPeek
      : 12;
  return Math.max(180, Math.min(1800, Math.round(allocMin * 60)));
}

function estimateWaitInfo({ routeEntry, boardStop, arrivalsByStationId }) {
  const routeId = routeEntry.route.routeId;
  const stationArrivals = arrivalsByStationId?.[boardStop.stationId];

  if (Array.isArray(stationArrivals)) {
    const matched = stationArrivals.find(
      (arr) =>
        arr &&
        !arr.isLinkedArrival &&
        String(arr.routeId) === routeId &&
        (boardStop.stationSeq == null ||
          arr.staOrder == null ||
          Number(arr.staOrder) === Number(boardStop.stationSeq))
    ) || stationArrivals.find((arr) => arr && !arr.isLinkedArrival && String(arr.routeId) === routeId);

    const eta1 = Number(matched?.firstBus?.rawEtaSec);
    if (matched?.firstBus && Number.isFinite(eta1) && eta1 >= 0) {
      const eta2 = Number(matched?.secondBus?.rawEtaSec);
      return {
        waitSec: Math.round(eta1),
        secondWaitSec: Number.isFinite(eta2) && eta2 > eta1 ? Math.round(eta2) : null,
        isRealtimeWait: true,
      };
    }
  }

  const secPerStop =
    routeEntry.route.routeType === 'WIDE' ||
    routeEntry.route.routeType === 'EXPRESS' ||
    routeEntry.route.routeType === 'AIRPORT'
      ? 120
      : 90;

  if (Array.isArray(routeEntry.buses) && routeEntry.buses.length > 0 && boardStop.stationSeq != null) {
    const boardSeq = Number(boardStop.stationSeq);
    const totalStops = routeEntry.stations.length;
    const etas = routeEntry.buses
      .map((bus) => {
        const curSeq = Number(bus?.currentStationSeq);
        if (!Number.isFinite(curSeq)) return null;
        const diff = boardSeq - curSeq;
        const stopsAway = diff > 0 ? diff : totalStops + diff;
        return Math.max(1, stopsAway) * secPerStop;
      })
      .filter((v) => v !== null)
      .sort((a, b) => a - b);

    if (etas.length > 0) {
      return {
        waitSec: Math.round(etas[0]),
        secondWaitSec: etas[1] ? Math.round(etas[1]) : null,
        isRealtimeWait: false,
      };
    }
  }

  const headway = getHeadwaySeconds(routeEntry.route);
  return {
    waitSec: Math.round(headway / 2),
    secondWaitSec: Math.round(headway * 1.5),
    isRealtimeWait: false,
  };
}

function estimateSegmentRide({ route, stations, fromIdx, toIdx }) {
  const passStations = stations.slice(fromIdx, toIdx + 1);
  const stopCount = Math.max(1, toIdx - fromIdx);
  let roadMeters = 0;

  for (let i = 0; i < passStations.length - 1; i += 1) {
    const a = passStations[i]?.position;
    const b = passStations[i + 1]?.position;
    if (a && b) {
      roadMeters += haversineMeters(a, b) * 1.24;
    } else {
      roadMeters += 480;
    }
  }

  const distanceMeters = Math.max(300, Math.round(roadMeters));
  const type = String(route?.routeType || 'REGULAR').toUpperCase();
  const speedKmh =
    type === 'WIDE' || type === 'EXPRESS' || type === 'AIRPORT'
      ? 32
      : type === 'VILLAGE'
        ? 18
        : 22;
  const speedMps = (speedKmh * 1000) / 3600;
  const rideSec = Math.max(
    stopCount * 75,
    Math.round(distanceMeters / speedMps + stopCount * 22)
  );

  const coordinates = passStations
    .filter((s) => isValidCoord(s.position))
    .map((s) => [s.position.lng, s.position.lat]);

  return {
    passStations: passStations.map((s) => ({
      stationId: s.stationId,
      stationName: s.stationName,
      mobileNo: s.mobileNo || '',
      stationSeq: s.stationSeq ?? null,
      position: s.position ? { ...s.position } : null,
    })),
    stopCount,
    distanceMeters,
    rideSec,
    coordinates,
  };
}

function buildWalkLeg(from, to, walkMeters, walkSec) {
  const fromPos = from?.position || null;
  const toPos = to?.position || null;
  const coordinates =
    isValidCoord(fromPos) && isValidCoord(toPos)
      ? [
          [fromPos.lng, fromPos.lat],
          [toPos.lng, toPos.lat],
        ]
      : [];

  return {
    mode: 'WALK',
    from: {
      name: from.stationName || from.name || '출발지',
      stationId: from.stationId || null,
      stationName: from.stationName || from.name || '출발지',
      position: fromPos ? { ...fromPos } : null,
    },
    to: {
      name: to.stationName || to.name || '도착지',
      stationId: to.stationId || null,
      stationName: to.stationName || to.name || '도착지',
      position: toPos ? { ...toPos } : null,
    },
    distanceMeters: Math.round(walkMeters),
    durationSec: Math.round(walkSec),
    coordinates,
  };
}

function buildBusLeg({ route, boardStop, alightStop, segment, waitInfo }) {
  return {
    mode: 'BUS',
    routeId: route.routeId,
    routeName: route.routeName,
    routeType: route.routeType || 'REGULAR',
    boardStation: {
      stationId: boardStop.stationId,
      stationName: boardStop.stationName,
      mobileNo: boardStop.mobileNo || '',
      stationSeq: boardStop.stationSeq ?? null,
      directionLabel: boardStop.directionLabel || '',
      nextStationName: boardStop.nextStationName || '',
      position: boardStop.position ? { ...boardStop.position } : null,
    },
    alightStation: {
      stationId: alightStop.stationId,
      stationName: alightStop.stationName,
      mobileNo: alightStop.mobileNo || '',
      stationSeq: alightStop.stationSeq ?? null,
      directionLabel: alightStop.directionLabel || '',
      nextStationName: alightStop.nextStationName || '',
      position: alightStop.position ? { ...alightStop.position } : null,
    },
    stopCount: segment.stopCount,
    passStations: segment.passStations,
    waitSec: waitInfo.waitSec,
    isRealtimeWait: Boolean(waitInfo.isRealtimeWait),
    rideSec: segment.rideSec,
    durationSec: waitInfo.waitSec + segment.rideSec,
    distanceMeters: segment.distanceMeters,
    coordinates: segment.coordinates,
  };
}

function finalizeCandidate({
  id,
  type,
  origin,
  destination,
  transferStation,
  legs,
  departAt,
}) {
  let totalWalkSec = 0;
  let totalWaitSec = 0;
  let totalRideSec = 0;
  let totalStops = 0;
  let totalDistanceMeters = 0;
  let isRealtimeWait = false;

  for (const leg of legs) {
    totalDistanceMeters += leg.distanceMeters || 0;
    if (leg.mode === 'WALK') {
      totalWalkSec += leg.durationSec || 0;
    } else if (leg.mode === 'BUS') {
      totalWaitSec += leg.waitSec || 0;
      totalRideSec += leg.rideSec || 0;
      totalStops += leg.stopCount || 0;
      if (leg.isRealtimeWait) isRealtimeWait = true;
    }
  }

  const totalDurationSec = totalWalkSec + totalWaitSec + totalRideSec;
  const straightDistanceMeters =
    origin.position && destination.position
      ? Math.round(haversineMeters(origin.position, destination.position))
      : totalDistanceMeters;

  const taxiComparison = compareTaxiAndBus({
    legs,
    straightDistanceMeters,
    roadDistanceMeters: null,
    busDurationSec: totalDurationSec,
    departAt,
  });

  const busNames = legs.filter((l) => l.mode === 'BUS').map((l) => `${l.routeName}번`);
  const durationMin = Math.max(1, Math.round(totalDurationSec / 60));
  const summaryKo =
    type === 'DIRECT'
      ? `${busNames[0]} 직통 · 약 ${durationMin}분 (${totalStops}정거장)`
      : `${busNames.join(' → ')} (1회 환승) · 약 ${durationMin}분 (${totalStops}정거장)`;

  return {
    id,
    type,
    transferCount: type === 'DIRECT' ? 0 : 1,
    totalDurationSec,
    totalWalkSec,
    totalWaitSec,
    totalRideSec,
    totalStops,
    totalDistanceMeters,
    isRealtimeWait,
    busFareKrw: taxiComparison.busFareAdultKrw,
    busFareYouthKrw: taxiComparison.busFareYouthKrw,
    taxiComparison,
    origin,
    destination,
    transferStation,
    legs,
    summaryKo,
  };
}

/**
 * Sorts route candidates by FASTEST, MIN_TRANSFER, or LOWEST_FARE.
 *
 * @param {Array<object>} candidates
 * @param {string} [sortBy='FASTEST']
 * @returns {Array<object>}
 */
function extractCandidateAdultFare(candidate) {
  if (!candidate || typeof candidate !== 'object') return 0;
  if (typeof candidate.busFareKrw === 'number' && Number.isFinite(candidate.busFareKrw)) {
    return candidate.busFareKrw;
  }
  if (typeof candidate.busFareKrw?.adult === 'number' && Number.isFinite(candidate.busFareKrw.adult)) {
    return candidate.busFareKrw.adult;
  }
  if (
    typeof candidate.taxiComparison?.busFareAdultKrw === 'number' &&
    Number.isFinite(candidate.taxiComparison.busFareAdultKrw)
  ) {
    return candidate.taxiComparison.busFareAdultKrw;
  }
  return 0;
}

export function sortRouteCandidates(candidates = [], sortBy = ROUTE_SORT_OPTIONS.FASTEST) {
  const list = Array.isArray(candidates) ? [...candidates] : [];
  const mode = String(sortBy || ROUTE_SORT_OPTIONS.FASTEST).toUpperCase();

  return list.sort((a, b) => {
    const fareA = extractCandidateAdultFare(a);
    const fareB = extractCandidateAdultFare(b);
    if (mode === ROUTE_SORT_OPTIONS.MIN_TRANSFER) {
      return (
        a.transferCount - b.transferCount ||
        a.totalDurationSec - b.totalDurationSec ||
        fareA - fareB
      );
    }
    if (mode === ROUTE_SORT_OPTIONS.LOWEST_FARE) {
      return (
        fareA - fareB ||
        a.totalDurationSec - b.totalDurationSec ||
        a.transferCount - b.transferCount
      );
    }
    return (
      a.totalDurationSec - b.totalDurationSec ||
      a.transferCount - b.transferCount ||
      fareA - fareB
    );
  });
}

/**
 * Finds DIRECT and 1-TRANSFER transit routes between origin and destination.
 *
 * @param {object} [params]
 * @returns {Array<object>}
 */
export function findTransitRoutes({
  origin,
  destination,
  routesCatalog = [],
  stationsCatalog = [],
  arrivalsByStationId = {},
  sortBy = ROUTE_SORT_OPTIONS.FASTEST,
  departAt = null,
  maxResults = 6,
} = {}) {
  const normalizedRoutes = normalizeRoutesCatalog(routesCatalog);
  if (normalizedRoutes.length === 0) return [];

  const stationById = buildStationIndex(stationsCatalog, normalizedRoutes);
  const normOrigin = normalizeEndpoint(origin, stationById);
  const normDest = normalizeEndpoint(destination, stationById);
  if (!normOrigin || !normDest) return [];

  if (
    normOrigin.stationId &&
    normDest.stationId &&
    normOrigin.stationId === normDest.stationId
  ) {
    return [];
  }
  if (
    !normOrigin.stationId &&
    !normDest.stationId &&
    normOrigin.position &&
    normDest.position &&
    haversineMeters(normOrigin.position, normDest.position) < 80
  ) {
    return [];
  }

  const rawCandidates = [];

  // 1. Direct (0-transfer) routes
  for (const entry of normalizedRoutes) {
    const boardOptions = resolveAccessPoints(normOrigin, entry.stations);
    const alightOptions = resolveAccessPoints(normDest, entry.stations);
    if (boardOptions.length === 0 || alightOptions.length === 0) continue;

    let bestDirect = null;
    for (const board of boardOptions) {
      for (const alight of alightOptions) {
        if (board.index >= alight.index) continue;
        const segment = estimateSegmentRide({
          route: entry.route,
          stations: entry.stations,
          fromIdx: board.index,
          toIdx: alight.index,
        });
        const waitInfo = estimateWaitInfo({
          routeEntry: entry,
          boardStop: board.stop,
          arrivalsByStationId,
        });
        const accessWalkSec = computeWalkSeconds(board.walkMeters);
        const egressWalkSec = computeWalkSeconds(alight.walkMeters);
        const totalSec = accessWalkSec + waitInfo.waitSec + segment.rideSec + egressWalkSec;

        if (!bestDirect || totalSec < bestDirect.totalSec) {
          bestDirect = { board, alight, segment, waitInfo, accessWalkSec, egressWalkSec, totalSec };
        }
      }
    }

    if (bestDirect) {
      const legs = [];
      if (bestDirect.board.walkMeters > 0) {
        legs.push(
          buildWalkLeg(
            normOrigin,
            bestDirect.board.stop,
            bestDirect.board.walkMeters,
            bestDirect.accessWalkSec
          )
        );
      }
      legs.push(
        buildBusLeg({
          route: entry.route,
          boardStop: bestDirect.board.stop,
          alightStop: bestDirect.alight.stop,
          segment: bestDirect.segment,
          waitInfo: bestDirect.waitInfo,
        })
      );
      if (bestDirect.alight.walkMeters > 0) {
        legs.push(
          buildWalkLeg(
            bestDirect.alight.stop,
            normDest,
            bestDirect.alight.walkMeters,
            bestDirect.egressWalkSec
          )
        );
      }

      rawCandidates.push(
        finalizeCandidate({
          id: `DIRECT-${entry.route.routeId}-${bestDirect.board.stop.stationId}-${bestDirect.alight.stop.stationId}`,
          type: 'DIRECT',
          origin: normOrigin,
          destination: normDest,
          transferStation: null,
          legs,
          departAt,
        })
      );
    }
  }

  // 2. 1-Transfer routes
  const originEntries = [];
  const destEntries = [];

  for (const entry of normalizedRoutes) {
    const boardOptions = resolveAccessPoints(normOrigin, entry.stations);
    const alightOptions = resolveAccessPoints(normDest, entry.stations);
    if (boardOptions.length > 0) originEntries.push({ entry, boardOptions });
    if (alightOptions.length > 0) destEntries.push({ entry, alightOptions });
  }

  const bestByPair = new Map();

  for (const { entry: entryA, boardOptions } of originEntries) {
    for (const { entry: entryB, alightOptions } of destEntries) {
      if (entryA.route.routeId === entryB.route.routeId) continue;

      for (const boardA of boardOptions) {
        for (const alightB of alightOptions) {
          for (let idxA = boardA.index + 1; idxA < entryA.stations.length; idxA += 1) {
            const transferOut = entryA.stations[idxA];

            for (let idxB = 0; idxB < alightB.index; idxB += 1) {
              const transferIn = entryB.stations[idxB];
              const isSameStation = transferOut.stationId === transferIn.stationId;
              const walkMeters = isSameStation
                ? 0
                : transferOut.position && transferIn.position
                  ? Math.round(haversineMeters(transferOut.position, transferIn.position))
                  : Infinity;

              if (walkMeters > MAX_TRANSFER_WALK_METERS) continue;

              const accessWalkSec = computeWalkSeconds(boardA.walkMeters);
              const transferWalkSec = computeWalkSeconds(walkMeters);
              const egressWalkSec = computeWalkSeconds(alightB.walkMeters);

              const segA = estimateSegmentRide({
                route: entryA.route,
                stations: entryA.stations,
                fromIdx: boardA.index,
                toIdx: idxA,
              });
              const waitA = estimateWaitInfo({
                routeEntry: entryA,
                boardStop: boardA.stop,
                arrivalsByStationId,
              });

              const segB = estimateSegmentRide({
                route: entryB.route,
                stations: entryB.stations,
                fromIdx: idxB,
                toIdx: alightB.index,
              });
              const waitB = estimateWaitInfo({
                routeEntry: entryB,
                boardStop: transferIn,
                arrivalsByStationId,
              });

              const arriveTransferSec = accessWalkSec + waitA.waitSec + segA.rideSec;
              const headwayB = getHeadwaySeconds(entryB.route);
              let nextBusBAtSec = waitB.waitSec;
              if (waitB.isRealtimeWait) {
                while (nextBusBAtSec < arriveTransferSec + transferWalkSec) {
                  if (
                    waitB.secondWaitSec &&
                    waitB.secondWaitSec >= arriveTransferSec + transferWalkSec &&
                    nextBusBAtSec < waitB.secondWaitSec
                  ) {
                    nextBusBAtSec = waitB.secondWaitSec;
                  } else {
                    nextBusBAtSec += headwayB;
                  }
                }
              } else {
                nextBusBAtSec = arriveTransferSec + transferWalkSec + waitB.waitSec;
              }

              const effectiveWaitB = Math.max(0, nextBusBAtSec - (arriveTransferSec + transferWalkSec));
              const transferEval = evaluateTransferOption({
                legA: { rawEtaSec: arriveTransferSec, routeName: entryA.route.routeName },
                legB: { rawEtaSec: nextBusBAtSec, routeName: entryB.route.routeName },
                walkSec: transferWalkSec,
              });

              const totalSec =
                arriveTransferSec + transferWalkSec + effectiveWaitB + segB.rideSec + egressWalkSec;

              const pairKey = `${entryA.route.routeId}->${entryB.route.routeId}`;
              const existing = bestByPair.get(pairKey);
              if (existing && existing.totalSec <= totalSec) continue;

              bestByPair.set(pairKey, {
                totalSec,
                boardA,
                alightB,
                transferOut,
                transferIn,
                walkMeters,
                accessWalkSec,
                transferWalkSec,
                egressWalkSec,
                segA,
                waitA,
                segB,
                waitB: { ...waitB, waitSec: effectiveWaitB },
                entryA,
                entryB,
                transferEval,
              });
            }
          }
        }
      }
    }
  }

  for (const item of bestByPair.values()) {
    const legs = [];
    if (item.boardA.walkMeters > 0) {
      legs.push(
        buildWalkLeg(normOrigin, item.boardA.stop, item.boardA.walkMeters, item.accessWalkSec)
      );
    }
    legs.push(
      buildBusLeg({
        route: item.entryA.route,
        boardStop: item.boardA.stop,
        alightStop: item.transferOut,
        segment: item.segA,
        waitInfo: item.waitA,
      })
    );
    if (item.walkMeters > 0) {
      legs.push(
        buildWalkLeg(item.transferOut, item.transferIn, item.walkMeters, item.transferWalkSec)
      );
    }
    legs.push(
      buildBusLeg({
        route: item.entryB.route,
        boardStop: item.transferIn,
        alightStop: item.alightB.stop,
        segment: item.segB,
        waitInfo: item.waitB,
      })
    );
    if (item.alightB.walkMeters > 0) {
      legs.push(
        buildWalkLeg(item.alightB.stop, normDest, item.alightB.walkMeters, item.egressWalkSec)
      );
    }

    rawCandidates.push(
      finalizeCandidate({
        id: `TRANSFER-${item.entryA.route.routeId}-${item.entryB.route.routeId}-${item.transferOut.stationId}`,
        type: 'TRANSFER',
        origin: normOrigin,
        destination: normDest,
        transferStation: {
          stationId: item.transferOut.stationId,
          stationName: item.transferOut.stationName,
          mobileNo: item.transferOut.mobileNo || '',
          position: item.transferOut.position ? { ...item.transferOut.position } : null,
          walkMeters: item.walkMeters,
          walkSec: item.transferWalkSec,
          feasibility: item.transferEval.feasibility,
          transferScore: item.transferEval.transferScore,
          summaryKo: item.transferEval.summaryKo,
        },
        legs,
        departAt,
      })
    );
  }

  const deduped = new Map();
  for (const candidate of rawCandidates) {
    const sig = candidate.legs
      .filter((l) => l.mode === 'BUS')
      .map((l) => `${l.routeId}:${l.boardStation.stationId}->${l.alightStation.stationId}`)
      .join('|');
    const prev = deduped.get(sig);
    if (!prev || candidate.totalDurationSec < prev.totalDurationSec) {
      deduped.set(sig, candidate);
    }
  }

  const sorted = sortRouteCandidates(Array.from(deduped.values()), sortBy);
  const limit = Number.isFinite(Number(maxResults)) && Number(maxResults) > 0 ? Number(maxResults) : 6;
  return sorted.slice(0, limit);
}
