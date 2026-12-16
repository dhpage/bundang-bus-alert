import { sanitizeDirectionText, sanitizeNextStationName } from '../../services/directionLabels.js';

/**
 * 분당 버스 알리미 Beta 지도 스타일·유형별 색상·좌표 정규화 유틸리티
 *
 * 유료 API 키나 클라이언트 노출용 환경변수를 일절 사용하지 않고,
 * 무료 오픈소스 벡터 타일(CARTO / OpenFreeMap)과 내부 폴백 스타일만 정의합니다.
 */

export const BUNDANG_CENTER = [127.1232, 37.3852]; // 서현역~수내역 분당 중심 축
export const BUNDANG_ZOOM = 14.4; // 초기 로드 시 주변 정류장이 바로 보이는 줌 레벨
export const STATION_MIN_ZOOM = 13.5; // 정류소 점 표시 최소 줌
export const STATION_LABEL_MIN_ZOOM = 16.2; // 정류소 이름 라벨 표시 최소 줌 (겹침 방지)
export const SIGNAL_MIN_ZOOM = 15; // 교차로 신호등 표시 최소 줌
export const USER_LOCATION_ZOOM = 15.2; // 내 위치 복귀 시 최소 줌

export const MAP_STYLES = [
  {
    id: 'voyager',
    label: 'Voyager',
    description: 'CARTO Voyager (기본)',
    url: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
    isLightMinimal: false,
  },
  {
    id: 'positron',
    label: 'Positron',
    description: 'OpenFreeMap Positron',
    url: 'https://tiles.openfreemap.org/styles/positron',
    isLightMinimal: true,
  },
  {
    id: 'liberty',
    label: 'OpenFreeMap',
    description: 'OpenFreeMap Liberty',
    url: 'https://tiles.openfreemap.org/styles/liberty',
    isLightMinimal: false,
  },
];

export const MINIMAL_FALLBACK_STYLE = {
  version: 8,
  name: 'Bundang Minimal Fallback',
  sources: {},
  layers: [
    {
      id: 'bundang-fallback-background',
      type: 'background',
      paint: {
        'background-color': '#f1f5f9',
      },
    },
  ],
};

export const CROWDING_META = {
  LOW: {
    key: 'LOW',
    label: '여유',
    bgHex: '#059669',
    borderHex: '#a7f3d0',
    textHex: '#ffffff',
    ringHex: 'rgba(5, 150, 105, 0.32)',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-600',
  },
  MEDIUM: {
    key: 'MEDIUM',
    label: '보통',
    bgHex: '#facc15',
    borderHex: '#fef08a',
    textHex: '#0f172a',
    ringHex: 'rgba(234, 179, 8, 0.34)',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    dotClass: 'bg-amber-400',
  },
  HIGH: {
    key: 'HIGH',
    label: '혼잡',
    bgHex: '#ea580c',
    borderHex: '#fed7aa',
    textHex: '#ffffff',
    ringHex: 'rgba(234, 88, 12, 0.34)',
    badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
    dotClass: 'bg-orange-600',
  },
  FULL: {
    key: 'FULL',
    label: '만차',
    bgHex: '#dc2626',
    borderHex: '#fecaca',
    textHex: '#ffffff',
    ringHex: 'rgba(220, 38, 38, 0.36)',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    dotClass: 'bg-rose-600',
  },
  UNKNOWN: {
    key: 'UNKNOWN',
    label: '정보 없음',
    bgHex: '#475569',
    borderHex: '#cbd5e1',
    textHex: '#ffffff',
    ringHex: 'rgba(71, 85, 105, 0.28)',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-500',
  },
};

/**
 * 카카오버스 스타일 버스 유형별 고정 색상 체계
 * - 마을버스(VILLAGE): 노랑 (#EAB308 / #FACC15, 어두운 텍스트)
 * - 시내버스(REGULAR): 초록 (#16A34A)
 * - 광역·직행(WIDE / EXPRESS): 빨강 (#DC2626)
 * - 공항버스(AIRPORT): 갈색 (#92400E)
 */
