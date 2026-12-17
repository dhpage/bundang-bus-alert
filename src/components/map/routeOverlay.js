import { addMapMarker } from './mapMarker.js';
import { isAirportStation } from '../../services/transitPolicy.js';
import { getRouteTypeMeta, isValidLngLat, mapPointName } from './mapStyles.js';

export const ROUTE_OVERLAY_SOURCE_ID = 'bundang-route-plan-source';
export const ROUTE_OVERLAY_BUS_CASING_LAYER_ID = 'bundang-route-plan-bus-casing';
export const ROUTE_OVERLAY_BUS_LINE_LAYER_ID = 'bundang-route-plan-bus-line';
export const ROUTE_OVERLAY_WALK_CASING_LAYER_ID = 'bundang-route-plan-walk-casing';
export const ROUTE_OVERLAY_WALK_LINE_LAYER_ID = 'bundang-route-plan-walk-line';

export const ROUTE_OVERLAY_LAYER_IDS = [
  ROUTE_OVERLAY_BUS_CASING_LAYER_ID,
  ROUTE_OVERLAY_BUS_LINE_LAYER_ID,
  ROUTE_OVERLAY_WALK_CASING_LAYER_ID,
  ROUTE_OVERLAY_WALK_LINE_LAYER_ID,
];

export const ROUTE_MARKER_COLORS = {
  origin: '#10b981',
  transfer: '#f97316',
  destination: '#ef4444',
  board: '#0284c7',
  alight: '#475569',
};

const ROUTE_MARKER_Z_INDEX = {
  board: '46',
  alight: '46',
  transfer: '50',
  origin: '52',
  destination: '52',
  hover: '65',
};

export function createEmptyRouteOverlayGeoJson() {
  return {
    type: 'FeatureCollection',
    features: [],
  };
}

export function extractRoutePointLngLat(point) {
  if (!point) return null;
  if (Array.isArray(point) && point.length >= 2) {
    const lng = Number(point[0]);
    const lat = Number(point[1]);
    return isValidLngLat(lng, lat) ? [lng, lat] : null;
  }
  if (typeof point === 'object') {
    const rawLng = point.position?.lng ?? point.lng ?? point.x ?? point.longitude;
    const rawLat = point.position?.lat ?? point.lat ?? point.y ?? point.latitude;
    const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
    const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
    return isValidLngLat(lng, lat) ? [lng, lat] : null;
  }
  return null;
}

function normalizeCoordinateList(coords) {
  if (!Array.isArray(coords)) return [];
  const result = [];
  for (const item of coords) {
    const coord = extractRoutePointLngLat(item);
    if (coord) {
      result.push(coord);
    }
  }
  return result;
}

function getPointDisplayName(point, fallback = '지점') {
  const raw = mapPointName(point?.stationName ?? point?.name);
  return raw || fallback;
}

function getPointStationId(point) {
  if (point?.stationId != null && point.stationId !== '') {
    return String(point.stationId);
  }
  return null;
}

function approxDistanceMeters(coordA, coordB) {
  if (!coordA || !coordB) return Infinity;
  const avgLatRad = (((coordA[1] + coordB[1]) / 2) * Math.PI) / 180;
  const dLat = (coordB[1] - coordA[1]) * 111320;
  const dLng = (coordB[0] - coordA[0]) * 111320 * Math.cos(avgLatRad);
  return Math.hypot(dLat, dLng);
}

function isSameRouteStop(a, b, thresholdMeters = 25) {
  if (!a || !b) return false;
  const coordA = a.coord || extractRoutePointLngLat(a);
  const coordB = b.coord || extractRoutePointLngLat(b);
  const idA = a.stationId !== undefined ? a.stationId : getPointStationId(a);
  const idB = b.stationId !== undefined ? b.stationId : getPointStationId(b);

  if (idA && idB && String(idA) === String(idB)) {
    if (coordA && coordB) {
      return approxDistanceMeters(coordA, coordB) <= 80;
    }
    return true;
  }

  if (coordA && coordB) {
    return approxDistanceMeters(coordA, coordB) <= thresholdMeters;
  }
  return false;
}

