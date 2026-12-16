const METERS_PER_DEGREE = Math.PI * 6371000 / 180;
const MAX_STOP_SNAP_METERS = 150;
const MIN_PROGRESS_METERS = 0.25;
const LENGTH_WEIGHT = 0.012;
const MAX_LOOP_GAP_METERS = 15;
const MAX_SHAPE_POINTS = 20000;

export function isRouteCoordinate(coordinate) {
  return Array.isArray(coordinate) && coordinate.length === 2 &&
    Number.isFinite(coordinate[0]) && Math.abs(coordinate[0]) <= 180 &&
    Number.isFinite(coordinate[1]) && Math.abs(coordinate[1]) <= 90;
}

function sameCoordinate(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}

export function isRouteShape(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_SHAPE_POINTS) return false;
  let hasDistinctPoint = false;
  for (const point of coordinates) {
    if (!isRouteCoordinate(point)) return false;
    if (!sameCoordinate(point, coordinates[0])) hasDistinctPoint = true;
  }
  return hasDistinctPoint;
}

function distanceMeters(a, b) {
  const longitudeScale = Math.cos((a[1] + b[1]) * Math.PI / 360);
  return Math.hypot((a[0] - b[0]) * longitudeScale, a[1] - b[1]) * METERS_PER_DEGREE;
}