export const ROUTE_TYPE_META = {
  VILLAGE: {
    label: '마을',
    colorHex: '#EAB308',
    markerBgHex: '#FACC15',
    markerTextHex: '#0F172A',
    markerBorderHex: '#CA8A04',
    badgeClass: 'bg-amber-400 text-slate-950 border border-amber-500',
    dotClass: 'bg-amber-400',
  },
  REGULAR: {
    label: '시내',
    colorHex: '#16A34A',
    markerBgHex: '#16A34A',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#15803D',
    badgeClass: 'bg-emerald-600 text-white',
    dotClass: 'bg-emerald-600',
  },
  EXPRESS: {
    label: '직행좌석',
    colorHex: '#DC2626',
    markerBgHex: '#DC2626',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#B91C1C',
    badgeClass: 'bg-red-600 text-white',
    dotClass: 'bg-red-600',
  },
  WIDE: {
    label: '광역',
    colorHex: '#DC2626',
    markerBgHex: '#DC2626',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#B91C1C',
    badgeClass: 'bg-red-600 text-white',
    dotClass: 'bg-red-600',
  },
  AIRPORT: {
    label: '공항',
    colorHex: '#92400E',
    markerBgHex: '#92400E',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#78350F',
    badgeClass: 'bg-amber-900 text-white',
    dotClass: 'bg-amber-900',
  },
  NIGHT: {
    label: '심야',
    colorHex: '#4F46E5',
    markerBgHex: '#4F46E5',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#4338CA',
    badgeClass: 'bg-indigo-600 text-white',
    dotClass: 'bg-indigo-600',
  },
  OTHER: {
    label: '버스',
    colorHex: '#2563EB',
    markerBgHex: '#2563EB',
    markerTextHex: '#FFFFFF',
    markerBorderHex: '#1D4ED8',
    badgeClass: 'bg-blue-600 text-white',
    dotClass: 'bg-blue-600',
  },
};

export const SIGNAL_PHASE_META = {
  GREEN: { label: '녹색', activeBulb: 'green', bgHex: '#22C55E', borderHex: '#BBF7D0' },
  ARROW: { label: '직좌', activeBulb: 'green', bgHex: '#22C55E', borderHex: '#BBF7D0' },
  YELLOW: { label: '황색', activeBulb: 'yellow', bgHex: '#FACC15', borderHex: '#FEF08A' },
  RED: { label: '적색', activeBulb: 'red', bgHex: '#EF4444', borderHex: '#FECACA' },
  FLASHING: { label: '점멸', activeBulb: 'yellow', bgHex: '#FACC15', borderHex: '#FEF08A' },
  UNKNOWN: { label: '미확인', activeBulb: 'none', bgHex: '#64748B', borderHex: '#E2E8F0' },
};

export const INCIDENT_SEVERITY_META = {
  LOW: { label: '경미', bgHex: '#f59e0b', textHex: '#0f172a' },
  MODERATE: { label: '주의', bgHex: '#ea580c', textHex: '#ffffff' },
  HIGH: { label: '심각', bgHex: '#dc2626', textHex: '#ffffff' },
  CRITICAL: { label: '통제', bgHex: '#991b1b', textHex: '#ffffff' },
};

export const DATA_STATUS_META = {
  LIVE: {
    label: '실시간 연동',
    shortLabel: '실시간',
    dotClass: 'bg-emerald-500 animate-pulse',
    pillClass: 'bg-emerald-50/95 text-emerald-800 border-emerald-200/90',
  },
  FALLBACK: {
    label: '모의 데이터 폴백',
    shortLabel: '모의 폴백',
    dotClass: 'bg-amber-500',
    pillClass: 'bg-amber-50/95 text-amber-900 border-amber-200/90',
  },
  NO_BUSES: {
    label: '운행 차량 없음',
    shortLabel: '운행 없음',
    dotClass: 'bg-slate-400',
    pillClass: 'bg-slate-100/95 text-slate-700 border-slate-200/90',
  },
  LOADING: {
    label: '불러오는 중',
    shortLabel: '불러오는 중',
    dotClass: 'bg-sky-500 animate-pulse',
    pillClass: 'bg-white/95 text-slate-700 border-slate-200/90',
  },
};

export function isValidLngLat(lng, lat) {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90 &&
    !(lng === 0 && lat === 0)
  );
}