function isLightHexColor(hex) {
  const raw = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return false;
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65;
}

export function resolveBusLegColor(leg) {
  if (typeof leg?.colorHex === 'string' && leg.colorHex.trim()) {
    return leg.colorHex.trim();
  }
  return getRouteTypeMeta({ routeType: leg?.routeType }).colorHex;
}

function buildLegCoordinates(leg, legIndex, legs, routePlan) {
  const mode = String(leg?.mode || '').toUpperCase();
  const explicit = normalizeCoordinateList(leg?.coordinates);
  if (explicit.length >= 2) {
    return explicit;
  }

  if (mode === 'WALK') {
    const fromCoord =
      extractRoutePointLngLat(leg?.from) ||
      (legIndex === 0 ? extractRoutePointLngLat(routePlan?.origin) : null);
    const toCoord =
      extractRoutePointLngLat(leg?.to) ||
      (legIndex === legs.length - 1 ? extractRoutePointLngLat(routePlan?.destination) : null);
    return fromCoord && toCoord ? [fromCoord, toCoord] : [];
  }

  if (mode === 'BUS') {
    const coords = [];
    const boardCoord = extractRoutePointLngLat(leg?.boardStation);
    if (boardCoord) coords.push(boardCoord);
    if (Array.isArray(leg?.passStations)) {
      for (const station of leg.passStations) {
        const c = extractRoutePointLngLat(station);
        if (c) coords.push(c);
      }
    }
    const alightCoord = extractRoutePointLngLat(leg?.alightStation);
    if (alightCoord) coords.push(alightCoord);
    return coords.length >= 2 ? coords : [];
  }

  return [];
}

/**
 * RouteCandidate 객체를 MapLibre GeoJSON FeatureCollection으로 변환합니다.
 */
