import { distanceMeters, point } from './mobilityTracker.js';
import { sliceRouteGeometry } from './routeGeometry.js';
import { loadRouteOverview, searchBusRoutes } from '../services/gbisApi.js';
import { fetchRouteShape } from '../services/routeShapeApi.js';

export function estimateLedgerDistance(board, alight) {
  const meters = distanceMeters(board, alight);
  return Number.isFinite(meters) ? Math.round(meters * 1.25) : null;
}

function forwardLeg(stations, boardId, alightId) {
  if (stations.some(stop => stop.hasReliableStationSequence === false)) return null;
  const stops = stations.map(stop => ({ ...stop, stationSeq: Number(stop.stationSeq) }));
  if (stops.some(stop => !Number.isInteger(stop.stationSeq) || stop.stationSeq <= 0) ||
      new Set(stops.map(stop => stop.stationSeq)).size !== stops.length) return null;
  stops.sort((a, b) => a.stationSeq - b.stationSeq);

  let boardIndex = -1;
  let repeatedBoard = false;
  let match = null;
  for (const [index, stop] of stops.entries()) {
    const id = String(stop.stationId);
    if (id === alightId && boardIndex >= 0) {
      if (match || repeatedBoard) return null;
      match = { from: boardIndex, to: index };
    }
    if (id === boardId) {
      repeatedBoard ||= boardIndex >= 0;
      boardIndex = index;
    }
  }
  if (!match) return null;
  return {
    boardStation: stops[match.from], alightStation: stops[match.to],
    passStations: stops.slice(match.from + 1, match.to),
  };
}

export async function loadLedgerRoadDistance(routeNo, board, alight, {
  signal, searchRoutes = searchBusRoutes, loadOverview = loadRouteOverview, loadShape = fetchRouteShape,
} = {}) {
  routeNo = routeNo.trim().toUpperCase();
  if (!routeNo || !board?.id || !alight?.id || !point(board) || !point(alight)) return null;

  const result = await searchRoutes(routeNo, { signal });
  if (result.isFallback || signal?.aborted) return null;
  const ids = new Set(result.routes.filter(route => String(route.routeName ?? '').trim().toUpperCase() === routeNo)
    .map(route => String(route.routeId)).filter(id => /^\d{1,20}$/.test(id)));
  const matches = (await Promise.all([...ids].map(async id => {
    const overview = await loadOverview(id, { signal });
    if (overview.isFallback || String(overview.route?.routeId) !== id) return null;
    const leg = forwardLeg(overview.stations, board.id, alight.id);
    return leg && { id, leg };
  }))).filter(Boolean);

  if (matches.length !== 1 || signal?.aborted) return null;
  const [{ id, leg }] = matches;
  const shape = await loadShape(id);
  if (signal?.aborted || !['gbis_road', 'cache'].includes(shape.geometrySource)) return null;
  const coordinates = sliceRouteGeometry(shape.coordinates, leg);
  if (coordinates.length < 2) return null;
  const meters = coordinates.slice(1).reduce((sum, coordinate, index) => sum + distanceMeters(coordinates[index], coordinate), 0);
  return Number.isFinite(meters) ? Math.round(meters) : null;
}
