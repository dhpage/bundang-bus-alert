import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  AlertTriangle,
  Bus,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import {
  BUNDANG_CENTER,
  BUNDANG_ZOOM,
  CROWDING_META,
  INCIDENT_SEVERITY_META,
  MAP_STYLES,
  MINIMAL_FALLBACK_STYLE,
  SIGNAL_PHASE_META,
  checkWebGLSupport,
  extractPlateLast4,
  extractRouteCoordinates,
  formatUpdatedTime,
  getBusLngLat,
  getCrowdingMeta,
  getDataStatusMeta,
  getRouteTypeMeta,
  getStationLngLat,
} from './mapStyles.js';

const ROUTE_SOURCE_ID = 'bundang-route-source';
const ROUTE_CASING_LAYER_ID = 'bundang-route-casing';
const ROUTE_LINE_LAYER_ID = 'bundang-route-line';
const STYLE_LOAD_TIMEOUT_MS = 12000;

let workerConfigured = false;
function ensureMapLibreWorkerUrl() {
  if (workerConfigured || typeof window === 'undefined') return;
  if (typeof maplibregl.setWorkerUrl === 'function' && typeof maplibreWorkerUrl === 'string' && maplibreWorkerUrl) {
    maplibregl.setWorkerUrl(maplibreWorkerUrl);
    workerConfigured = true;
  }
}

function isIgnorableMapError(evt) {
  const err = evt?.error;
  const name = String(err?.name || '');
  const message = String(err?.message || '');
  return name === 'AbortError' || /\babort(ed)?\b/i.test(message);
}

function isStyleJsonFatalError(evt, activeStyleUrl) {
  if (!evt || evt.sourceId || evt.tile) return false;
  const err = evt.error;
  const message = String(err?.message || '');
  const errUrl = String(err?.url || '');
  const status = Number(err?.status);

  // 워커, 스프라이트, 폰트 글리프 등 부가 리소스 오류는 메인 스타일 실패로 간주하지 않음
  if (/worker/i.test(message) || /sprite|\/fonts\/|\.pbf\b/i.test(errUrl || message)) {
    return false;
  }

  if (activeStyleUrl && (errUrl === activeStyleUrl || message.includes(activeStyleUrl))) {
    return true;
  }

  if (Number.isFinite(status) && (status === 0 || status >= 400)) {
    return true;
  }

  return /failed to fetch|networkerror|load failed|unexpected token|json|validation|invalid style/i.test(
    message
  );
}

function getStationId(station) {
  if (station?.stationId != null && station.stationId !== '') {
    return String(station.stationId);
  }
  return null;
}

function getStationMarkerKey(station, index) {
  const idPart = getStationId(station) ?? 'unknown';
  const seqPart =
    station?.stationSeq != null && station.stationSeq !== ''
      ? String(station.stationSeq)
      : String(index);
  return `${idPart}-${seqPart}`;
}

function getBusKey(bus, index) {
  if (bus?.busId) return String(bus.busId);
  if (bus?.vehicleNo) return String(bus.vehicleNo);
  return `bus-${index}`;
}

function createBusSvgElement() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.3');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flexShrink = '0';

  const body = document.createElementNS(ns, 'rect');
  body.setAttribute('x', '4');
  body.setAttribute('y', '3');
  body.setAttribute('width', '16');
  body.setAttribute('height', '15');
  body.setAttribute('rx', '3');
  svg.appendChild(body);

  const divider = document.createElementNS(ns, 'path');
  divider.setAttribute('d', 'M4 11h16');
  svg.appendChild(divider);

  const legL = document.createElementNS(ns, 'path');
  legL.setAttribute('d', 'M7 18v2');
  svg.appendChild(legL);

  const legR = document.createElementNS(ns, 'path');
  legR.setAttribute('d', 'M17 18v2');
  svg.appendChild(legR);

  return svg;
}

function createBearingArrowElement(bearing) {
  const ns = 'http://www.w3.org/2000/svg';
  const wrap = document.createElement('span');
  wrap.style.display = 'inline-flex';
  wrap.style.alignItems = 'center';
  wrap.style.justifyContent = 'center';
  wrap.style.width = '14px';
  wrap.style.height = '14px';
  wrap.style.borderRadius = '9999px';
  wrap.style.backgroundColor = 'rgba(15, 23, 42, 0.22)';
  wrap.style.flexShrink = '0';

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.transform = `rotate(${Math.round(bearing)}deg)`;

  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', '8,2 13,13 8,10.5 3,13');
  poly.setAttribute('fill', 'currentColor');
  svg.appendChild(poly);
  wrap.appendChild(svg);

  return wrap;
}

function createEmptyGeoJson() {
  return {
    type: 'FeatureCollection',
    features: [],
  };
}

function createRouteGeoJson(coords) {
  if (!Array.isArray(coords) || coords.length < 2) {
    return createEmptyGeoJson();
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
      },
    ],
  };
}

/**
 * 분당 버스 알리미 MapLibre GL JS 지도 컴포넌트
 *
 * @param {object} props
 */