export function getStationLngLat(station) {
  if (!station || typeof station !== 'object') return null;
  const rawLng = station.position?.lng ?? station.lng ?? station.x;
  const rawLat = station.position?.lat ?? station.lat ?? station.y;
  const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
  const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
  return isValidLngLat(lng, lat) ? [lng, lat] : null;
}

export function getBusLngLat(bus) {
  if (!bus || typeof bus !== 'object') return null;
  const rawLng = bus.position?.lng ?? bus.lng;
  const rawLat = bus.position?.lat ?? bus.lat;
  const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
  const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
  return isValidLngLat(lng, lat) ? [lng, lat] : null;
}

// Selection, marker reuse and layout must use the same identity.
export function getBusKey(bus, index) {
  if (bus?.busId) return String(bus.busId);
  if (bus?.routeId && bus?.vehicleNo) return `${bus.routeId}-${bus.vehicleNo}`;
  if (bus?.vehicleNo) return String(bus.vehicleNo);
  return `bus-${index}`;
}

export function extractRouteCoordinates(polyline, stations) {
  const safePolyline = Array.isArray(polyline) ? polyline : [];
  const lineCoords = [];

  for (const point of safePolyline) {
    let lng = NaN;
    let lat = NaN;
    if (Array.isArray(point) && point.length >= 2) {
      lng = Number(point[0]);
      lat = Number(point[1]);
    } else if (point && typeof point === 'object') {
      lng = Number(point.lng ?? point.x);
      lat = Number(point.lat ?? point.y);
    }
    if (isValidLngLat(lng, lat)) {
      lineCoords.push([lng, lat]);
    }
  }

  if (lineCoords.length >= 2) {
    return lineCoords;
  }

  const safeStations = Array.isArray(stations) ? stations : [];
  const stationCoords = [];
  for (const station of safeStations) {
    const coord = getStationLngLat(station);
    if (coord) {
      stationCoords.push(coord);
    }
  }
  return stationCoords;
}

export function normalizeUserLocation(location) {
  if (!location) return null;
  if (Array.isArray(location) && location.length >= 2) {
    const lng = Number(location[0]);
    const lat = Number(location[1]);
    return isValidLngLat(lng, lat) ? { lng, lat, accuracy: null } : null;
  }
  if (typeof location === 'object') {
    const rawLng = location.position?.lng ?? location.lng ?? location.longitude ?? location.x;
    const rawLat = location.position?.lat ?? location.lat ?? location.latitude ?? location.y;
    const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
    const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
    if (!isValidLngLat(lng, lat)) return null;
    const rawAcc = location.accuracy;
    const accuracy =
      typeof rawAcc === 'number' && Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;
    return { lng, lat, accuracy };
  }
  return null;
}

const NON_STOP_STATION_PATTERN =
  /\(\s*미정차\s*\)|\[\s*미정차\s*\]|미정차|\(\s*경유\s*\)|\[\s*경유\s*\]|미정차정류소|가상정류소/i;

export function isYatap3DownboundException(station) {
  // 방향이 비슷한 다른 방문을 추측하지 않고 서버가 식별한 예외만 표시한다.
  return station?.isNonStopException === true;
}

export function isNonStopStation(station) {
  if (!station || typeof station !== 'object') return false;
  if (isYatap3DownboundException(station)) return false;
  const name = String(station.stationName ?? station.name ?? '');
  return station.isNonStop === true || NON_STOP_STATION_PATTERN.test(name);
}

export function getDisplayStationName(station, fallback = '정류소') {
  const rawName = String(station?.stationName ?? station?.name ?? '').trim();
  const baseName = rawName || fallback;
  if (!isYatap3DownboundException(station)) {
    return baseName;
  }
  if (/\(\s*미정차\s*\)/.test(baseName)) {
    return baseName.replace(/\s*\(\s*미정차\s*\)/g, ' (미정차)').trim();
  }
  if (/\[\s*미정차\s*\]/.test(baseName)) {
    return baseName.replace(/\s*\[\s*미정차\s*\]/g, ' (미정차)').trim();
  }
  if (/미정차/.test(baseName)) {
    return baseName.replace(/\s*미정차/g, ' (미정차)').trim();
  }
  return `${baseName} (미정차)`;
}