export function buildRoutePlanGeoJson(routePlan) {
  if (!routePlan || !Array.isArray(routePlan.legs) || routePlan.legs.length === 0) {
    return createEmptyRouteOverlayGeoJson();
  }

  const planId = routePlan.id != null ? String(routePlan.id) : '';
  const features = [];

  for (let i = 0; i < routePlan.legs.length; i += 1) {
    const leg = routePlan.legs[i];
    if (!leg || typeof leg !== 'object') continue;
    const mode = String(leg.mode || '').toUpperCase();
    if (mode !== 'WALK' && mode !== 'BUS') continue;

    const coordinates = buildLegCoordinates(leg, i, routePlan.legs, routePlan);
    if (coordinates.length < 2) continue;

    const color = mode === 'BUS' ? resolveBusLegColor(leg) : '#475569';
    features.push({
      type: 'Feature',
      properties: {
        featureType: 'route-plan-leg',
        planId,
        legIndex: i,
        geometrySource: mode === 'BUS' ? leg.geometrySource || 'station_fallback' : 'walk',
        active: routePlan.activeLegIndex == null || i === routePlan.activeLegIndex,
        mode,
        color,
        routeId: leg.routeId != null ? String(leg.routeId) : '',
        routeName: leg.routeName != null ? String(leg.routeName) : '',
        routeType: mode === 'WALK' ? 'WALK' : String(leg.routeType || 'REGULAR').toUpperCase(),
        distanceMeters: Number.isFinite(Number(leg.distanceMeters))
          ? Number(leg.distanceMeters)
          : null,
        durationSec: Number.isFinite(Number(leg.durationSec)) ? Number(leg.durationSec) : null,
      },
      geometry: {
        type: 'LineString',
        coordinates,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function pushUniqueString(list, value) {
  const clean = String(value || '').trim();
  if (clean && !list.includes(clean)) {
    list.push(clean);
  }
}

/**
 * 출발지·승차·환승·하차·도착지 핵심 마커 목록을 중복 없이 추출합니다.
 */
export function extractRoutePlanStops(routePlan) {
  if (!routePlan || typeof routePlan !== 'object') return [];

  const legs = Array.isArray(routePlan.legs) ? routePlan.legs : [];
  const busLegs = legs.filter((leg) => String(leg?.mode || '').toUpperCase() === 'BUS');
  const firstLeg = legs[0] || null;
  const lastLeg = legs[legs.length - 1] || null;
  const firstBusLeg = busLegs[0] || null;
  const lastBusLeg = busLegs[busLegs.length - 1] || null;

  const originSource = routePlan.origin || firstLeg?.from || firstBusLeg?.boardStation || null;
  const originCoord = extractRoutePointLngLat(originSource);
  const originEntry = originCoord
    ? {
        key: 'origin',
        role: 'origin',
        shortBadge: '출발',
        name: getPointDisplayName(originSource, '출발지'),
        stationId: getPointStationId(originSource),
        boardRouteNames: [],
        alightRouteNames: [],
        routeNames: [],
        colorHex: ROUTE_MARKER_COLORS.origin,
        coord: originCoord,
        position: { lat: originCoord[1], lng: originCoord[0] },
      }
    : null;

  const destSource = routePlan.destination || lastLeg?.to || lastBusLeg?.alightStation || null;
  const destCoord = extractRoutePointLngLat(destSource);
  const destEntry = destCoord
    ? {
        key: 'destination',
        role: 'destination',
        shortBadge: '도착',
        name: getPointDisplayName(destSource, '도착지'),
        stationId: getPointStationId(destSource),
        boardRouteNames: [],
        alightRouteNames: [],
        routeNames: [],
        colorHex: ROUTE_MARKER_COLORS.destination,
        coord: destCoord,
        position: { lat: destCoord[1], lng: destCoord[0] },
      }
    : null;

  const transferEntries = [];
  const registerTransferSource = (source, idx) => {
    const coord = extractRoutePointLngLat(source);
    if (!coord) return;
    const candidate = {
      key: `transfer-${idx}`,
      role: 'transfer',
      shortBadge: '환승',
      name: getPointDisplayName(source, '환승 정류장'),
      stationId: getPointStationId(source),
      boardRouteNames: [],
      alightRouteNames: [],
      routeNames: [],
      colorHex: ROUTE_MARKER_COLORS.transfer,
      coord,
      position: { lat: coord[1], lng: coord[0] },
    };
    if (originEntry && isSameRouteStop(candidate, originEntry)) return;
    if (destEntry && isSameRouteStop(candidate, destEntry)) return;
    if (transferEntries.some((entry) => isSameRouteStop(candidate, entry))) return;
    transferEntries.push(candidate);
  };

  if (routePlan.transferStation) {
    registerTransferSource(routePlan.transferStation, 0);
  } else if (busLegs.length >= 2) {
    for (let i = 0; i < busLegs.length - 1; i += 1) {
      const nextBoard = busLegs[i + 1]?.boardStation;
      const prevAlight = busLegs[i]?.alightStation;
      registerTransferSource(
        extractRoutePointLngLat(nextBoard) ? nextBoard : prevAlight,
        i
      );
    }
  }

  const intermediateStops = [];

  busLegs.forEach((busLeg, busIndex) => {
    const routeName = String(busLeg?.routeName || '').trim();
    const legColor = resolveBusLegColor(busLeg);

    if (busLeg.boardStation) {
      const boardCoord = extractRoutePointLngLat(busLeg.boardStation);
      if (boardCoord) {
        const boardProbe = {
          stationId: getPointStationId(busLeg.boardStation),
          coord: boardCoord,
        };
        if (originEntry && isSameRouteStop(boardProbe, originEntry)) {
          pushUniqueString(originEntry.boardRouteNames, routeName);
          pushUniqueString(originEntry.routeNames, routeName);
        } else {
          const matchedTransfer = transferEntries.find((t) => isSameRouteStop(boardProbe, t));
          if (matchedTransfer) {
            pushUniqueString(matchedTransfer.boardRouteNames, routeName);
            pushUniqueString(matchedTransfer.routeNames, routeName);
          } else {
            const existingBoard = intermediateStops.find(
              (s) => s.role === 'board' && isSameRouteStop(boardProbe, s)
            );
            if (existingBoard) {
              pushUniqueString(existingBoard.routeNames, routeName);
            } else {
              const boardStop = {
                key: `board-${busIndex}`,
                role: 'board',
                shortBadge: '승차',
                name: getPointDisplayName(busLeg.boardStation, '승차 정류장'),
                stationId: boardProbe.stationId,
                routeNames: [],
                colorHex: legColor,
                coord: boardCoord,
                position: { lat: boardCoord[1], lng: boardCoord[0] },
              };
              pushUniqueString(boardStop.routeNames, routeName);
              intermediateStops.push(boardStop);
            }
          }
        }
      }
    }

    if (busLeg.alightStation) {
      const alightCoord = extractRoutePointLngLat(busLeg.alightStation);
      if (alightCoord) {
        const alightProbe = {
          stationId: getPointStationId(busLeg.alightStation),
          coord: alightCoord,
        };
        if (destEntry && isSameRouteStop(alightProbe, destEntry)) {
          pushUniqueString(destEntry.alightRouteNames, routeName);
          pushUniqueString(destEntry.routeNames, routeName);
        } else {
          const matchedTransfer = transferEntries.find((t) => isSameRouteStop(alightProbe, t));
          if (matchedTransfer) {
            pushUniqueString(matchedTransfer.alightRouteNames, routeName);
            pushUniqueString(matchedTransfer.routeNames, routeName);
          } else {
            const existingAlight = intermediateStops.find(
              (s) =>
                (s.role === 'alight' || s.role === 'board') &&
                isSameRouteStop(alightProbe, s)
            );
            if (existingAlight) {
              pushUniqueString(existingAlight.routeNames, routeName);
            } else {
              const alightStop = {
                key: `alight-${busIndex}`,
                role: 'alight',
                shortBadge: '하차',
                name: getPointDisplayName(busLeg.alightStation, '하차 정류장'),
                stationId: alightProbe.stationId,
                routeNames: [],
                colorHex: legColor,
                coord: alightCoord,
                position: { lat: alightCoord[1], lng: alightCoord[0] },
              };
              pushUniqueString(alightStop.routeNames, routeName);
              intermediateStops.push(alightStop);
            }
          }
        }
      }
    }
  });

  const combined = [];

  if (originEntry) {
    const suffix = originEntry.boardRouteNames.length
      ? ` (${originEntry.boardRouteNames.join(', ')}번 승차)`
      : '';
    combined.push({
      key: originEntry.key,
      role: originEntry.role,
      shortBadge: originEntry.shortBadge,
      label: `출발 · ${originEntry.name}${suffix}`,
      name: originEntry.name,
      stationId: originEntry.stationId,
      routeNames: originEntry.routeNames,
      colorHex: originEntry.colorHex,
      coord: originEntry.coord,
      position: originEntry.position,
    });
  }

  for (const stop of intermediateStops) {
    const suffix = stop.routeNames.length ? ` (${stop.routeNames.join(', ')}번)` : '';
    combined.push({
      key: stop.key,
      role: stop.role,
      shortBadge: stop.shortBadge,
      label: `${stop.shortBadge} · ${stop.name}${suffix}`,
      name: stop.name,
      stationId: stop.stationId,
      routeNames: stop.routeNames,
      colorHex: stop.colorHex,
      coord: stop.coord,
      position: stop.position,
    });
  }

  for (const transfer of transferEntries) {
    combined.push({
      key: transfer.key,
      role: transfer.role,
      shortBadge: transfer.shortBadge,
      label: `환승 · ${transfer.name}`,
      name: transfer.name,
      stationId: transfer.stationId,
      routeNames: transfer.routeNames,
      colorHex: transfer.colorHex,
      coord: transfer.coord,
      position: transfer.position,
    });
  }

  if (destEntry) {
    const suffix = destEntry.alightRouteNames.length
      ? ` (${destEntry.alightRouteNames.join(', ')}번 하차)`
      : '';
    combined.push({
      key: destEntry.key,
      role: destEntry.role,
      shortBadge: destEntry.shortBadge,
      label: `도착 · ${destEntry.name}${suffix}`,
      name: destEntry.name,
      stationId: destEntry.stationId,
      routeNames: destEntry.routeNames,
      colorHex: destEntry.colorHex,
      coord: destEntry.coord,
      position: destEntry.position,
    });
  }

  return combined.filter(stop => !isAirportStation(stop));
}

/**
 * 경로의 모든 좌표를 포함하는 경계 박스(LngLatBounds 호환)를 계산합니다.
 */
export function computeRoutePlanBounds(routePlan) {
  if (!routePlan || typeof routePlan !== 'object') return null;

  const points = [];
  const pushCoord = (coord) => {
    if (coord) points.push(coord);
  };

  pushCoord(extractRoutePointLngLat(routePlan.origin));
  pushCoord(extractRoutePointLngLat(routePlan.destination));
  pushCoord(extractRoutePointLngLat(routePlan.transferStation));

  const geoJson = buildRoutePlanGeoJson(routePlan);
  for (const feature of geoJson.features) {
    const coords = feature?.geometry?.coordinates;
    if (Array.isArray(coords)) {
      for (const coord of coords) {
        pushCoord(extractRoutePointLngLat(coord));
      }
    }
  }

  const legs = Array.isArray(routePlan.legs) ? routePlan.legs : [];
  for (const leg of legs) {
    if (!leg || typeof leg !== 'object') continue;
    pushCoord(extractRoutePointLngLat(leg.from));
    pushCoord(extractRoutePointLngLat(leg.to));
    pushCoord(extractRoutePointLngLat(leg.boardStation));
    pushCoord(extractRoutePointLngLat(leg.alightStation));
    if (Array.isArray(leg.passStations)) {
      for (const pass of leg.passStations) {
        pushCoord(extractRoutePointLngLat(pass));
      }
    }
  }

  if (points.length === 0) return null;

  let minLng = points[0][0];
  let maxLng = points[0][0];
  let minLat = points[0][1];
  let maxLat = points[0][1];

  for (let i = 1; i < points.length; i += 1) {
    const [lng, lat] = points[i];
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  return {
    minLng,
    minLat,
    maxLng,
    maxLat,
    sw: [minLng, minLat],
    ne: [maxLng, maxLat],
    center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
    pointCount: points.length,
    isSinglePoint: minLng === maxLng && minLat === maxLat,
  };
}

/**
 * 라이트/다크 테마 및 캔버스 CSS invert 필터를 고려한 경로 오버레이 스타일을 계산합니다.
 */
export function getRouteOverlayPaintStyle({
  theme = 'light',
  isLightMinimal = false,
  usingMinimalFallback = false,
} = {}) {
  const isDark = theme === 'dark';
  const minimalLight = !isDark && !usingMinimalFallback && isLightMinimal;

  return {
    theme: isDark ? 'dark' : 'light',
    busCasingColor: isDark ? '#ffffff' : minimalLight ? '#334155' : '#ffffff',
    busCasingOpacity: isDark ? 0.92 : minimalLight ? 0.45 : 0.94,
    busLineOpacity: 0.96,
    walkLineColor: isDark ? '#0369a1' : '#0284c7',
    walkCasingColor: isDark ? '#ffffff' : minimalLight ? '#334155' : '#ffffff',
    walkCasingOpacity: isDark ? 0.9 : minimalLight ? 0.35 : 0.94,
    walkLineOpacity: 0.96,
    walkDashArray: [1.6, 1.4],
  };
}

export function getRoutePlanKey(routePlan) {
  if (!routePlan || !Array.isArray(routePlan.legs) || routePlan.legs.length === 0) return '';
  if (routePlan.id != null && routePlan.id !== '') return String(routePlan.id);
  const originCoord = extractRoutePointLngLat(routePlan.origin)?.join(',') || '';
  const destCoord = extractRoutePointLngLat(routePlan.destination)?.join(',') || '';
  const legSig = routePlan.legs
    .map((l) => `${l?.mode || ''}:${l?.routeId || l?.routeName || ''}`)
    .join('|');
  return `${originCoord}->${destCoord}::${legSig}`;
}

export function createRouteOverlayMarkerDom(stop, options = {}) {
  const isDark =
    options.theme === 'dark' ||
    (typeof document !== 'undefined' &&
      document.documentElement?.getAttribute?.('data-theme') === 'dark');

  const isMajor =
    stop.role === 'origin' || stop.role === 'destination' || stop.role === 'transfer';
  const pinSize = isMajor ? 26 : 21;
  const baseZIndex = ROUTE_MARKER_Z_INDEX[stop.role] || '46';

  const rootEl = document.createElement('div');
  rootEl.className = 'bundang-route-marker';
  rootEl.setAttribute('data-route-marker', stop.role);
  rootEl.setAttribute('data-route-stop-key', stop.key);
  rootEl.setAttribute('aria-label', stop.label);
  rootEl.setAttribute('role', 'img');
  rootEl.style.width = `${pinSize}px`;
  rootEl.style.height = `${pinSize}px`;
  rootEl.style.display = 'flex';
  rootEl.style.alignItems = 'center';
  rootEl.style.justifyContent = 'center';
  rootEl.style.pointerEvents = 'auto';
  rootEl.style.cursor = 'default';
  rootEl.style.zIndex = baseZIndex;

  const pinEl = document.createElement('span');
  pinEl.className = 'bundang-route-marker-pin';
  pinEl.style.width = `${pinSize}px`;
  pinEl.style.height = `${pinSize}px`;
  pinEl.style.borderRadius = '9999px';
  pinEl.style.display = 'inline-flex';
  pinEl.style.alignItems = 'center';
  pinEl.style.justifyContent = 'center';
  pinEl.style.backgroundColor = stop.colorHex;
  pinEl.style.color = isLightHexColor(stop.colorHex) ? '#0f172a' : '#ffffff';
  pinEl.style.border = isDark ? '2.5px solid #f8fafc' : '2.5px solid #ffffff';
  pinEl.style.boxShadow = isDark
    ? '0 0 0 1.5px rgba(15, 23, 42, 0.85), 0 4px 12px rgba(2, 6, 23, 0.7)'
    : '0 3px 10px rgba(15, 23, 42, 0.34)';
  pinEl.style.fontSize = isMajor ? '11px' : '10px';
  pinEl.style.fontWeight = '900';
  pinEl.style.lineHeight = '1';
  pinEl.style.flexShrink = '0';
  pinEl.textContent = stop.shortBadge.slice(0, 1);
  rootEl.appendChild(pinEl);

  const labelEl = document.createElement('span');
  labelEl.className = 'bundang-route-marker-label';
  labelEl.dataset.role = stop.role;
  labelEl.style.setProperty('--route-marker-color', stop.colorHex);
  labelEl.style.position = 'absolute';
  labelEl.style.bottom = `${pinSize + 5}px`;
  labelEl.style.left = '50%';
  labelEl.style.transform = 'translateX(-50%)';
  labelEl.style.whiteSpace = 'nowrap';
  labelEl.style.maxWidth = '210px';
  labelEl.style.overflow = 'hidden';
  labelEl.style.textOverflow = 'ellipsis';
  labelEl.style.padding = '3px 8px';
  labelEl.style.borderRadius = '9999px';
  labelEl.style.fontSize = '11px';
  labelEl.style.fontWeight = '800';
  labelEl.style.lineHeight = '1.2';
  labelEl.style.pointerEvents = 'none';
  labelEl.style.backgroundColor = isDark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.97)';
  labelEl.style.color = isDark ? '#f8fafc' : '#0f172a';
  labelEl.style.border = `1.5px solid ${stop.colorHex}`;
  labelEl.style.boxShadow = isDark
    ? '0 4px 14px rgba(2, 6, 23, 0.65)'
    : '0 4px 10px rgba(15, 23, 42, 0.22)';
  labelEl.textContent = stop.label;
  rootEl.appendChild(labelEl);

  rootEl.addEventListener('mouseenter', () => {
    rootEl.style.zIndex = ROUTE_MARKER_Z_INDEX.hover;
  });
  rootEl.addEventListener('mouseleave', () => {
    rootEl.style.zIndex = baseZIndex;
  });

  return rootEl;
}

export function syncRouteOverlayLayers(map, routePlan, options = {}) {
  if (!map || typeof map.getStyle !== 'function') return false;

  try {
    const styleSpec = map.getStyle();
    if (!styleSpec) return false;

    const isActive = Boolean(options.active !== false && routePlan?.legs?.length);
    const geoJson = isActive
      ? buildRoutePlanGeoJson(routePlan)
      : createEmptyRouteOverlayGeoJson();
    const visibility = isActive && geoJson.features.length > 0 ? 'visible' : 'none';
    const paintStyle = getRouteOverlayPaintStyle(options);

    const existingSource = map.getSource(ROUTE_OVERLAY_SOURCE_ID);
    if (existingSource && typeof existingSource.setData === 'function') {
      existingSource.setData(geoJson);

      if (map.getLayer(ROUTE_OVERLAY_BUS_CASING_LAYER_ID)) {
        map.setPaintProperty(
          ROUTE_OVERLAY_BUS_CASING_LAYER_ID,
          'line-color',
          paintStyle.busCasingColor
        );
        map.setPaintProperty(
          ROUTE_OVERLAY_BUS_CASING_LAYER_ID,
          'line-opacity',
          paintStyle.busCasingOpacity
        );
        map.setLayoutProperty(ROUTE_OVERLAY_BUS_CASING_LAYER_ID, 'visibility', visibility);
      }

      if (map.getLayer(ROUTE_OVERLAY_BUS_LINE_LAYER_ID)) {
        map.setPaintProperty(
          ROUTE_OVERLAY_BUS_LINE_LAYER_ID,
          'line-opacity',
          routePlan?.activeLegIndex == null ? paintStyle.busLineOpacity
            : ['case', ['get', 'active'], 1, 0.52]
        );
        map.setLayoutProperty(ROUTE_OVERLAY_BUS_LINE_LAYER_ID, 'visibility', visibility);
      }

      if (map.getLayer(ROUTE_OVERLAY_WALK_CASING_LAYER_ID)) {
        map.setPaintProperty(
          ROUTE_OVERLAY_WALK_CASING_LAYER_ID,
          'line-color',
          paintStyle.walkCasingColor
        );
        map.setPaintProperty(
          ROUTE_OVERLAY_WALK_CASING_LAYER_ID,
          'line-opacity',
          paintStyle.walkCasingOpacity
        );
        map.setLayoutProperty(ROUTE_OVERLAY_WALK_CASING_LAYER_ID, 'visibility', visibility);
      }

      if (map.getLayer(ROUTE_OVERLAY_WALK_LINE_LAYER_ID)) {
        map.setPaintProperty(
          ROUTE_OVERLAY_WALK_LINE_LAYER_ID,
          'line-color',
          paintStyle.walkLineColor
        );
        map.setPaintProperty(
          ROUTE_OVERLAY_WALK_LINE_LAYER_ID,
          'line-opacity',
          paintStyle.walkLineOpacity
        );
        map.setPaintProperty(
          ROUTE_OVERLAY_WALK_LINE_LAYER_ID,
          'line-dasharray',
          paintStyle.walkDashArray
        );
        map.setLayoutProperty(ROUTE_OVERLAY_WALK_LINE_LAYER_ID, 'visibility', visibility);
      }

      return true;
    }

    map.addSource(ROUTE_OVERLAY_SOURCE_ID, {
      type: 'geojson',
      data: geoJson,
    });

    const layers = styleSpec.layers || [];
    const firstLabelLayer =
      layers.find((layer) => layer.type === 'symbol' && layer.layout?.['text-field']) ||
      layers.find((layer) => layer.type === 'symbol');
    const beforeId = firstLabelLayer ? firstLabelLayer.id : undefined;

    map.addLayer(
      {
        id: ROUTE_OVERLAY_BUS_CASING_LAYER_ID,
        type: 'line',
        source: ROUTE_OVERLAY_SOURCE_ID,
        filter: ['==', ['get', 'mode'], 'BUS'],
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility,
        },
        paint: {
          'line-color': paintStyle.busCasingColor,
          'line-opacity': paintStyle.busCasingOpacity,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 13, 9.5, 16, 12.5],
        },
      },
      beforeId
    );

    map.addLayer(
      {
        id: ROUTE_OVERLAY_BUS_LINE_LAYER_ID,
        type: 'line',
        source: ROUTE_OVERLAY_SOURCE_ID,
        filter: ['==', ['get', 'mode'], 'BUS'],
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility,
        },
        paint: {
          'line-color': ['coalesce', ['get', 'color'], '#16A34A'],
          'line-opacity': routePlan?.activeLegIndex == null ? paintStyle.busLineOpacity
            : ['case', ['get', 'active'], 1, 0.52],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 13, 5.8, 16, 8],
        },
      },
      beforeId
    );

    map.addLayer(
      {
        id: ROUTE_OVERLAY_WALK_CASING_LAYER_ID,
        type: 'line',
        source: ROUTE_OVERLAY_SOURCE_ID,
        filter: ['==', ['get', 'mode'], 'WALK'],
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility,
        },
        paint: {
          'line-color': paintStyle.walkCasingColor,
          'line-opacity': paintStyle.walkCasingOpacity,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5.5, 13, 7.5, 16, 9.5],
        },
      },
      beforeId
    );

    map.addLayer(
      {
        id: ROUTE_OVERLAY_WALK_LINE_LAYER_ID,
        type: 'line',
        source: ROUTE_OVERLAY_SOURCE_ID,
        filter: ['==', ['get', 'mode'], 'WALK'],
        layout: {
          'line-join': 'round',
          'line-cap': 'butt',
          visibility,
        },
        paint: {
          'line-color': paintStyle.walkLineColor,
          'line-opacity': paintStyle.walkLineOpacity,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 13, 4.2, 16, 5.5],
          'line-dasharray': paintStyle.walkDashArray,
        },
      },
      beforeId
    );

    return true;
  } catch {
    return false;
  }
}