function projectOnSegment(point, start, end) {
  const scale = Math.cos(point[1] * Math.PI / 180);
  const dx = (end[0] - start[0]) * scale;
  const dy = end[1] - start[1];
  const x = (point[0] - start[0]) * scale;
  const y = point[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0;
  return { fraction, distance: Math.hypot(x - fraction * dx, y - fraction * dy) * METERS_PER_DEGREE };
}

export function distanceToPolylineMeters(point, coordinates) {
  if (!isRouteCoordinate(point) || !Array.isArray(coordinates) || !coordinates.length) return Infinity;
  if (!isRouteCoordinate(coordinates[0])) return Infinity;
  if (coordinates.length === 1) return distanceMeters(point, coordinates[0]);
  let shortest = Infinity;
  for (let i = 1; i < coordinates.length; i += 1) {
    if (!isRouteCoordinate(coordinates[i])) return Infinity;
    shortest = Math.min(shortest, projectOnSegment(point, coordinates[i - 1], coordinates[i]).distance);
  }
  return shortest;
}

function stationAnchor(station) {
  const position = station?.position ?? station;
  const point = Array.isArray(position) ? position : [position?.lng, position?.lat];
  if (!isRouteCoordinate(point)) return null;
  const sequence = Number(station?.stationSeq);
  return { point, sequence: sequence > 0 && Number.isInteger(sequence) ? sequence : null };
}

function sameStationVisit(a, b) {
  if (a.sequence != null && b.sequence != null) return a.sequence === b.sequence;
  return sameCoordinate(a.point, b.point);
}

function stationAnchors(leg) {
  const board = stationAnchor(leg?.boardStation);
  const alight = stationAnchor(leg?.alightStation);
  if (!board || !alight || (board.sequence != null && board.sequence === alight.sequence)) return [];
  const intermediate = Array.isArray(leg?.passStations) ? leg.passStations.map(stationAnchor).filter(Boolean) : [];
  // The local planner includes both endpoints in passStations, while the server omits them.
  if (intermediate.length && sameStationVisit(intermediate[0], board)) intermediate.shift();
  if (intermediate.length && sameStationVisit(intermediate.at(-1), alight)) intermediate.pop();
  return [board, ...intermediate, alight];
}

function buildSegments(coordinates) {
  const segments = [];
  let distance = 0;
  for (let endIndex = 1; endIndex < coordinates.length; endIndex += 1) {
    const start = coordinates[endIndex - 1];
    const end = coordinates[endIndex];
    const length = distanceMeters(start, end);
    if (length === 0) continue;
    segments.push({ start, end, distance, length, endIndex });
    distance += length;
  }
  return segments;
}

function findStopProjections(point, segments) {
  const projections = segments.map(({ start, end }) => projectOnSegment(point, start, end));
  const candidates = [];
  for (let i = 0; i < segments.length; i += 1) {
    const { distance, fraction } = projections[i];
    // Each nearby local minimum is a possible visit, including separate visits to shared roads.
    if (distance > MAX_STOP_SNAP_METERS || distance > (projections[i - 1]?.distance ?? Infinity) ||
        distance > (projections[i + 1]?.distance ?? Infinity)) continue;
    const { start, end, length, distance: segmentStart, endIndex } = segments[i];
    const progress = segmentStart + fraction * length;
    if (progress === candidates.at(-1)?.progress) continue;
    const coordinate = fraction === 0 ? start : fraction === 1 ? end : [
      start[0] + fraction * (end[0] - start[0]),
      start[1] + fraction * (end[1] - start[1]),
    ];
    candidates.push({ progress, distance, fraction, coordinate, endIndex });
  }
  return candidates;
}

function alignStops(layers) {
  let states = layers[0].map((candidate) => ({ candidate, score: candidate.distance, first: candidate }));
  for (const layer of layers.slice(1)) {
    let index = 0;
    let best = null;
    let bestCost = Infinity;
    const nextStates = [];
    for (const candidate of layer) {
      while (index < states.length && states[index].candidate.progress < candidate.progress - MIN_PROGRESS_METERS) {
        const state = states[index++];
        const cost = state.score - LENGTH_WEIGHT * state.candidate.progress;
        if (cost < bestCost) {
          best = state;
          bestCost = cost;
        }
      }
      if (best) nextStates.push({
        candidate,
        first: best.first,
        score: bestCost + candidate.distance + LENGTH_WEIGHT * candidate.progress,
      });
    }
    if (!nextStates.length) return null;
    states = nextStates;
  }
  return states.reduce((best, state) => !best || state.score < best.score ? state : best, null);
}

function extractSlice(coordinates, board, alight) {
  const points = [board.coordinate];
  const endVertex = alight.endIndex - (alight.fraction === 0 ? 1 : 0);
  for (let i = board.endIndex; i < endVertex; i += 1) {
    if (!sameCoordinate(points.at(-1), coordinates[i])) points.push(coordinates[i]);
  }
  if (!sameCoordinate(points.at(-1), alight.coordinate)) points.push(alight.coordinate);
  return points.length >= 2 ? points : [];
}

export function sliceRouteGeometry(coordinates, leg) {
  if (!isRouteShape(coordinates)) return [];
  const anchors = stationAnchors(leg);
  if (anchors.length < 2) return [];
  let previousSequence = null;
  let wrapIndex = -1;
  for (const [i, { sequence }] of anchors.entries()) {
    if (sequence == null) continue;
    if (sequence === previousSequence) return [];
    if (previousSequence != null && sequence < previousSequence) {
      if (wrapIndex >= 0) return [];
      wrapIndex = i;
    }
    previousSequence = sequence;
  }

  const segments = buildSegments(coordinates);
  const layers = anchors.map(({ point }) => findStopProjections(point, segments));
  const aligned = wrapIndex < 0 && alignStops(layers);
  if (aligned) return extractSlice(coordinates, aligned.first, aligned.candidate);
  if (wrapIndex < 0 && anchors.every(({ sequence }) => sequence != null)) return [];
  const gap = distanceMeters(coordinates[0], coordinates.at(-1));
  if (gap > MAX_LOOP_GAP_METERS || layers.some((layer) => !layer.length)) return [];

  const loopCoordinates = [...coordinates, ...coordinates];
  const loopSegments = buildSegments(loopCoordinates);
  const loopLayers = anchors.map(({ point }) => findStopProjections(point, loopSegments));
  const lapLength = segments.at(-1).distance + segments.at(-1).length + gap;
  let best = null;
  // Try one circuit with each first-stop visit so a second lap cannot satisfy an ambiguous match.
  for (const first of loopLayers[0]) {
    if (first.endIndex >= coordinates.length) break;
    const searchLayers = [[first]];
    for (let i = 1; i < loopLayers.length; i += 1) {
      const afterSeam = i >= (wrapIndex >= 0 ? wrapIndex : loopLayers.length - 1);
      searchLayers.push(loopLayers[i].filter(({ progress }) =>
        progress <= first.progress + lapLength &&
        (afterSeam ? progress >= lapLength : wrapIndex < 0 || progress <= lapLength)
      ));
    }
    const match = alignStops(searchLayers);
    if (match && (!best || match.score < best.score)) best = match;
  }
  return best ? extractSlice(loopCoordinates, best.first, best.candidate) : [];
}