function normalizeDirectionCandidate(value, appendSuffix = false) {
  const raw = appendSuffix ? sanitizeNextStationName(value) : sanitizeDirectionText(value);
  if (!raw) return '';
  const cleaned = raw.replace(/\s*방면\s*$/, '').trim();
  if (!cleaned) return '';
  if (appendSuffix) return `${cleaned} 방면`;
  return /방면$/.test(raw) ? raw : cleaned;
}

export function getStationDirection(station) {
  const nextDir = normalizeDirectionCandidate(station?.nextStationName, true);
  if (nextDir) return nextDir;
  const labelDir = normalizeDirectionCandidate(station?.directionLabel, false);
  if (labelDir) return labelDir;
  return normalizeDirectionCandidate(station?.directionText, false);
}

export function getStationDisplayLabel(station) {
  return getDisplayStationName(station);
}

export function extractPlateLast4(vehicleNo) {
  const text = String(vehicleNo ?? '').trim();
  if (!text) return '----';
  const match = text.match(/(\d{4})\D*$/);
  if (match) return match[1];
  return text.slice(-4);
}

export function formatSpeedLabel(speedKmh) {
  if (typeof speedKmh !== 'number' || !Number.isFinite(speedKmh) || speedKmh <= 0) {
    return null;
  }
  const rounded = Math.round(speedKmh);
  return rounded > 0 ? `${rounded}km/h` : null;
}

export function getCrowdingMeta(crowding) {
  const key = String(crowding || 'UNKNOWN').toUpperCase();
  return CROWDING_META[key] || CROWDING_META.UNKNOWN;
}

export function getRouteTypeMeta(routeOrBus) {
  const key = String(routeOrBus?.routeType || 'REGULAR').toUpperCase();
  return ROUTE_TYPE_META[key] || ROUTE_TYPE_META.REGULAR;
}

export function getDataStatusMeta(dataStatus) {
  const key = String(dataStatus || 'LOADING').toUpperCase();
  return DATA_STATUS_META[key] || DATA_STATUS_META.LOADING;
}

export function formatUpdatedTime(updatedAt) {
  if (!updatedAt) return null;
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function checkWebGLSupport() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { supported: false, reason: '브라우저 환경이 아닙니다.' };
  }
  try {
    const canvas = document.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function') {
      return { supported: false, reason: 'HTML5 Canvas를 지원하지 않는 환경입니다.' };
    }
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl', { failIfMajorPerformanceCaveat: false });

    if (!gl) {
      return {
        supported: false,
        reason: '이 환경에서 WebGL 그래픽 컨텍스트를 초기화할 수 없습니다.',
      };
    }

    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // 프로브 컨텍스트 해제 실패는 무시
    }
    return { supported: true, reason: null };
  } catch (err) {
    return {
      supported: false,
      reason: err?.message || 'WebGL 지원 여부 확인 중 오류가 발생했습니다.',
    };
  }
}


export function getBusKeys(buses) {
  const bases = buses.map(getBusKey), counts = new Map();
  bases.forEach(key => counts.set(key, (counts.get(key) || 0) + 1));
  const used = new Set(bases.filter(key => counts.get(key) === 1));
  return bases.map((key, index) => {
    if (counts.get(key) === 1) return key;
    let unique = `${key}::${index}`;
    while (used.has(unique)) unique += ':';
    used.add(unique);
    return unique;
  });
}