export function clearRouteOverlayLayers(map) {
  return syncRouteOverlayLayers(map, null, { active: false });
}

export function clearRouteOverlayMarkers(existingMarkers) {
  if (!Array.isArray(existingMarkers)) return [];
  for (const marker of existingMarkers) {
    try {
      marker?.remove?.();
    } catch {
      // 이미 해제된 마커 예외 무시
    }
  }
  return [];
}

export function syncRouteOverlayMarkers(
  map,
  maplibregl,
  routePlan,
  existingMarkers = [],
  options = {}
) {
  clearRouteOverlayMarkers(existingMarkers);

  const isActive = Boolean(options.active !== false && routePlan?.legs?.length);
  if (!map || !maplibregl || !isActive) {
    return [];
  }

  const stops = extractRoutePlanStops(routePlan);
  const nextMarkers = [];

  for (const stop of stops) {
    const element = createRouteOverlayMarkerDom(stop, options);
    const marker = addMapMarker(map, maplibregl, element, stop.coord);
    nextMarkers.push(marker);
  }

  return nextMarkers;
}

export function fitRoutePlanBounds(map, maplibregl, routePlan, options = {}) {
  const bounds = computeRoutePlanBounds(routePlan);
  if (!map || !bounds) return false;

  try {
    if (bounds.isSinglePoint) {
      map.easeTo({
        center: bounds.center,
        zoom: 15.2,
        duration: 550,
      });
      return true;
    }

    const rect = options.containerEl?.getBoundingClientRect?.();
    const width = rect?.width || 400;
    const height = rect?.height || 400;
    const padX = Math.min(54, Math.max(20, Math.floor(width * 0.13)));
    const padTop = Math.min(80, Math.max(28, Math.floor(height * 0.18)));
    const padBottom = Math.min(72, Math.max(24, Math.floor(height * 0.18)));
    const isMobile =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 768px)').matches;

    const lngLatBounds = maplibregl?.LngLatBounds
      ? new maplibregl.LngLatBounds(bounds.sw, bounds.ne)
      : [bounds.sw, bounds.ne];

    map.fitBounds(lngLatBounds, {
      padding: {
        top: isMobile ? Math.min(80, Math.floor(height * 0.34)) : padTop,
        bottom: isMobile ? Math.min(48, Math.floor(height * 0.2)) : padBottom,
        left: padX,
        right: padX,
      },
      maxZoom: 15.8,
      duration: 550,
    });
    return true;
  } catch {
    return false;
  }
}