export function BundangMap({
  route = null,
  stations = [],
  polyline = [],
  buses = [],
  selectedStationId = null,
  onSelectStation,
  signals = [],
  incidents = [],
  dataStatus = 'LOADING',
  className = '',
}) {
  const safeStations = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const safePolyline = useMemo(() => (Array.isArray(polyline) ? polyline : []), [polyline]);
  const safeBuses = useMemo(() => (Array.isArray(buses) ? buses : []), [buses]);
  const safeSignals = useMemo(() => (Array.isArray(signals) ? signals : []), [signals]);
  const safeIncidents = useMemo(() => (Array.isArray(incidents) ? incidents : []), [incidents]);

  const routeCoords = useMemo(
    () => extractRouteCoordinates(safePolyline, safeStations),
    [safePolyline, safeStations]
  );

  const routeTypeMeta = useMemo(() => getRouteTypeMeta(route), [route]);
  const statusMeta = useMemo(() => getDataStatusMeta(dataStatus), [dataStatus]);

  const validBusCount = useMemo(
    () => safeBuses.filter((bus) => getBusLngLat(bus) !== null).length,
    [safeBuses]
  );

  const [activeStyleId, setActiveStyleId] = useState(MAP_STYLES[0].id);
  const [usingMinimalFallback, setUsingMinimalFallback] = useState(false);
  const [styleNotice, setStyleNotice] = useState(null);
  const [mapInitError, setMapInitError] = useState(null);
  const [selectedBusKey, setSelectedBusKey] = useState(null);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const [retryCount, setRetryCount] = useState(0);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const isStyleReadyRef = useRef(false);
  const activeStyleIdRef = useRef(MAP_STYLES[0].id);
  const usingMinimalFallbackRef = useRef(false);
  const failedStylesRef = useRef(new Set());
  const styleErrorCountRef = useRef(0);
  const styleWatchdogRef = useRef(null);

  const stationMarkersRef = useRef(new Map());
  const busMarkersRef = useRef(new Map());
  const signalMarkersRef = useRef([]);
  const incidentMarkersRef = useRef([]);

  const onSelectStationRef = useRef(onSelectStation);
  onSelectStationRef.current = onSelectStation;

  const selectedStationIdRef = useRef(selectedStationId);
  selectedStationIdRef.current = selectedStationId;

  const routeCoordsRef = useRef(routeCoords);
  routeCoordsRef.current = routeCoords;

  const routeColorRef = useRef(routeTypeMeta.colorHex);
  routeColorRef.current = routeTypeMeta.colorHex;

  const lastFittedRouteKeyRef = useRef('');
  const prevPannedStationRef = useRef(selectedStationId);

  const selectedBus = useMemo(() => {
    if (!selectedBusKey) return null;
    for (let i = 0; i < safeBuses.length; i += 1) {
      if (getBusKey(safeBuses[i], i) === selectedBusKey) {
        return safeBuses[i];
      }
    }
    return null;
  }, [safeBuses, selectedBusKey]);

  // 노선이 바뀌면 기존 선택 버스 상세 오버레이는 초기화
  useEffect(() => {
    setSelectedBusKey(null);
  }, [route?.routeId]);

  const clearStyleWatchdog = useCallback(() => {
    if (styleWatchdogRef.current) {
      clearTimeout(styleWatchdogRef.current);
      styleWatchdogRef.current = null;
    }
  }, []);

  const syncRouteLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map || !isStyleReadyRef.current) return;

    try {
      const styleSpec = map.getStyle();
      if (!styleSpec) return;

      const geoJson = createRouteGeoJson(routeCoordsRef.current);
      const mainColor = routeColorRef.current || '#059669';
      const currentStyle = MAP_STYLES.find((s) => s.id === activeStyleIdRef.current);
      const casingColor =
        !usingMinimalFallbackRef.current && currentStyle?.isLightMinimal ? '#334155' : '#ffffff';
      const casingOpacity =
        !usingMinimalFallbackRef.current && currentStyle?.isLightMinimal ? 0.45 : 0.94;

      const existingSource = map.getSource(ROUTE_SOURCE_ID);
      if (existingSource && typeof existingSource.setData === 'function') {
        existingSource.setData(geoJson);
        if (map.getLayer(ROUTE_CASING_LAYER_ID)) {
          map.setPaintProperty(ROUTE_CASING_LAYER_ID, 'line-color', casingColor);
          map.setPaintProperty(ROUTE_CASING_LAYER_ID, 'line-opacity', casingOpacity);
        }
        if (map.getLayer(ROUTE_LINE_LAYER_ID)) {
          map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-color', mainColor);
        }
        return;
      }

      map.addSource(ROUTE_SOURCE_ID, {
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
          id: ROUTE_CASING_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': casingColor,
            'line-opacity': casingOpacity,
            'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 13, 8.5, 16, 11],
          },
        },
        beforeId
      );

      map.addLayer(
        {
          id: ROUTE_LINE_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': mainColor,
            'line-opacity': 0.96,
            'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.2, 13, 4.8, 16, 6.8],
          },
        },
        beforeId
      );
    } catch {
      // 스타일 전환 과도기에는 다음 style.load에서 다시 동기화됨
    }
  }, []);

  const fitToCoordinates = useCallback((coords) => {
    const map = mapRef.current;
    if (!map || !Array.isArray(coords) || coords.length === 0) return false;

    try {
      if (coords.length === 1) {
        map.easeTo({
          center: coords[0],
          zoom: 14.2,
          duration: 600,
        });
        return true;
      }

      const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
      for (let i = 1; i < coords.length; i += 1) {
        bounds.extend(coords[i]);
      }

      const rect = mapContainerRef.current?.getBoundingClientRect();
      const width = rect?.width || 400;
      const height = rect?.height || 400;
      const padX = Math.min(48, Math.max(16, Math.floor(width * 0.12)));
      const padTop = Math.min(68, Math.max(20, Math.floor(height * 0.16)));
      const padBottom = Math.min(72, Math.max(20, Math.floor(height * 0.18)));

      map.fitBounds(bounds, {
        padding: { top: padTop, bottom: padBottom, left: padX, right: padX },
        maxZoom: 14.8,
        duration: 650,
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleFitRoute = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routeCoordsRef.current.length > 0) {
      fitToCoordinates(routeCoordsRef.current);
      return;
    }

    try {
      map.easeTo({
        center: BUNDANG_CENTER,
        zoom: BUNDANG_ZOOM,
        bearing: 0,
        pitch: 0,
        duration: 650,
      });
    } catch {
      // 지도 이동 실패 무시
    }
  }, [fitToCoordinates]);

  const handleResetBundangCenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      map.easeTo({
        center: BUNDANG_CENTER,
        zoom: BUNDANG_ZOOM,
        bearing: 0,
        pitch: 0,
        duration: 650,
      });
    } catch {
      // 지도 이동 실패 무시
    }
  }, []);

  const applyRemoteStyle = useCallback(
    (styleObj, triggerFallbackFn) => {
      const map = mapRef.current;
      if (!map || !styleObj) return;

      clearStyleWatchdog();
      isStyleReadyRef.current = false;
      styleErrorCountRef.current = 0;
      activeStyleIdRef.current = styleObj.id;
      usingMinimalFallbackRef.current = false;
      setActiveStyleId(styleObj.id);
      setUsingMinimalFallback(false);

      styleWatchdogRef.current = setTimeout(() => {
        if (!isStyleReadyRef.current && mapRef.current === map) {
          triggerFallbackFn?.(styleObj.id, '응답 시간 초과');
        }
      }, STYLE_LOAD_TIMEOUT_MS);

      try {
        map.setStyle(styleObj.url, { diff: false });
      } catch {
        clearStyleWatchdog();
        triggerFallbackFn?.(styleObj.id, '스타일 적용 오류');
      }
    },
    [clearStyleWatchdog]
  );

  const fallbackToNextStyle = useCallback(
    (failedId, reasonText) => {
      const map = mapRef.current;
      if (!map || usingMinimalFallbackRef.current) return;

      clearStyleWatchdog();
      if (failedId) {
        failedStylesRef.current.add(failedId);
      }

      const failedStyle = MAP_STYLES.find((s) => s.id === failedId);
      const nextStyle = MAP_STYLES.find((s) => !failedStylesRef.current.has(s.id));

      if (nextStyle) {
        setStyleNotice(
          `${failedStyle?.label || '기본'} 타일 로드 실패(${reasonText || '네트워크 오류'})로 ${
            nextStyle.label
          } 스타일로 자동 전환했습니다.`
        );
        applyRemoteStyle(nextStyle, fallbackToNextStyle);
        return;
      }

      usingMinimalFallbackRef.current = true;
      setUsingMinimalFallback(true);
      isStyleReadyRef.current = false;
      setStyleNotice(
        '오픈 벡터 타일 서버에 연결할 수 없어 기본 배경 지도로 전환했습니다. 노선·정류소·버스 위치는 계속 표시됩니다.'
      );
      try {
        map.setStyle(MINIMAL_FALLBACK_STYLE, { diff: false });
      } catch {
        // 최소 폴백 적용 예외 방지
      }
    },
    [applyRemoteStyle, clearStyleWatchdog]
  );

  const handleSelectStyle = useCallback(
    (styleId) => {
      const targetStyle = MAP_STYLES.find((style) => style.id === styleId);
      if (!targetStyle || !mapRef.current) return;
      if (
        styleId === activeStyleIdRef.current &&
        !usingMinimalFallbackRef.current &&
        isStyleReadyRef.current
      ) {
        return;
      }

      failedStylesRef.current.delete(styleId);
      setStyleNotice(null);
      applyRemoteStyle(targetStyle, fallbackToNextStyle);
    },
    [applyRemoteStyle, fallbackToNextStyle]
  );

  const handleRetryTiles = useCallback(() => {
    failedStylesRef.current.clear();
    setStyleNotice(null);
    applyRemoteStyle(MAP_STYLES[0], fallbackToNextStyle);
  }, [applyRemoteStyle, fallbackToNextStyle]);

  // 1. MapLibre GL 인스턴스 초기화 + ResizeObserver + 에러 폴백
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return undefined;

    const webgl = checkWebGLSupport();
    if (!webgl.supported) {
      setMapInitError(webgl.reason || 'WebGL을 사용할 수 없습니다.');
      return undefined;
    }

    let isDisposed = false;
    let map = null;
    let resizeObserver = null;
    const initialStyle = MAP_STYLES[0];

    failedStylesRef.current.clear();
    activeStyleIdRef.current = initialStyle.id;
    usingMinimalFallbackRef.current = false;
    isStyleReadyRef.current = false;
    styleErrorCountRef.current = 0;
    lastFittedRouteKeyRef.current = '';
    setMapInitError(null);

    try {
      ensureMapLibreWorkerUrl();
      map = new maplibregl.Map({
        container,
        style: initialStyle.url,
        center: BUNDANG_CENTER,
        zoom: BUNDANG_ZOOM,
        minZoom: 9.5,
        maxZoom: 18.5,
        attributionControl: false,
      });

      mapRef.current = map;

      map.addControl(
        new maplibregl.AttributionControl({ compact: true }),
        'bottom-right'
      );
      map.addControl(
        new maplibregl.NavigationControl({
          showCompass: true,
          showZoom: true,
          visualizePitch: false,
        }),
        'bottom-right'
      );

      styleWatchdogRef.current = setTimeout(() => {
        if (!isDisposed && !isStyleReadyRef.current) {
          fallbackToNextStyle(activeStyleIdRef.current, '응답 시간 초과');
        }
      }, STYLE_LOAD_TIMEOUT_MS);

      map.on('style.load', () => {
        if (isDisposed) return;
        clearStyleWatchdog();
        isStyleReadyRef.current = true;
        styleErrorCountRef.current = 0;
        syncRouteLayers();
      });

      map.on('sourcedata', (evt) => {
        if (isDisposed) return;
        if (evt?.isSourceLoaded && evt?.sourceId && evt.sourceId !== ROUTE_SOURCE_ID) {
          styleErrorCountRef.current = 0;
        }
      });

      map.on('click', () => {
        if (isDisposed) return;
        setSelectedBusKey(null);
      });

      map.on('error', (evt) => {
        if (isDisposed) return;
        const message = String(evt?.error?.message || '');

        if (/webgl/i.test(message) && /context|initialize|create/i.test(message)) {
          setMapInitError('WebGL 지도 렌더링 컨텍스트를 생성하지 못했습니다.');
          return;
        }

        if (usingMinimalFallbackRef.current) return;
        if (evt?.style && map.style && evt.style !== map.style) return;
        if (isIgnorableMapError(evt)) return;

        const currentStyleObj = MAP_STYLES.find((s) => s.id === activeStyleIdRef.current);

        // 스타일 JSON 자체의 치명적 네트워크/HTTP/파싱 실패일 때만 즉시 폴백
        if (!isStyleReadyRef.current && isStyleJsonFatalError(evt, currentStyleObj?.url)) {
          fallbackToNextStyle(activeStyleIdRef.current, '스타일 로드 실패');
          return;
        }

        // 외부 벡터/래스터 타일 소스 자체의 지속적 실패 감지 (개별 글리프·스프라이트·일시 취소 제외)
        if (evt?.sourceId && evt.sourceId !== ROUTE_SOURCE_ID) {
          const status = Number(evt?.error?.status);
          if (status === 404 && evt.tile) return;

          styleErrorCountRef.current += !evt.tile ? 3 : 1;
          if (styleErrorCountRef.current >= 6) {
            fallbackToNextStyle(activeStyleIdRef.current, '타일 응답 오류');
          }
        }
      });

      const canvasEl = typeof map.getCanvas === 'function' ? map.getCanvas() : null;
      const handleContextLost = (event) => {
        if (event && typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        isStyleReadyRef.current = false;
      };
      if (canvasEl) {
        canvasEl.addEventListener('webglcontextlost', handleContextLost);
      }

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (isDisposed || !mapRef.current) return;
          try {
            mapRef.current.resize();
          } catch {
            // 리사이즈 예외 무시
          }
        });
        resizeObserver.observe(container);
      }

      return () => {
        isDisposed = true;
        clearStyleWatchdog();
        lastFittedRouteKeyRef.current = '';

        if (resizeObserver) {
          try {
            resizeObserver.disconnect();
          } catch {
            // 무시
          }
        }

        if (canvasEl) {
          try {
            canvasEl.removeEventListener('webglcontextlost', handleContextLost);
          } catch {
            // 무시
          }
        }

        stationMarkersRef.current.forEach(({ marker }) => {
          try {
            marker.remove();
          } catch {
            // 무시
          }
        });
        stationMarkersRef.current.clear();

        busMarkersRef.current.forEach(({ marker }) => {
          try {
            marker.remove();
          } catch {
            // 무시
          }
        });
        busMarkersRef.current.clear();

        signalMarkersRef.current.forEach((marker) => {
          try {
            marker.remove();
          } catch {
            // 무시
          }
        });
        signalMarkersRef.current = [];

        incidentMarkersRef.current.forEach((marker) => {
          try {
            marker.remove();
          } catch {
            // 무시
          }
        });
        incidentMarkersRef.current = [];

        isStyleReadyRef.current = false;
        mapRef.current = null;
        if (map) {
          try {
            map.remove();
          } catch {
            // StrictMode 즉시 언마운트 시 정리 예외 방어
          }
        }
      };
    } catch (err) {
      clearStyleWatchdog();
      setMapInitError(err?.message || 'MapLibre 지도 초기화에 실패했습니다.');
      return undefined;
    }
  }, [clearStyleWatchdog, fallbackToNextStyle, retryCount, syncRouteLayers]);

  // 2. 노선 폴리라인 소스·레이어 동기화
  useEffect(() => {
    syncRouteLayers();
  }, [routeCoords, routeTypeMeta.colorHex, activeStyleId, usingMinimalFallback, syncRouteLayers]);

  // 3. 노선 변경 시 경계(LngLatBounds) fitBounds (주기적 버스 폴링에는 실행하지 않음)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const targetKey = route?.routeId
      ? String(route.routeId)
      : routeCoords.length > 0
        ? '__custom_route__'
        : '';

    if (!targetKey) {
      lastFittedRouteKeyRef.current = '';
      return;
    }

    if (routeCoords.length === 0) return;

    if (lastFittedRouteKeyRef.current !== targetKey) {
      const fitted = fitToCoordinates(routeCoords);
      if (fitted) {
        lastFittedRouteKeyRef.current = targetKey;
        prevPannedStationRef.current = selectedStationIdRef.current;
      }
    }
  }, [route?.routeId, routeCoords, fitToCoordinates]);

  // 4. 경유 정류소 마커 생성·갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    stationMarkersRef.current.forEach(({ marker }) => {
      try {
        marker.remove();
      } catch {
        // 무시
      }
    });
    stationMarkersRef.current.clear();

    const routeColor = routeTypeMeta.colorHex || '#059669';
    const currentSelectedId =
      selectedStationIdRef.current != null ? String(selectedStationIdRef.current) : null;

    safeStations.forEach((station, index) => {
      const coord = getStationLngLat(station);
      if (!coord) return;

      const stationIdStr = getStationId(station);
      let markerKey = getStationMarkerKey(station, index);
      if (stationMarkersRef.current.has(markerKey)) {
        markerKey = `${markerKey}-${index}`;
      }
      const isTurn = station?.turnYn === 'Y';
      const isSelected =
        currentSelectedId !== null &&
        stationIdStr !== null &&
        stationIdStr === currentSelectedId;

      const rootEl = document.createElement('button');
      rootEl.type = 'button';
      rootEl.style.minWidth = '0';
      rootEl.style.minHeight = '0';
      rootEl.style.width = isTurn ? '24px' : '20px';
      rootEl.style.height = isTurn ? '24px' : '20px';
      rootEl.style.padding = '0';
      rootEl.style.border = 'none';
      rootEl.style.background = 'transparent';
      rootEl.style.display = 'flex';
      rootEl.style.alignItems = 'center';
      rootEl.style.justifyContent = 'center';
      rootEl.style.position = 'relative';
      rootEl.style.cursor = 'pointer';
      rootEl.style.outline = 'none';
      rootEl.style.zIndex = isSelected ? '30' : isTurn ? '15' : '10';

      const stationTitle = [
        station.stationName || '정류소',
        station.mobileNo ? `(${station.mobileNo})` : '',
        isTurn ? '[회차]' : '',
        station.directionText ? `- ${station.directionText}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      rootEl.title = stationTitle;
      rootEl.setAttribute('aria-label', `${stationTitle} 선택`);
      rootEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const haloEl = document.createElement('span');
      haloEl.className = 'animate-ping';
      haloEl.style.position = 'absolute';
      haloEl.style.width = '24px';
      haloEl.style.height = '24px';
      haloEl.style.borderRadius = '9999px';
      haloEl.style.backgroundColor = routeColor;
      haloEl.style.opacity = '0.45';
      haloEl.style.pointerEvents = 'none';
      haloEl.style.display = isSelected ? 'block' : 'none';
      rootEl.appendChild(haloEl);

      const dotEl = document.createElement('span');
      dotEl.style.display = 'flex';
      dotEl.style.alignItems = 'center';
      dotEl.style.justifyContent = 'center';
      dotEl.style.borderRadius = '9999px';
      dotEl.style.transition = 'all 140ms ease';
      dotEl.style.pointerEvents = 'none';

      const innerCenterEl = document.createElement('span');
      innerCenterEl.style.borderRadius = '9999px';
      innerCenterEl.style.pointerEvents = 'none';
      dotEl.appendChild(innerCenterEl);
      rootEl.appendChild(dotEl);

      const labelEl = document.createElement('span');
      labelEl.style.position = 'absolute';
      labelEl.style.bottom = '24px';
      labelEl.style.left = '50%';
      labelEl.style.transform = 'translateX(-50%)';
      labelEl.style.whiteSpace = 'nowrap';
      labelEl.style.pointerEvents = 'none';
      labelEl.style.borderRadius = '9999px';
      labelEl.style.padding = '3px 8px';
      labelEl.style.fontSize = '11px';
      labelEl.style.fontWeight = '700';
      labelEl.style.lineHeight = '1.2';
      labelEl.style.boxShadow = '0 4px 10px rgba(15, 23, 42, 0.25)';
      labelEl.textContent = station.stationName || '정류소';
      rootEl.appendChild(labelEl);

      const applyVisualState = (selected, hovered) => {
        rootEl.style.zIndex = selected ? '30' : hovered ? '25' : isTurn ? '15' : '10';
        rootEl.setAttribute('aria-pressed', selected ? 'true' : 'false');
        haloEl.style.display = selected ? 'block' : 'none';

        if (selected) {
          dotEl.style.width = '18px';
          dotEl.style.height = '18px';
          dotEl.style.backgroundColor = '#0f172a';
          dotEl.style.border = '3px solid #ffffff';
          dotEl.style.boxShadow = `0 0 0 3px ${routeColor}, 0 4px 10px rgba(15, 23, 42, 0.35)`;
          dotEl.style.transform = 'scale(1.05)';
          innerCenterEl.textContent = isTurn ? '회' : '';
          innerCenterEl.style.width = isTurn ? 'auto' : '5px';
          innerCenterEl.style.height = isTurn ? 'auto' : '5px';
          innerCenterEl.style.backgroundColor = isTurn ? 'transparent' : '#ffffff';
          innerCenterEl.style.color = '#ffffff';
          innerCenterEl.style.fontSize = '9px';
          innerCenterEl.style.fontWeight = '800';

          labelEl.style.display = 'inline-block';
          labelEl.style.backgroundColor = '#0f172a';
          labelEl.style.color = '#ffffff';
          labelEl.style.border = `1px solid ${routeColor}`;
        } else if (isTurn) {
          dotEl.style.width = '16px';
          dotEl.style.height = '16px';
          dotEl.style.backgroundColor = '#eef2ff';
          dotEl.style.border = '2.5px solid #4f46e5';
          dotEl.style.boxShadow = '0 2px 6px rgba(79, 70, 229, 0.32)';
          dotEl.style.transform = hovered ? 'scale(1.18)' : 'scale(1)';
          innerCenterEl.textContent = '회';
          innerCenterEl.style.width = 'auto';
          innerCenterEl.style.height = 'auto';
          innerCenterEl.style.backgroundColor = 'transparent';
          innerCenterEl.style.color = '#4338ca';
          innerCenterEl.style.fontSize = '9px';
          innerCenterEl.style.fontWeight = '800';

          labelEl.style.display = hovered ? 'inline-block' : 'none';
          labelEl.style.backgroundColor = '#ffffff';
          labelEl.style.color = '#312e81';
          labelEl.style.border = '1px solid #c7d2fe';
        } else {
          dotEl.style.width = '11px';
          dotEl.style.height = '11px';
          dotEl.style.backgroundColor = '#ffffff';
          dotEl.style.border = `2.5px solid ${routeColor}`;
          dotEl.style.boxShadow = '0 1px 4px rgba(15, 23, 42, 0.28)';
          dotEl.style.transform = hovered ? 'scale(1.3)' : 'scale(1)';
          innerCenterEl.textContent = '';
          innerCenterEl.style.width = '0px';
          innerCenterEl.style.height = '0px';

          labelEl.style.display = hovered ? 'inline-block' : 'none';
          labelEl.style.backgroundColor = '#ffffff';
          labelEl.style.color = '#0f172a';
          labelEl.style.border = '1px solid #cbd5e1';
        }
      };

      applyVisualState(isSelected, false);

      rootEl.addEventListener('mouseenter', () => {
        const nowSelected =
          selectedStationIdRef.current != null &&
          stationIdStr !== null &&
          stationIdStr === String(selectedStationIdRef.current);
        applyVisualState(nowSelected, true);
      });
      rootEl.addEventListener('mouseleave', () => {
        const nowSelected =
          selectedStationIdRef.current != null &&
          stationIdStr !== null &&
          stationIdStr === String(selectedStationIdRef.current);
        applyVisualState(nowSelected, false);
      });
      rootEl.addEventListener('click', (event) => {
        event.stopPropagation();
        setSelectedBusKey(null);
        onSelectStationRef.current?.(station);
      });

      const marker = new maplibregl.Marker({
        element: rootEl,
        anchor: 'center',
      })
        .setLngLat(coord)
        .addTo(map);

      stationMarkersRef.current.set(markerKey, {
        marker,
        station,
        stationId: stationIdStr,
        coord,
        applyVisualState,
      });
    });
  }, [safeStations, routeTypeMeta.colorHex, retryCount]);

  // 5. 선택 정류소 하이라이트 갱신 및 외부 변경 시 부드러운 패닝
  useEffect(() => {
    const selectedKey = selectedStationId != null ? String(selectedStationId) : null;
    let selectedEntry = null;

    stationMarkersRef.current.forEach((entry) => {
      const isMatch =
        selectedKey !== null &&
        entry.stationId !== null &&
        entry.stationId === selectedKey;
      entry.applyVisualState(isMatch, false);
      if (isMatch && !selectedEntry) {
        selectedEntry = entry;
      }
    });

    const prevKey =
      prevPannedStationRef.current != null ? String(prevPannedStationRef.current) : null;
    if (selectedKey !== prevKey) {
      prevPannedStationRef.current = selectedStationId;
      const map = mapRef.current;
      if (map && selectedEntry) {
        try {
          const currentZoom = typeof map.getZoom === 'function' ? map.getZoom() : BUNDANG_ZOOM;
          map.easeTo({
            center: selectedEntry.coord,
            zoom: Math.max(currentZoom, 13.8),
            duration: 500,
          });
        } catch {
          // 패닝 예외 무시
        }
      }
    }
  }, [selectedStationId, safeStations]);

  // 6. 실시간 버스 위치 마커 렌더링 (NormalizedBus[])
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    busMarkersRef.current.forEach(({ marker }) => {
      try {
        marker.remove();
      } catch {
        // 무시
      }
    });
    busMarkersRef.current.clear();

    safeBuses.forEach((bus, index) => {
      const coord = getBusLngLat(bus);
      if (!coord) return;

      const key = getBusKey(bus, index);
      const isSelected = selectedBusKey === key;
      const crowdingMeta = getCrowdingMeta(bus.crowding);
      const plateLast4 = extractPlateLast4(bus.vehicleNo);
      const bearing = Number(bus.position?.bearing);
      const hasBearing = Number.isFinite(bearing);

      const rootEl = document.createElement('button');
      rootEl.type = 'button';
      rootEl.style.minWidth = '0';
      rootEl.style.minHeight = '0';
      rootEl.style.display = 'inline-flex';
      rootEl.style.flexDirection = 'column';
      rootEl.style.alignItems = 'center';
      rootEl.style.padding = '0';
      rootEl.style.border = 'none';
      rootEl.style.background = 'transparent';
      rootEl.style.cursor = 'pointer';
      rootEl.style.outline = 'none';
      rootEl.style.zIndex = isSelected ? '50' : '40';

      const ariaDesc = [
        `${bus.routeName || ''}번 버스`,
        `차량 ${bus.vehicleNo || plateLast4}`,
        `혼잡도 ${crowdingMeta.label}`,
        bus.isLowFloor ? '저상버스' : '',
        bus.isLastBus ? '막차' : '',
        bus.currentStationName ? `현재 ${bus.currentStationName}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      rootEl.title = ariaDesc;
      rootEl.setAttribute('aria-label', ariaDesc);
      rootEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const pillEl = document.createElement('div');
      pillEl.style.display = 'inline-flex';
      pillEl.style.alignItems = 'center';
      pillEl.style.gap = '4px';
      pillEl.style.padding = '3px 7px';
      pillEl.style.borderRadius = '9999px';
      pillEl.style.backgroundColor = crowdingMeta.bgHex;
      pillEl.style.color = crowdingMeta.textHex;
      pillEl.style.border = isSelected ? '2.5px solid #0f172a' : '2px solid #ffffff';
      pillEl.style.boxShadow = isSelected
        ? `0 0 0 4px ${crowdingMeta.ringHex}, 0 8px 18px rgba(15, 23, 42, 0.35)`
        : '0 3px 10px rgba(15, 23, 42, 0.28)';
      pillEl.style.fontSize = '11px';
      pillEl.style.fontWeight = '800';
      pillEl.style.lineHeight = '1.1';
      pillEl.style.whiteSpace = 'nowrap';
      pillEl.style.transition = 'transform 140ms ease, box-shadow 140ms ease';

      pillEl.appendChild(createBusSvgElement());

      const plateSpan = document.createElement('span');
      plateSpan.style.fontVariantNumeric = 'tabular-nums';
      plateSpan.style.letterSpacing = '-0.02em';
      plateSpan.textContent = plateLast4;
      pillEl.appendChild(plateSpan);

      if (bus.isLowFloor === true) {
        const lowFloorBadge = document.createElement('span');
        lowFloorBadge.style.backgroundColor = 'rgba(255, 255, 255, 0.94)';
        lowFloorBadge.style.color = '#0f172a';
        lowFloorBadge.style.borderRadius = '9999px';
        lowFloorBadge.style.padding = '1px 4px';
        lowFloorBadge.style.fontSize = '9px';
        lowFloorBadge.style.fontWeight = '800';
        lowFloorBadge.style.lineHeight = '1.1';
        lowFloorBadge.textContent = '저상';
        pillEl.appendChild(lowFloorBadge);
      }

      if (bus.isLastBus === true) {
        const lastBusBadge = document.createElement('span');
        lastBusBadge.style.backgroundColor = '#0f172a';
        lastBusBadge.style.color = '#fde047';
        lastBusBadge.style.borderRadius = '9999px';
        lastBusBadge.style.padding = '1px 4px';
        lastBusBadge.style.fontSize = '9px';
        lastBusBadge.style.fontWeight = '800';
        lastBusBadge.style.lineHeight = '1.1';
        lastBusBadge.textContent = '막차';
        pillEl.appendChild(lastBusBadge);
      }

      if (hasBearing) {
        pillEl.appendChild(createBearingArrowElement(bearing));
      }

      const pointerTip = document.createElement('span');
      pointerTip.style.width = '7px';
      pointerTip.style.height = '7px';
      pointerTip.style.backgroundColor = crowdingMeta.bgHex;
      pointerTip.style.borderRight = isSelected ? '2px solid #0f172a' : '1.5px solid #ffffff';
      pointerTip.style.borderBottom = isSelected ? '2px solid #0f172a' : '1.5px solid #ffffff';
      pointerTip.style.transform = 'rotate(45deg)';
      pointerTip.style.marginTop = '-4px';
      pointerTip.style.pointerEvents = 'none';

      rootEl.appendChild(pillEl);
      rootEl.appendChild(pointerTip);

      rootEl.addEventListener('mouseenter', () => {
        pillEl.style.transform = 'translateY(-1px) scale(1.06)';
        rootEl.style.zIndex = '55';
      });
      rootEl.addEventListener('mouseleave', () => {
        pillEl.style.transform = 'none';
        rootEl.style.zIndex = isSelected ? '50' : '40';
      });
      rootEl.addEventListener('click', (event) => {
        event.stopPropagation();
        setSelectedBusKey(key);
        try {
          map.easeTo({
            center: coord,
            duration: 400,
          });
        } catch {
          // 무시
        }
      });

      const marker = new maplibregl.Marker({
        element: rootEl,
        anchor: 'bottom',
      })
        .setLngLat(coord)
        .addTo(map);

      busMarkersRef.current.set(key, { marker, bus });
    });
  }, [safeBuses, selectedBusKey, retryCount]);

  // 7. 추후 확장용 신호등(NormalizedSignal[]) 오버레이 마커
  useEffect(() => {
    const map = mapRef.current;
    signalMarkersRef.current.forEach((marker) => {
      try {
        marker.remove();
      } catch {
        // 무시
      }
    });
    signalMarkersRef.current = [];
    if (!map || safeSignals.length === 0) return;

    safeSignals.forEach((signal) => {
      const lng = Number(signal?.position?.lng);
      const lat = Number(signal?.position?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

      const phaseKey = String(signal.phaseState || 'UNKNOWN').toUpperCase();
      const phaseMeta = SIGNAL_PHASE_META[phaseKey] || SIGNAL_PHASE_META.UNKNOWN;

      const el = document.createElement('div');
      el.style.display = 'inline-flex';
      el.style.alignItems = 'center';
      el.style.gap = '3px';
      el.style.padding = '2px 6px';
      el.style.borderRadius = '9999px';
      el.style.backgroundColor = '#0f172a';
      el.style.color = '#ffffff';
      el.style.border = `1.5px solid ${phaseMeta.borderHex}`;
      el.style.fontSize = '10px';
      el.style.fontWeight = '700';
      el.style.boxShadow = '0 2px 6px rgba(15, 23, 42, 0.3)';
      el.style.zIndex = '35';

      const dot = document.createElement('span');
      dot.style.width = '7px';
      dot.style.height = '7px';
      dot.style.borderRadius = '9999px';
      dot.style.backgroundColor = phaseMeta.bgHex;
      el.appendChild(dot);

      const text = document.createElement('span');
      const secText =
        typeof signal.remainSec === 'number' && Number.isFinite(signal.remainSec)
          ? ` ${Math.round(signal.remainSec)}s`
          : '';
      text.textContent = `${phaseMeta.label}${secText}`;
      el.appendChild(text);

      el.title = `${signal.intersectionName || '교차로'} · ${phaseMeta.label}${secText}`;

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([lng, lat])
        .addTo(map);
      signalMarkersRef.current.push(marker);
    });
  }, [safeSignals, retryCount]);

  // 8. 추후 확장용 돌발정보(NormalizedIncident[]) 오버레이 마커
  useEffect(() => {
    const map = mapRef.current;
    incidentMarkersRef.current.forEach((marker) => {
      try {
        marker.remove();
      } catch {
        // 무시
      }
    });
    incidentMarkersRef.current = [];
    if (!map || safeIncidents.length === 0) return;

    safeIncidents.forEach((incident) => {
      const lng = Number(incident?.position?.lng);
      const lat = Number(incident?.position?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

      const sevKey = String(incident.severity || 'MODERATE').toUpperCase();
      const sevMeta = INCIDENT_SEVERITY_META[sevKey] || INCIDENT_SEVERITY_META.MODERATE;

      const el = document.createElement('div');
      el.style.display = 'inline-flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.width = '22px';
      el.style.height = '22px';
      el.style.borderRadius = '9999px';
      el.style.backgroundColor = sevMeta.bgHex;
      el.style.color = sevMeta.textHex;
      el.style.border = '2px solid #ffffff';
      el.style.fontSize = '12px';
      el.style.fontWeight = '900';
      el.style.boxShadow = '0 3px 8px rgba(15, 23, 42, 0.35)';
      el.style.zIndex = '36';
      el.textContent = '!';
      el.title = `${incident.title || '도로 돌발정보'}${
        incident.description ? ` - ${incident.description}` : ''
      }`;

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([lng, lat])
        .addTo(map);
      incidentMarkersRef.current.push(marker);
    });
  }, [safeIncidents, retryCount]);

  const hasExplicitHeight = /\b(?:h-|min-h-|max-h-|aspect-)/.test(className);
  const containerClassName = [
    'relative w-full min-h-[340px] overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-100 select-none',
    hasExplicitHeight ? '' : 'h-[400px] sm:h-[460px]',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  // WebGL 미지원·초기화 실패 시 크래시 없는 대체 UI
  if (mapInitError) {
    return (
      <section
        aria-label="분당 버스 노선 및 위치 대체 지도"
        className={`${containerClassName} flex flex-col justify-between p-4 bg-gradient-to-br from-slate-50 to-slate-100 text-slate-800 overflow-y-auto select-text`}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>WebGL 지도 대체 보기 · {mapInitError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setMapInitError(null);
                setRetryCount((c) => c + 1);
              }}
              className="min-w-0 min-h-0 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>지도 다시 시도</span>
            </button>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${routeTypeMeta.badgeClass}`}>
                  {route?.routeName ? `${route.routeName}번` : '분당 노선'}
                </span>
                <span className="text-xs font-semibold text-slate-700">
                  {route?.startStationName && route?.endStationName
                    ? `${route.startStationName} ↔ ${route.endStationName}`
                    : '정류소 및 실시간 차량 현황'}
                </span>
              </div>
              <span className="text-xs font-semibold text-slate-500">운행 {safeBuses.length}대</span>
            </div>

            {safeBuses.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {safeBuses.map((bus, idx) => {
                  const crowding = getCrowdingMeta(bus.crowding);
                  return (
                    <span
                      key={getBusKey(bus, idx)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${crowding.badgeClass}`}
                    >
                      <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{extractPlateLast4(bus.vehicleNo)}</span>
                      {bus.isLowFloor ? (
                        <span className="px-1 py-0.5 rounded bg-white/80 text-slate-800 text-[10px]">
                          저상
                        </span>
                      ) : null}
                      <span className="font-medium text-[11px]">
                        · {bus.currentStationName || crowding.label}
                      </span>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">현재 표시할 운행 차량이 없습니다.</p>
            )}
          </div>

          {safeStations.length > 0 && (
            <div className="rounded-xl bg-white border border-slate-200 p-3">
              <p className="text-xs font-bold text-slate-600 mb-2">
                경유 정류소 ({safeStations.length}개 · 클릭하여 도착정보 조회)
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto">
                {safeStations.map((station, idx) => {
                  const stationIdStr = getStationId(station);
                  const markerKey = `${getStationMarkerKey(station, idx)}-${idx}`;
                  const isSelected =
                    selectedStationId != null &&
                    stationIdStr !== null &&
                    stationIdStr === String(selectedStationId);
                  return (
                    <button
                      key={markerKey}
                      type="button"
                      onClick={() => onSelectStation?.(station)}
                      className={`min-w-0 min-h-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border transition cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900 font-bold'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{station.stationName}</span>
                      {station.turnYn === 'Y' ? (
                        <span className="text-[10px] font-bold text-indigo-600">회차</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  const selectedBusCrowding = selectedBus ? getCrowdingMeta(selectedBus.crowding) : null;
  const selectedBusRouteMeta = selectedBus ? getRouteTypeMeta(selectedBus) : routeTypeMeta;
  const selectedBusTime = selectedBus ? formatUpdatedTime(selectedBus.updatedAt) : null;

  return (
    <section
      aria-label="분당 실시간 버스 지도"
      className={containerClassName}
    >
      {/* MapLibre GL 캔버스 마운트 영역 */}
      <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />

      {/* 상단 오버레이 컨트롤 바 (좌: 상태/노선, 우: 스타일 전환 & 뷰포트 복귀) */}
      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-10 flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {/* 좌측 상단 상태 배지 */}
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-xl bg-white/92 backdrop-blur-md border border-slate-200/90 px-2.5 py-1.5 shadow-sm max-w-full">
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${statusMeta.pillClass}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} aria-hidden="true" />
              <span>{statusMeta.shortLabel}</span>
            </span>

            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 truncate">
              {route?.routeName ? (
                <>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[11px] font-extrabold leading-none ${routeTypeMeta.badgeClass}`}
                  >
                    {route.routeName}
                  </span>
                  <span className="text-slate-600 font-semibold text-[11px] hidden sm:inline">
                    정류소 {safeStations.length} · 운행 {validBusCount}대
                  </span>
                </>
              ) : (
                <span className="text-slate-700 text-[11px]">분당구 핵심 축</span>
              )}
            </div>
          </div>

          {/* 우측 상단 스타일 전환 토글 + 노선 전체 보기/분당 중심 복귀 */}
          <div className="pointer-events-auto flex flex-col items-end gap-1.5 ml-auto">
            <div
              role="group"
              aria-label="지도 배경 스타일 선택"
              className="inline-flex items-center rounded-xl bg-white/92 backdrop-blur-md border border-slate-200/90 p-0.5 shadow-sm"
            >
              <span className="px-1.5 text-slate-400 hidden sm:inline-flex" aria-hidden="true">
                <Layers className="w-3.5 h-3.5" />
              </span>
              {MAP_STYLES.map((style) => {
                const isActive = !usingMinimalFallback && activeStyleId === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => handleSelectStyle(style.id)}
                    title={style.description}
                    aria-pressed={isActive}
                    className={`min-w-0 min-h-0 px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                    }`}
                  >
                    {style.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleFitRoute}
                title={routeCoords.length > 0 ? '노선 전체 경로로 맞추기' : '분당구 중심으로 복귀'}
                className="min-w-0 min-h-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/92 backdrop-blur-md border border-slate-200/90 text-[11px] font-bold text-slate-700 hover:bg-white hover:text-emerald-700 shadow-sm transition cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>{routeCoords.length > 0 ? '노선 전체 보기' : '분당 중심 복귀'}</span>
              </button>

              {routeCoords.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetBundangCenter}
                  title="분당구 핵심 축(야탑~서현~판교)으로 복귀"
                  aria-label="분당구 중심으로 복귀"
                  className="min-w-0 min-h-0 inline-flex items-center justify-center w-7 h-7 rounded-xl bg-white/92 backdrop-blur-md border border-slate-200/90 text-slate-600 hover:bg-white hover:text-emerald-700 shadow-sm transition cursor-pointer"
                >
                  <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 타일 스타일 폴백 안내 배너 */}
        {styleNotice && (
          <div className="pointer-events-auto self-start sm:max-w-sm flex items-center justify-between gap-2 rounded-xl bg-amber-50/95 backdrop-blur-md border border-amber-200 px-3 py-2 text-[11px] text-amber-900 shadow-sm">
            <span className="leading-snug">{styleNotice}</span>
            <div className="flex items-center gap-1 shrink-0">
              {usingMinimalFallback && (
                <button
                  type="button"
                  onClick={handleRetryTiles}
                  className="min-w-0 min-h-0 px-2 py-0.5 rounded-md bg-amber-200/80 hover:bg-amber-300/80 font-bold text-amber-950 cursor-pointer"
                >
                  재시도
                </button>
              )}
              <button
                type="button"
                onClick={() => setStyleNotice(null)}
                aria-label="안내 닫기"
                className="min-w-0 min-h-0 p-0.5 rounded-md hover:bg-amber-200/60 text-amber-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 선택된 버스 클릭 상세 오버레이 카드 */}
      {selectedBus && selectedBusCrowding && (
        <div
          role="dialog"
          aria-label={`${selectedBus.vehicleNo || '버스'} 실시간 상세 정보`}
          className="pointer-events-auto absolute bottom-3 right-12 left-2.5 sm:left-auto sm:right-12 sm:w-80 z-20 rounded-2xl bg-white/96 backdrop-blur-md border border-slate-200/95 shadow-xl p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`px-2 py-0.5 rounded-lg text-xs font-extrabold shrink-0 ${selectedBusRouteMeta.badgeClass}`}
              >
                {selectedBus.routeName || route?.routeName || '버스'}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900 truncate">
                  {selectedBus.vehicleNo || `차량 ${extractPlateLast4(selectedBus.vehicleNo)}`}
                </p>
                <p className="text-[11px] text-slate-500">
                  {selectedBusRouteMeta.label} · 차량 끝번호 {extractPlateLast4(selectedBus.vehicleNo)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedBusKey(null)}
              aria-label="버스 상세 정보 닫기"
              className="min-w-0 min-h-0 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[11px] text-slate-500">현재 통과·정차 정류소</p>
              <p className="text-xs font-bold text-slate-800 truncate">
                {selectedBus.currentStationName || '위치 정보 수신 중'}
                {selectedBus.currentStationSeq ? ` (${selectedBus.currentStationSeq}번째)` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${selectedBusCrowding.badgeClass}`}
            >
              <Users className="w-3 h-3" aria-hidden="true" />
              <span>혼잡도 · {selectedBusCrowding.label}</span>
            </span>

            {typeof selectedBus.remainSeats === 'number' && selectedBus.remainSeats >= 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200">
                잔여 {selectedBus.remainSeats}석
              </span>
            )}

            {selectedBus.isLowFloor === true && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                저상버스
              </span>
            )}

            {selectedBus.isLastBus === true && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-900 text-amber-300">
                막차
              </span>
            )}
          </div>

          {(selectedBusTime || Number.isFinite(selectedBus.position?.speedKmh)) && (
            <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5 border-t border-slate-100">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>{selectedBusTime ? `${selectedBusTime} 갱신` : '실시간 위치'}</span>
              </span>
              {Number.isFinite(selectedBus.position?.speedKmh) &&
                selectedBus.position.speedKmh > 0 && (
                  <span>속도 약 {Math.round(selectedBus.position.speedKmh)} km/h</span>
                )}
            </div>
          )}
        </div>
      )}

      {/* 좌측 하단 반투명 범례 */}
      {!selectedBus && (
        <aside
          aria-label="지도 혼잡도 및 마커 범례"
          className="pointer-events-auto absolute bottom-2.5 left-2.5 z-10 rounded-2xl bg-white/90 backdrop-blur-md border border-slate-200/90 shadow-md px-2.5 py-2 text-[11px] text-slate-700 max-w-[240px]"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 font-bold text-slate-800">
              <Bus className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>
                {dataStatus === 'NO_BUSES'
                  ? '운행 차량 없음'
                  : `운행 중 ${validBusCount}대`}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setLegendExpanded((prev) => !prev)}
              aria-expanded={legendExpanded}
              aria-label={legendExpanded ? '범례 접기' : '범례 펼치기'}
              className="min-w-0 min-h-0 p-0.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              {legendExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {legendExpanded && (
            <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {['LOW', 'MEDIUM', 'HIGH', 'FULL'].map((levelKey) => {
                  const meta = CROWDING_META[levelKey];
                  return (
                    <span key={levelKey} className="inline-flex items-center gap-1 font-medium">
                      <span
                        className={`w-2.5 h-2.5 rounded-full border border-white shadow-2xs ${meta.dotClass}`}
                        aria-hidden="true"
                      />
                      <span>{meta.label}</span>
                    </span>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="px-1 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800 font-bold">
                    저상
                  </span>
                  <span>저상버스</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3.5 h-3.5 rounded-full bg-indigo-50 border border-indigo-600 text-indigo-700 font-extrabold inline-flex items-center justify-center text-[8px]">
                    회
                  </span>
                  <span>회차 정류소</span>
                </span>
              </div>
            </div>
          )}
        </aside>
      )}
    </section>
  );
}

export default BundangMap;