/** coord is the true location; dx/dy offset the badge in screen pixels. */
export function computeDeclutteredBusLayout(buses, options = {}) {
  if (!Array.isArray(buses) || !buses.length) return [];
  const zoom = Number.isFinite(options.zoom) ? options.zoom : 14.4;
  const separation = Number.isFinite(options.minSeparationPx) && options.minSeparationPx > 0 ? options.minSeparationPx : 54;
  const keys = getBusKeys(buses), items = [];
  buses.forEach((bus, index) => {
    const coord = getBusLngLat(bus);
    if (!coord) return;
    let point;
    try { point = options.project?.(coord); } catch { /* fallback below */ }
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
      const world = 512 * 2 ** zoom;
      const sin = Math.sin(Math.max(-85.051129, Math.min(85.051129, coord[1])) * Math.PI / 180);
      point = { x: (coord[0] + 180) / 360 * world, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world };
    }
    let size;
    try { size = options.getSize?.(bus); } catch { /* use estimate */ }
    const labelWidth = (label) => [...String(label)].reduce(
      (n, char) => n + (char.charCodeAt(0) > 255 ? 12 : 8), 0
    );
    const widestLabel = Math.max(labelWidth(bus.routeName ?? ''), labelWidth(extractPlateLast4(bus.vehicleNo)));
    const estimate = 58 + widestLabel
      + (bus.isLowFloor === true ? 28 : 0) + (bus.isLastBus === true ? 28 : 0)
      + (bus.position?.bearing != null && Number.isFinite(Number(bus.position.bearing)) ? 16 : 0);
    const width = Math.max(separation, Number.isFinite(size?.width) && size.width > 0 ? size.width : estimate);
    const height = Math.max(separation, Number.isFinite(size?.height) && size.height > 0 ? size.height : 54);
    items.push({ key: keys[index], bus, coord, x: point.x, y: point.y, width, height });
  });
  items.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const cell = 64, grid = new Map(), gap = 6;
  // Candidates rejected for an identical origin and size remain occupied as
  // the layout grows, so later vehicles can resume at the last searched ring.
  const searchedRings = new Map();
  const cellsFor = rect => {
    const cells = [];
    for (let x = Math.floor(rect.left / cell); x <= Math.floor(rect.right / cell); x++)
      for (let y = Math.floor(rect.top / cell); y <= Math.floor(rect.bottom / cell); y++) cells.push(`${x},${y}`);
    return cells;
  };
  const makeRect = (item, dx, dy) => ({
    left: item.x + dx - item.width / 2 - gap / 2, right: item.x + dx + item.width / 2 + gap / 2,
    top: item.y + dy - item.height / 2 - gap / 2, bottom: item.y + dy + item.height / 2 + gap / 2,
  });
  const fits = rect => {
    const seen = new Set();
    for (const key of cellsFor(rect)) for (const other of grid.get(key) || []) {
      if (seen.has(other)) continue;
      seen.add(other);
      if (rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top) return false;
    }
    return true;
  };
  return items.map(item => {
    let dx = 0, dy = 0, rect = makeRect(item, 0, 0);
    if (!fits(rect)) {
      let found = false;
      const searchKey = `${item.x},${item.y},${item.width},${item.height}`;
      for (let ring = searchedRings.get(searchKey) || 1; !found; ring++) {
        for (let y = -ring; y <= ring && !found; y++) for (let x = -ring; x <= ring; x++) {
          if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
          const candidate = makeRect(item, x * 36, y * 36);
          if (fits(candidate)) {
            dx = x * 36; dy = y * 36; rect = candidate; found = true;
            searchedRings.set(searchKey, ring);
            break;
          }
        }
      }
    }
    for (const key of cellsFor(rect)) {
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(rect);
    }
    return { key: item.key, bus: item.bus, coord: item.coord, dx, dy,
      isOffset: dx !== 0 || dy !== 0, clusterSize: 1, clusterIndex: 0 };
  });
}

// Project one snapshot for both the HTML badge and its dashed LineString.
// A failed projection must never leave a displaced badge behind.
export function busMarkerGeometry({ key, coord, dx, dy }, map) {
  const centered = { realCoord: coord, displayCoord: coord, dx: 0, dy: 0, connector: null };
  if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return centered;
  try {
    const origin = map.project(coord);
    const end = map.unproject([origin.x + dx, origin.y + dy]);
    const displayCoord = [end.lng, end.lat];
    if (!isValidLngLat(...displayCoord) || (end.lng === coord[0] && end.lat === coord[1])) return centered;
    const projected = map.project(displayCoord);
    if (!(Math.hypot(projected.x - origin.x - dx, projected.y - origin.y - dy) < 0.5)) return centered;
    return {
      realCoord: coord, displayCoord, dx, dy,
      connector: {
        type: 'Feature', id: key, properties: { busKey: key },
        geometry: { type: 'LineString', coordinates: [coord, displayCoord] },
      },
    };
  } catch { return centered; }
}
