import { TransitLedgerPanel } from './components/mobility/TransitLedgerPanel.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Bus, ChevronDown, ChevronUp, Download, MapPin, RefreshCw, Route as RouteIcon } from 'lucide-react';
import { version } from '../package.json';
import { useFavorites } from './hooks/useFavorites.js';
import { distanceMeters, useNearbyFavoritePrompt } from './hooks/useNearbyFavoritePrompt.js';
import { usePwaInstall } from './hooks/usePwaInstall.js';
import { useTheme } from './hooks/useTheme.js';
import { useRideData } from './hooks/useRideData.js';
import { SpeedometerPopup } from './components/mobility/SpeedometerPopup.jsx';
import {
  BUNDANG_CENTER,
  BundangMap,
  SIGNAL_MIN_ZOOM,
} from './components/map/index.js';
import {
  AlertToastBanner,
  FavoritesPanel,
  FavoriteSuggestionDialog,
  IdleMenuPanel,
  RouteSearchBar,
  StationArrivalPanel,
  formatVersionLabel,
} from './components/bus/index.js';
import {
  ComingSoonView,
  NoticesView,
  ResponsiveMenuBar,
  SettingsView,
} from './components/menu/index.js';
import { FeedbackChatPanel } from './components/feedback/index.js';
import { AiAssistantPanel } from './components/agent/index.js';
import { RouteFinderPanel } from './components/route/index.js';
import {
  estimateBusSpeeds,
  evaluateApproachAlert,
  getArrivalWatchKey,
} from './engine/index.js';
import {
  DATA_STATUS,
  askAiTrafficAssistant,
  dispatchApproachBrowserAlert,
  extractClosestBusesFromArrivals,
  fetchFeedbackRoom,
  getOrCreateFeedbackClientId,
  getStatusMeta,
  isNonStopStation,
  loadNearbyStations,
  loadRouteLocations,
  loadRouteOverview,
  loadStationArrivals,
  loadTrafficSignals,
  pickDefaultStation,
  planTransitRoute,
  requestBrowserNotificationPermission,
  resolveBundleStatus,
  sanitizeNextStationName,
  searchStations,
} from './services/index.js';

const MAX_CACHED_NEARBY_STATIONS = 600;
const NEARBY_RELOAD_METERS = 150;
const MAP_CENTER_SYNC_METERS = 20;
const SIGNAL_POLL_INTERVAL_MS = 6000;
const WATCH_BG_POLL_INTERVAL_MS = 10000;
const INITIAL_MAP_CENTER = { lat: BUNDANG_CENTER[1], lng: BUNDANG_CENTER[0] };

const HEADER_BADGE_CLASSES = {
  emerald: 'bg-emerald-500/20 text-emerald-50 border-emerald-300/40',
  amber: 'bg-amber-400/20 text-amber-100 border-amber-300/40',
  slate: 'bg-slate-800/40 text-slate-100 border-slate-400/30',
  sky: 'bg-sky-400/20 text-sky-100 border-sky-300/40',
};

const HEADER_DOT_CLASSES = {
  emerald: 'bg-emerald-300 animate-pulse',
  amber: 'bg-amber-300',
  slate: 'bg-slate-300',
  sky: 'bg-sky-300 animate-pulse',
};

function isAbortError(error) {
  return (
    error?.name === 'AbortError' ||
    error?.message === 'Aborted' ||
    error?.message === 'ROUTE_CHANGED' ||
    error?.message === 'STATION_CHANGED' ||
    error?.message === 'MANUAL_REFRESH' ||
    error?.message === 'VIEWPORT_CHANGED' ||
    error?.message === 'USER_LOCATION_UPDATED' ||
    error?.message === 'UNMOUNTED'
  );
}

function normalizeRouteEndpoint(endpoint) {
  if (!endpoint || typeof endpoint !== 'object') return null;
  const label = String(endpoint.stationName || endpoint.name || '').trim();
  const lat = Number(endpoint.position?.lat ?? endpoint.lat);
  const lng = Number(endpoint.position?.lng ?? endpoint.lng);
  const hasPos = Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
  if (!endpoint.stationId && !label && !hasPos) return null;
  return {
    ...endpoint,
    stationId: endpoint.stationId != null ? String(endpoint.stationId) : null,
    stationName: label || '선택 지점',
    name: label || '선택 지점',
    position: hasPos ? { lat, lng } : endpoint.position || null,
  };
}

function mergeStationCache(prevList, incomingList, maxCount = MAX_CACHED_NEARBY_STATIONS) {
  if (!Array.isArray(incomingList) || incomingList.length === 0) return prevList;
  const map = new Map();
  for (const st of prevList) {
    if (st?.stationId && !isNonStopStation(st)) map.set(String(st.stationId), st);
  }
  for (const st of incomingList) {
    if (!st?.stationId || isNonStopStation(st)) continue;
    const id = String(st.stationId);
    map.delete(id);
    map.set(id, st);
  }
  const merged = Array.from(map.values());
  if (merged.length <= maxCount) return merged;
  return merged.slice(merged.length - maxCount);
}

export default function App() {
  const [activeTab, setActiveTab] = useState('home');
  const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);
  const { canInstall, promptInstall } = usePwaInstall();
  const versionLabel = `${formatVersionLabel(version)} Dev`;
  const { mode, theme, setMode } = useTheme();

  // 3-stage KakaoBus-style view mode: 'IDLE' | 'STATION' | 'ROUTE'
  const [viewMode, setViewMode] = useState('IDLE');
  const [nearbyStations, setNearbyStations] = useState([]);
  const [nearbyStatus, setNearbyStatus] = useState(DATA_STATUS.LOADING);
  const [nearbyReason, setNearbyReason] = useState(null);

  const [route, setRoute] = useState(null);
  const [stations, setStations] = useState([]);
  const [polyline, setPolyline] = useState([]);
  const [buses, setBuses] = useState([]);

  const [selectedStation, setSelectedStation] = useState(null);
  const [originStation, setOriginStation] = useState(null);
  const [arrivals, setArrivals] = useState([]);

  // Route views refer to one visit. A physical stop uses the server's
  // geometry-ranked branch, never the linked arrival from another stop.
  const displayedStation = useMemo(() => {
    if (!selectedStation || selectedStation.isNonStopException) return selectedStation;
    const visits = arrivals.filter(arrival => !arrival.isLinkedArrival && !arrival.linkedStation &&
      String(arrival.stationId) === String(selectedStation.stationId) &&
      (viewMode !== 'ROUTE' || selectedStation.stationSeq == null ||
        Number(arrival.staOrder) === Number(selectedStation.stationSeq)));
    const [first] = visits;
    const shared = first && visits.every(v => v.nextStationName === first.nextStationName)
      ? first.nextStationName : '';
    const ranked = viewMode === 'ROUTE' ? '' : first?.stationDirectionLabel;
    const nextStationName = [ranked, shared, selectedStation.nextStationName]
      .map(sanitizeNextStationName).find(Boolean)?.replace(/\s*방면$/, '') || '';
    return {
      ...selectedStation,
      nextStationName,
      directionText: '',
      directionLabel: nextStationName ? `${nextStationName} 방면` : '',
    };
  }, [selectedStation, arrivals, viewMode]);

  // Intersection signals (active only when zoom >= 15), user location, & Stage 3 incidents slot
  const [signals, setSignals] = useState([]);
  const [incidents] = useState([]);
  const [isSignalsZoomActive, setIsSignalsZoomActive] = useState(false);
  const [userLocation, setUserLocation] = useState(null);
  const [mapCenter, setMapCenter] = useState(INITIAL_MAP_CENTER);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const favorites = useFavorites();
  const suggestionStations = useMemo(
    () => mergeStationCache(nearbyStations, stations),
    [nearbyStations, stations]
  );

  const [overviewStatus, setOverviewStatus] = useState(DATA_STATUS.LIVE);
  const [overviewReason, setOverviewReason] = useState(null);
  const [locationsStatus, setLocationsStatus] = useState(DATA_STATUS.LIVE);
  const [locationsReason, setLocationsReason] = useState(null);
  const [arrivalsStatus, setArrivalsStatus] = useState(DATA_STATUS.LIVE);
  const [arrivalsReason, setArrivalsReason] = useState(null);

  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Boarding approach alerts (3 -> 2 -> 1 stops away)
  const [watchMap, setWatchMap] = useState({});
  const [alertToasts, setAlertToasts] = useState([]);
  const [isAgentExpanded, setIsAgentExpanded] = useState(false);

  // Route Finder mode & active route plan overlay state
  const [isRouteFinderOpen, setIsRouteFinderOpen] = useState(false);
  const [routeFinderSeed, setRouteFinderSeed] = useState({ origin: null, destination: null });
  const [activeRoutePlan, setActiveRoutePlan] = useState(null);
  const [routeCandidates, setRouteCandidates] = useState([]);
  const [guiding, setGuiding] = useState(false);
  const [guidanceMessage, setGuidanceMessage] = useState('');

  // Concurrency / race guards & speed snapshot memory
  const viewModeRef = useRef(viewMode);
  const routeRef = useRef(route);
  const selectedStationRef = useRef(selectedStation);
  const originStationRef = useRef(originStation);
  const watchMapRef = useRef(watchMap);
  const speedSnapshotsRef = useRef({});
  const latestViewportRef = useRef({
    center: INITIAL_MAP_CENTER,
    zoom: 14.4,
    bounds: null,
  });
  const mapCenterRef = useRef(INITIAL_MAP_CENTER);

  const routeSeqRef = useRef(0);
  const locationSeqRef = useRef(0);
  const arrivalSeqRef = useRef(0);
  const nearbySeqRef = useRef(0);
  const signalSeqRef = useRef(0);

  const routeAbortRef = useRef(null);
  const locationAbortRef = useRef(null);
  const arrivalAbortRef = useRef(null);
  const nearbyAbortRef = useRef(null);
  const userNearbyAbortRef = useRef(null);
  const lastNearbyCenterRef = useRef(null);
  const signalAbortRef = useRef(null);
  const refreshInFlightRef = useRef(false);

  viewModeRef.current = viewMode;
  routeRef.current = route;
  selectedStationRef.current = selectedStation;
  originStationRef.current = originStation;
  watchMapRef.current = watchMap;

  const evaluateWatchesAgainstArrivals = useCallback((arrivalsList, stationIdHint = null) => {
    if (!Array.isArray(arrivalsList) || arrivalsList.length === 0) return;

    const currentWatches = watchMapRef.current;
    const watchKeys = Object.keys(currentWatches);
    if (watchKeys.length === 0) return;

    const updatedWatches = { ...currentWatches };
    const newToasts = [];
    let hasWatchChange = false;

    for (const key of watchKeys) {
      const watchEntry = updatedWatches[key];
      if (!watchEntry || watchEntry.completed) continue;

      const matchedArrival = arrivalsList.find(
        (arr) =>
          arr &&
          getArrivalWatchKey({ ...arr, stationId: arr.stationId || stationIdHint }) === key
      );

      if (!matchedArrival) continue;

      const evalResult = evaluateApproachAlert({
        arrival: matchedArrival,
        watchEntry,
      });

      if (evalResult.nextWatchEntry) {
        const prev = watchEntry;
        const next = evalResult.nextWatchEntry;
        if (
          prev.lastNotifiedStops !== next.lastNotifiedStops ||
          prev.completed !== next.completed ||
          prev.vehicleNo !== next.vehicleNo
        ) {
          updatedWatches[key] = next;
          hasWatchChange = true;
        }
      }

      if (evalResult.shouldNotify) {
        const { toast } = dispatchApproachBrowserAlert(evalResult, {
          routeId: matchedArrival.routeId || watchEntry.routeId,
          routeName: matchedArrival.routeName || watchEntry.routeName,
          routeType: matchedArrival.routeType || watchEntry.routeType,
          stationId: matchedArrival.stationId || watchEntry.stationId,
          stationName: matchedArrival.stationName || watchEntry.stationName,
        });
        newToasts.push(toast);
      }
    }

    if (hasWatchChange) {
      watchMapRef.current = updatedWatches;
      setWatchMap(updatedWatches);
    }

    if (newToasts.length > 0) {
      setAlertToasts((prev) => [...newToasts, ...prev].slice(0, 4));
    }
  }, []);

  const fetchArrivalsForStation = useCallback(
    async (station, targetRouteId = null, { updateClosestBuses = false } = {}) => {
      if (!station?.stationId) {
        setArrivals([]);
        setArrivalsStatus(DATA_STATUS.NO_BUSES);
        setArrivalsReason('조회할 정류소가 선택되지 않았습니다.');
        return;
      }

      if (arrivalAbortRef.current) {
        arrivalAbortRef.current.abort(new Error('STATION_CHANGED'));
      }

      const controller = new AbortController();
      arrivalAbortRef.current = controller;
      const seq = ++arrivalSeqRef.current;

      setIsRefreshing(true);
      setArrivalsStatus(DATA_STATUS.LOADING);

      try {
        const result = await loadStationArrivals(
          {
            stationId: station.stationId,
            routeId: targetRouteId,
            stationSeq: targetRouteId ? station.stationSeq : null,
            stationName: station.stationName,
            mobileNo: station.stationNo || station.mobileNo || '',
          },
          { signal: controller.signal }
        );

        if (seq !== arrivalSeqRef.current || controller.signal.aborted) return;

        setArrivals(result.arrivals);
        setArrivalsStatus(result.status);
        setArrivalsReason(result.reason);
        setLastUpdatedAt(result.fetchedAt || new Date().toISOString());

        if (updateClosestBuses && viewModeRef.current === 'STATION') {
          const rawClosest = extractClosestBusesFromArrivals(result.arrivals);
          const { buses: speedEnriched, nextSnapshots } = estimateBusSpeeds({
            buses: rawClosest,
            prevSnapshots: speedSnapshotsRef.current,
            nowIso: result.fetchedAt,
          });
          speedSnapshotsRef.current = nextSnapshots;
          setBuses(speedEnriched);
          setLocationsStatus(result.status);
          setLocationsReason(result.reason);
        }

        evaluateWatchesAgainstArrivals(result.arrivals, station.stationId);
      } catch (error) {
        if (isAbortError(error)) return;
      } finally {
        if (seq === arrivalSeqRef.current) {
          setIsRefreshing(false);
        }
      }
    },
    [evaluateWatchesAgainstArrivals]
  );

  // Initial mount: stay strictly in IDLE mode and seed nearby Bundang stations
  useEffect(() => {
    const controller = new AbortController();
    nearbyAbortRef.current = controller;
    const seq = ++nearbySeqRef.current;

    loadNearbyStations(
      { lat: BUNDANG_CENTER[1], lng: BUNDANG_CENTER[0] },
      { signal: controller.signal }
    )
      .then((res) => {
        if (seq !== nearbySeqRef.current || controller.signal.aborted) return;
        setNearbyStations((prev) => mergeStationCache(prev, res.stations));
        setNearbyStatus(res.status);
        setNearbyReason(res.reason);
        setLastUpdatedAt(res.fetchedAt || new Date().toISOString());
      })
      .catch((err) => {
        if (isAbortError(err)) return;
      });

    return () => {
      controller.abort(new Error('UNMOUNTED'));
      routeAbortRef.current?.abort(new Error('UNMOUNTED'));
      locationAbortRef.current?.abort(new Error('UNMOUNTED'));
      arrivalAbortRef.current?.abort(new Error('UNMOUNTED'));
      nearbyAbortRef.current?.abort(new Error('UNMOUNTED'));
      userNearbyAbortRef.current?.abort(new Error('UNMOUNTED'));
      signalAbortRef.current?.abort(new Error('UNMOUNTED'));
    };
  }, []);

  // Viewport handler from BundangMap: accumulates nearby stations + fetches signals when zoom >= 15
  const handleViewportChange = useCallback((viewport) => {
    if (!viewport?.center) return;
    latestViewportRef.current = viewport;
    const { center, zoom, bounds } = viewport;
    const nextLat = Number(center.lat);
    const nextLng = Number(center.lng);
    if (Number.isFinite(nextLat) && Number.isFinite(nextLng)) {
      const nextCenter = { lat: nextLat, lng: nextLng };
      if (distanceMeters(mapCenterRef.current, nextCenter) >= MAP_CENTER_SYNC_METERS) {
        mapCenterRef.current = nextCenter;
        setMapCenter(nextCenter);
      }
    }

    if (nearbyAbortRef.current) {
      nearbyAbortRef.current.abort(new Error('VIEWPORT_CHANGED'));
    }
    const nearbyController = new AbortController();
    nearbyAbortRef.current = nearbyController;
    const nearbySeq = ++nearbySeqRef.current;

    loadNearbyStations(
      { lat: center.lat, lng: center.lng, bounds },
      { signal: nearbyController.signal }
    )
      .then((res) => {
        if (nearbySeq !== nearbySeqRef.current || nearbyController.signal.aborted) return;
        setNearbyStations((prev) => mergeStationCache(prev, res.stations));
        setNearbyStatus(res.status);
        setNearbyReason(res.reason);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
      });

    if (Number(zoom) >= SIGNAL_MIN_ZOOM) {
      setIsSignalsZoomActive(true);
      if (signalAbortRef.current) {
        signalAbortRef.current.abort(new Error('VIEWPORT_CHANGED'));
      }
      const sigController = new AbortController();
      signalAbortRef.current = sigController;
      const sigSeq = ++signalSeqRef.current;

      loadTrafficSignals(
        { lat: center.lat, lng: center.lng, zoom, bounds },
        { signal: sigController.signal }
      )
        .then((res) => {
          if (sigSeq !== signalSeqRef.current || sigController.signal.aborted) return;
          setSignals(res.signals || []);
        })
        .catch((err) => {
          if (isAbortError(err)) return;
        });
    } else {
      setIsSignalsZoomActive(false);
      if (signalAbortRef.current) {
        signalAbortRef.current.abort(new Error('VIEWPORT_CHANGED'));
      }
      setSignals([]);
    }
  }, []);

  const handleUserLocationChange = useCallback((nextLoc) => {
    const lat = Number(nextLoc?.lat);
    const lng = Number(nextLoc?.lng);
    if (
      nextLoc?.status === 'error' ||
      !Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0
    ) {
      setUserLocation(null);
      return;
    }

    setUserLocation(nextLoc);

    // 사용자가 지도를 다른 곳으로 옮겨도 현재 위치 주변의 추천 후보는 갱신한다.
    const lastCenter = lastNearbyCenterRef.current;
    if (lastCenter && distanceMeters(lastCenter, nextLoc) < NEARBY_RELOAD_METERS) return;
    lastNearbyCenterRef.current = { lat, lng };

    userNearbyAbortRef.current?.abort(new Error('USER_LOCATION_UPDATED'));
    const controller = new AbortController();
    userNearbyAbortRef.current = controller;

    loadNearbyStations({ lat, lng }, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setNearbyStations((prev) => mergeStationCache(prev, res.stations));
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        lastNearbyCenterRef.current = null;
      });
  }, []);

  const { suggestedStation, acceptSuggestion, dismissSuggestion } = useNearbyFavoritePrompt({
    userLocation,
    stations: suggestionStations,
    favoriteStations: favorites.favoriteStations,
    addFavoriteStation: favorites.addFavoriteStation,
    onUserLocationChange: handleUserLocationChange,
  });

  // Poll traffic signals every 6 seconds while zoom >= 15
  useEffect(() => {
    if (!isSignalsZoomActive) return undefined;

    const timerId = setInterval(() => {
      const vp = latestViewportRef.current;
      if (!vp?.center || Number(vp.zoom) < SIGNAL_MIN_ZOOM) return;

      const sigController = new AbortController();
      signalAbortRef.current?.abort(new Error('VIEWPORT_CHANGED'));
      signalAbortRef.current = sigController;
      const sigSeq = ++signalSeqRef.current;

      loadTrafficSignals(
        { lat: vp.center.lat, lng: vp.center.lng, zoom: vp.zoom, bounds: vp.bounds },
        { signal: sigController.signal }
      )
        .then((res) => {
          if (sigSeq !== signalSeqRef.current || sigController.signal.aborted) return;
          setSignals(res.signals || []);
        })
        .catch((err) => {
          if (isAbortError(err)) return;
        });
    }, SIGNAL_POLL_INTERVAL_MS);

    return () => clearInterval(timerId);
  }, [isSignalsZoomActive]);

  // Background 10s approach alert watcher across all active watches regardless of current viewMode
  const activeWatchList = useMemo(
    () => Object.values(watchMap).filter((w) => w && !w.completed),
    [watchMap]
  );

  useEffect(() => {
    if (activeWatchList.length === 0) return undefined;

    const timerId = setInterval(async () => {
      // A station-wide response may only include the first visit of a loop.
      const queries = new Map();
      for (const w of Object.values(watchMapRef.current)) {
        if (!w || w.completed || !w.stationId) continue;
        queries.set(w.staOrder == null ? w.stationId : getArrivalWatchKey(w), w);
      }

      for (const sampleWatch of queries.values()) {
        const { stationId, routeId, staOrder } = sampleWatch;
        try {
          const res = await loadStationArrivals({
            stationId,
            routeId: staOrder == null ? null : routeId,
            stationSeq: staOrder,
            stationName: sampleWatch.stationName,
            mobileNo: sampleWatch.mobileNo || '',
          });
          evaluateWatchesAgainstArrivals(res.arrivals, stationId);
        } catch {
          // Non-fatal background check; retries next cycle
        }
      }
    }, WATCH_BG_POLL_INTERVAL_MS);

    return () => clearInterval(timerId);
  }, [activeWatchList.length, evaluateWatchesAgainstArrivals]);

  // Enter STATION mode (from map pin click or search dropdown)
  const enterStationMode = useCallback(
    (source) => {
      if (!source?.stationId) return;
      // A route favourite may refer to one visit. Its onward stop and endpoints
      // are not properties of the physical stop shared by all routes.
      const station = source.stationSeq == null ? source : {
        stationId: source.stationId,
        stationName: source.stationName,
        mobileNo: source.mobileNo,
        position: source.position,
        isNonStop: source.isNonStop,
        isNonStopException: source.isNonStopException,
        directionLabel: source.isNonStopException ? source.directionLabel : '',
      };
      setIsFavoritesOpen(false);
      setIsRouteFinderOpen(false);
      setActiveRoutePlan(null);
      setRouteCandidates([]);

      routeAbortRef.current?.abort(new Error('STATION_CHANGED'));
      locationAbortRef.current?.abort(new Error('STATION_CHANGED'));

      setViewMode('STATION');
      viewModeRef.current = 'STATION';

      setRoute(null);
      routeRef.current = null;
      setStations([]);
      setPolyline([]);
      setBuses([]);
      setIsLoadingRoute(false);

      setSelectedStation(station);
      selectedStationRef.current = station;
      setArrivals([]);
      setOriginStation(station);
      originStationRef.current = station;

      if (
        Number.isFinite(Number(station.position?.lat)) &&
        Number.isFinite(Number(station.position?.lng))
      ) {
        setNearbyStations((prev) => mergeStationCache(prev, [station]));
      }

      setOverviewStatus(DATA_STATUS.LIVE);
      setOverviewReason(null);

      fetchArrivalsForStation(station, null, { updateClosestBuses: true });
    },
    [fetchArrivalsForStation]
  );

  // Enter ROUTE mode (from clicking route badge/card in STATION mode or searching route)
  const loadRouteBundle = useCallback(
    async (targetRouteId, source) => {
      const normalizedId = String(targetRouteId || '').trim();
      if (!normalizedId) return;
      setIsFavoritesOpen(false);
      setIsRouteFinderOpen(false);
      setActiveRoutePlan(null);
      setRouteCandidates([]);

      const rememberedOrigin =
        viewModeRef.current === 'STATION'
          ? selectedStationRef.current
          : originStationRef.current;
      // 도착 카드에서 노선으로 넘어갈 때 같은 정류장의 다른 방문으로 이동하지 않는다.
      // (야탑고교.예비군훈련장 8번 연동 카드 클릭 시에는 실제 정차 정류장인 목련마을SK아파트를 우선 포커스)
      const stationIdHint =
        source?.linkedStation?.sourceStationId ||
        source?.stationId ||
        rememberedOrigin?.stationId;
      const sameRouteVisit =
        source?.stationId && routeRef.current?.routeId === normalizedId &&
        selectedStationRef.current?.stationId === source.stationId;
      const stationSeqHint =
        source?.linkedStation?.sourceStaOrder ??
        source?.staOrder ??
        source?.schedule?.staOrder ??
        (sameRouteVisit ? selectedStationRef.current.stationSeq : null);

      routeAbortRef.current?.abort(new Error('ROUTE_CHANGED'));
      locationAbortRef.current?.abort(new Error('ROUTE_CHANGED'));
      arrivalAbortRef.current?.abort(new Error('ROUTE_CHANGED'));

      const controller = new AbortController();
      routeAbortRef.current = controller;
      locationAbortRef.current = controller;
      const routeSeq = ++routeSeqRef.current;
      const locationSeq = ++locationSeqRef.current;
      arrivalSeqRef.current += 1;

      setViewMode('ROUTE');
      viewModeRef.current = 'ROUTE';
      setOriginStation(rememberedOrigin || null);
      originStationRef.current = rememberedOrigin || null;

      setIsLoadingRoute(true);
      setIsRefreshing(true);
      setArrivals([]);
      setOverviewStatus(DATA_STATUS.LOADING);
      setLocationsStatus(DATA_STATUS.LOADING);
      setArrivalsStatus(DATA_STATUS.LOADING);

      try {
        const [overviewRes, locationsRes] = await Promise.all([
          loadRouteOverview(normalizedId, { signal: controller.signal }),
          loadRouteLocations(normalizedId, { signal: controller.signal }),
        ]);

        if (routeSeq !== routeSeqRef.current || controller.signal.aborted) return;

        const resolvedRoute = overviewRes.route;
        const resolvedRouteId = resolvedRoute?.routeId || normalizedId;
        const resolvedStations = (overviewRes.stations || []).filter(
          (s) => !isNonStopStation(s)
        );

        const matchedVisit = stationIdHint
          ? resolvedStations.find(
              (s) => String(s.stationId) === String(stationIdHint) &&
                (stationSeqHint == null || Number(s.stationSeq) === Number(stationSeqHint))
            )
          : null;
        const safeDefaultStation =
          overviewRes.defaultStation && !isNonStopStation(overviewRes.defaultStation)
            ? overviewRes.defaultStation
            : null;
        const targetStation =
          matchedVisit ||
          safeDefaultStation ||
          pickDefaultStation(resolvedStations);

        setRoute(resolvedRoute);
        routeRef.current = resolvedRoute;
        setStations(resolvedStations);
        setPolyline(overviewRes.polyline || []);
        setOverviewStatus(overviewRes.status);
        setOverviewReason(overviewRes.reason);

        if (locationSeq === locationSeqRef.current) {
          const { buses: speedEnriched, nextSnapshots } = estimateBusSpeeds({
            buses: locationsRes.buses || [],
            prevSnapshots: speedSnapshotsRef.current,
            nowIso: locationsRes.fetchedAt,
          });
          speedSnapshotsRef.current = nextSnapshots;
          setBuses(speedEnriched);
          setLocationsStatus(locationsRes.status);
          setLocationsReason(locationsRes.reason);
        }

        setSelectedStation(targetStation || null);
        selectedStationRef.current = targetStation || null;
        setLastUpdatedAt(
          locationsRes.fetchedAt || overviewRes.fetchedAt || new Date().toISOString()
        );
        setIsLoadingRoute(false);

        if (targetStation?.stationId) {
          await fetchArrivalsForStation(targetStation, resolvedRouteId, {
            updateClosestBuses: false,
          });
        } else {
          setArrivals([]);
          setArrivalsStatus(DATA_STATUS.NO_BUSES);
          setArrivalsReason('선택 가능한 경유 정류소가 없습니다.');
          setIsRefreshing(false);
        }
      } catch (error) {
        if (isAbortError(error)) return;
        if (routeSeq === routeSeqRef.current) {
          setIsLoadingRoute(false);
          setIsRefreshing(false);
        }
      }
    },
    [fetchArrivalsForStation]
  );

  const handleSelectRoute = useCallback(
    (nextRouteId, source) => {
      if (!nextRouteId) return;
      loadRouteBundle(nextRouteId, source);
    },
    [loadRouteBundle]
  );

  const handleSelectStation = useCallback(
    (station, source = 'map') => {
      if (!station?.stationId) return;
      if (source === 'route-stop' && viewModeRef.current === 'ROUTE' && routeRef.current?.routeId) {
        setIsFavoritesOpen(false);
        setSelectedStation(station);
        selectedStationRef.current = station;
        setArrivals([]);
        fetchArrivalsForStation(station, routeRef.current.routeId, {
          updateClosestBuses: false,
        });
        return;
      }
      enterStationMode(station);
    },
    [enterStationMode, fetchArrivalsForStation]
  );

  const handleBackToStation = useCallback(() => {
    const backStop = originStationRef.current || selectedStationRef.current;
    if (backStop?.stationId) {
      enterStationMode(backStop);
    }
  }, [enterStationMode]);

  const handleClearSelection = useCallback(() => {
    setIsFavoritesOpen(false);
    setIsRouteFinderOpen(false);
    setActiveRoutePlan(null);
    setRouteCandidates([]);
    routeAbortRef.current?.abort(new Error('ROUTE_CHANGED'));
    locationAbortRef.current?.abort(new Error('ROUTE_CHANGED'));
    arrivalAbortRef.current?.abort(new Error('STATION_CHANGED'));

    setViewMode('IDLE');
    viewModeRef.current = 'IDLE';
    setRoute(null);
    routeRef.current = null;
    setStations([]);
    setPolyline([]);
    setBuses([]);
    setSelectedStation(null);
    selectedStationRef.current = null;
    setOriginStation(null);
    originStationRef.current = null;
    setArrivals([]);
    setIsLoadingRoute(false);
    setIsRefreshing(false);
  }, []);

  const handleRefresh = useCallback(async () => {
    if (refreshInFlightRef.current || isLoadingRoute) return;

    const currentMode = viewModeRef.current;
    const currentStation = selectedStationRef.current;
    const currentRoute = routeRef.current;

    if (currentMode === 'IDLE') return;

    refreshInFlightRef.current = true;
    setIsRefreshing(true);

    try {
      if (currentMode === 'STATION' && currentStation?.stationId) {
        const arrController = new AbortController();
        arrivalAbortRef.current?.abort(new Error('MANUAL_REFRESH'));
        arrivalAbortRef.current = arrController;
        const arrSeq = ++arrivalSeqRef.current;

        const arrivalsRes = await loadStationArrivals(
          {
            stationId: currentStation.stationId,
            routeId: null,
            stationName: currentStation.stationName,
            mobileNo: currentStation.stationNo || currentStation.mobileNo || '',
          },
          { signal: arrController.signal }
        );

        if (arrSeq !== arrivalSeqRef.current || arrController.signal.aborted) return;

        setArrivals(arrivalsRes.arrivals || []);
        setArrivalsStatus(arrivalsRes.status);
        setArrivalsReason(arrivalsRes.reason);

        const rawClosest = extractClosestBusesFromArrivals(arrivalsRes.arrivals || []);
        const { buses: speedEnriched, nextSnapshots } = estimateBusSpeeds({
          buses: rawClosest,
          prevSnapshots: speedSnapshotsRef.current,
          nowIso: arrivalsRes.fetchedAt,
        });
        speedSnapshotsRef.current = nextSnapshots;
        setBuses(speedEnriched);
        setLocationsStatus(arrivalsRes.status);
        setLocationsReason(arrivalsRes.reason);
        setLastUpdatedAt(arrivalsRes.fetchedAt || new Date().toISOString());

        evaluateWatchesAgainstArrivals(arrivalsRes.arrivals || [], currentStation.stationId);
        return;
      }

      if (currentMode === 'ROUTE' && currentRoute?.routeId) {
        const routeSeqAtStart = routeSeqRef.current;
        const locationSeqAtStart = ++locationSeqRef.current;
        const arrivalSeqAtStart = ++arrivalSeqRef.current;

        if (locationAbortRef.current && locationAbortRef.current !== routeAbortRef.current) {
          locationAbortRef.current.abort(new Error('MANUAL_REFRESH'));
        }
        arrivalAbortRef.current?.abort(new Error('MANUAL_REFRESH'));

        const locController = new AbortController();
        const arrController = new AbortController();
        locationAbortRef.current = locController;
        arrivalAbortRef.current = arrController;

        const [locationsRes, arrivalsRes] = await Promise.all([
          loadRouteLocations(currentRoute.routeId, { signal: locController.signal }).catch(
            (err) => {
              if (isAbortError(err)) return null;
              throw err;
            }
          ),
          currentStation?.stationId
            ? loadStationArrivals(
                {
                  stationId: currentStation.stationId,
                  routeId: currentRoute.routeId,
                  stationSeq: currentStation.stationSeq,
                  stationName: currentStation.stationName,
                  mobileNo: currentStation.stationNo || currentStation.mobileNo || '',
                },
                { signal: arrController.signal }
              ).catch((err) => {
                if (isAbortError(err)) return null;
                throw err;
              })
            : Promise.resolve(null),
        ]);

        if (
          locationsRes &&
          !locController.signal.aborted &&
          routeSeqAtStart === routeSeqRef.current &&
          locationSeqAtStart === locationSeqRef.current
        ) {
          const { buses: speedEnriched, nextSnapshots } = estimateBusSpeeds({
            buses: locationsRes.buses || [],
            prevSnapshots: speedSnapshotsRef.current,
            nowIso: locationsRes.fetchedAt,
          });
          speedSnapshotsRef.current = nextSnapshots;
          setBuses(speedEnriched);
          setLocationsStatus(locationsRes.status);
          setLocationsReason(locationsRes.reason);
        }

        if (
          arrivalsRes &&
          !arrController.signal.aborted &&
          arrivalSeqAtStart === arrivalSeqRef.current
        ) {
          setArrivals(arrivalsRes.arrivals || []);
          setArrivalsStatus(arrivalsRes.status);
          setArrivalsReason(arrivalsRes.reason);
          evaluateWatchesAgainstArrivals(arrivalsRes.arrivals || [], currentStation?.stationId);
        }

        if (locationsRes || arrivalsRes) {
          setLastUpdatedAt(
            arrivalsRes?.fetchedAt || locationsRes?.fetchedAt || new Date().toISOString()
          );
        }
      }
    } catch (error) {
      if (isAbortError(error)) return;
    } finally {
      refreshInFlightRef.current = false;
      setIsRefreshing(false);
    }
  }, [isLoadingRoute, evaluateWatchesAgainstArrivals]);

  const handleToggleWatch = useCallback(
    (arrival) => {
      if (!arrival?.stationId || !arrival?.routeId) return;
      const key = getArrivalWatchKey(arrival);
      const existing = watchMapRef.current[key];

      if (existing && !existing.completed) {
        const next = { ...watchMapRef.current };
        delete next[key];
        watchMapRef.current = next;
        setWatchMap(next);
        return;
      }

      requestBrowserNotificationPermission().catch(() => {});

      const newWatch = {
        stationId: arrival.stationId,
        staOrder: arrival.staOrder ?? arrival.schedule?.staOrder ?? null,
        stationName: arrival.stationName || selectedStationRef.current?.stationName || '선택 정류소',
        mobileNo: arrival.mobileNo || selectedStationRef.current?.mobileNo || '',
        position: selectedStationRef.current?.position || null,
        routeId: arrival.routeId,
        routeName: arrival.routeName || '',
        routeType: arrival.routeType || 'REGULAR',
        vehicleNo: arrival.firstBus?.vehicleNo || null,
        lastNotifiedStops: Infinity,
        completed: false,
      };

      const nextMap = {
        ...watchMapRef.current,
        [key]: newWatch,
      };
      watchMapRef.current = nextMap;
      setWatchMap(nextMap);

      evaluateWatchesAgainstArrivals([arrival], arrival.stationId);
    },
    [evaluateWatchesAgainstArrivals]
  );

  const handleRemoveWatch = useCallback((watch) => {
    if (!watch?.stationId || !watch?.routeId) return;
    const key = getArrivalWatchKey(watch);
    const next = { ...watchMapRef.current };
    delete next[key];
    watchMapRef.current = next;
    setWatchMap(next);
  }, []);

  const handleSelectWatchedStation = useCallback(
    (watch) => {
      if (!watch?.stationId) return;
      const matched =
        nearbyStations.find((s) => s.stationId === watch.stationId) || {
          stationId: watch.stationId,
          stationName: watch.stationName,
          mobileNo: watch.mobileNo || '',
          position: watch.position || null,
        };
      enterStationMode(matched);
    },
    [nearbyStations, enterStationMode]
  );

  // 대화방을 연 적이 있는 사용자만 읽음 처리 없이 알림 수를 갱신한다.
  useEffect(() => {
    if (activeTab === 'feedback') return undefined;
    const clientId = getOrCreateFeedbackClientId({ create: false });
    if (!clientId) return undefined;
    const controller = new AbortController();
    let pending = false;

    const checkUnread = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const res = await fetchFeedbackRoom({ clientId, markRead: false, signal: controller.signal });
        if (!controller.signal.aborted && res?.ok && res.room) {
          setUnreadFeedbackCount(res.room.unreadForUser || 0);
        }
      } catch {
        // 연결이 복구되면 다음 주기에 다시 확인한다.
      } finally {
        pending = false;
      }
    };

    checkUnread();
    document.addEventListener('visibilitychange', checkUnread);
    const timerId = setInterval(checkUnread, 8000);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', checkUnread);
      clearInterval(timerId);
    };
  }, [activeTab]);

  const handleOpenRouteFinder = useCallback((seed = {}) => {
    setActiveTab('home');
    setIsFavoritesOpen(false);
    const currentStop =
      selectedStationRef.current && !isNonStopStation(selectedStationRef.current)
        ? normalizeRouteEndpoint(selectedStationRef.current)
        : null;
    const nextOrigin = normalizeRouteEndpoint(seed?.origin) || (!seed?.destination ? currentStop : null);
    const nextDestination = normalizeRouteEndpoint(seed?.destination) || null;
    setRouteFinderSeed({ origin: nextOrigin, destination: nextDestination });
    setIsRouteFinderOpen(true);
  }, []);

  const handleCloseRouteFinder = useCallback(() => {
    setIsRouteFinderOpen(false);
    setActiveRoutePlan(null);
    setRouteCandidates([]);
  }, []);

  const handleReroute = useCallback((position, destination) => {
    if (!position || !destination) return;
    handleOpenRouteFinder({
      origin: { stationName: '내 위치', position: { lat: position.lat, lng: position.lng } },
      destination,
    });
    window.scrollTo(0, 0);
  }, [handleOpenRouteFinder]);

  const mobility = useRideData({
    plan: guiding && isRouteFinderOpen ? activeRoutePlan : null,
    route: overviewStatus === DATA_STATUS.LIVE ? route : null,
    stations, polyline, nearbyStations,
    onReroute: handleReroute, onLocation: handleUserLocationChange,
  });

  useEffect(() => {
    if (!activeRoutePlan || !isRouteFinderOpen || !mobility.enabled) {
      setGuiding(false);
      setGuidanceMessage('');
    }
  }, [activeRoutePlan, isRouteFinderOpen, mobility.enabled]);

  const toggleGuidance = async () => {
    setGuidanceMessage('');
    if (guiding) {
      setGuiding(false);
      return;
    }
    if (!mobility.enabled || mobility.simulation) {
      setGuidanceMessage('설정에서 시뮬레이션을 종료하고 버스 탑승 감지를 켜 주세요.');
      return;
    }
    if (mobility.permissions.location !== 'granted' &&
        (await mobility.askPermissions())?.location !== 'granted') {
      setGuidanceMessage('경로 안내를 사용하려면 위치 권한을 허용해 주세요.');
      return;
    }
    setGuiding(true);
  };

  const handlePlanRoute = useCallback(async (params) => {
    // The server resolves a named endpoint by keyword first. Keep GPS labels in the UI only.
    const endpoint = value => !value?.stationId && value?.position &&
      ['내 위치', '현재 위치', '선택 지점'].includes(value.stationName)
      ? { position: value.position } : value;
    const res = await planTransitRoute({
      ...params, origin: endpoint(params.origin), destination: endpoint(params.destination),
    });
    setRouteCandidates(res?.ok && !res.isFallback && Array.isArray(res.candidates) ? res.candidates : []);
    return res;
  }, []);

  const handleSelectFavoriteRoutePlan = useCallback((plan) => {
    if (!plan?.origin || !plan?.destination) return;
    setActiveTab('home');
    setIsFavoritesOpen(false);
    setRouteFinderSeed({
      origin: normalizeRouteEndpoint(plan.origin),
      destination: normalizeRouteEndpoint(plan.destination),
    });
    setIsRouteFinderOpen(true);
  }, []);

  const handleRequestUserLocation = useCallback(
    () =>
      new Promise((resolve) => {
        if (userLocation?.lat && userLocation?.lng) {
          resolve(userLocation);
          return;
        }
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
          resolve(null);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const loc = {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
            };
            handleUserLocationChange(loc);
            resolve(loc);
          },
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
        );
      }),
    [userLocation, handleUserLocationChange]
  );

  const resolveStationByQueryOrObj = useCallback(
    (stationObj, queryText) => {
      const normalized = normalizeRouteEndpoint(stationObj);
      if (normalized?.stationId || normalized?.position) return normalized;
      const kw = String(queryText || normalized?.stationName || normalized?.name || '').trim();
      if (!kw) return null;
      const matched = suggestionStations.find(
        (s) => s && !isNonStopStation(s) && String(s.stationName || '').includes(kw)
      );
      if (matched) return normalizeRouteEndpoint(matched);
      return {
        stationId: null,
        stationName: kw,
        name: kw,
        position: null,
      };
    },
    [suggestionStations]
  );

  const handleExecuteAiAction = useCallback(
    (action) => {
      if (!action?.type) return;
      setActiveTab('home');

      if (action.type === 'PLAN_ROUTE') {
        const origin = resolveStationByQueryOrObj(action.originStation, action.originQuery);
        const destination = resolveStationByQueryOrObj(
          action.destinationStation,
          action.destinationQuery
        );
        handleOpenRouteFinder({ origin, destination });
        return;
      }

      if (action.type === 'SELECT_STATION') {
        const stationId = action.stationId != null ? String(action.stationId).trim() : '';
        const stationName = String(action.stationName || action.label || '').trim();
        const matched = stationId
          ? suggestionStations.find((s) => String(s?.stationId) === stationId) || {
              stationId,
              stationName: stationName || '선택 정류장',
              mobileNo: action.mobileNo || '',
              position: action.position || null,
            }
          : stationName
            ? suggestionStations.find(
                (s) => s && !isNonStopStation(s) && String(s.stationName || '').includes(stationName)
              )
            : null;
        if (matched?.stationId) {
          enterStationMode(matched);
          document.querySelector('.bus-map-frame')?.scrollIntoView?.({
            behavior: 'smooth',
            block: 'nearest',
          });
        }
        return;
      }

      if (action.type === 'SELECT_ROUTE' && action.routeId) {
        handleSelectRoute(action.routeId, action);
        document.querySelector('.bus-map-frame')?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'nearest',
        });
        return;
      }

      if (action.type === 'PAN_MAP') {
        if (action.stationId) {
          const matchedById = suggestionStations.find(
            (s) => String(s?.stationId) === String(action.stationId)
          );
          if (matchedById) {
            enterStationMode(matchedById);
          }
        }
        const targetPos = action.position
          ? {
              lat: Number(action.position.lat),
              lng: Number(action.position.lng),
            }
          : null;
        if (targetPos && Number.isFinite(targetPos.lat) && Number.isFinite(targetPos.lng)) {
          document.querySelector('.bus-map-frame')?.scrollIntoView?.({
            behavior: 'smooth',
            block: 'nearest',
          });
          if (!isRouteFinderOpen && !action.stationId) {
            const pool = suggestionStations.filter(
              (s) => s?.position && !isNonStopStation(s)
            );
            let nearest = null;
            let bestDist = 400;
            for (const st of pool) {
              const dist = distanceMeters(targetPos, st.position);
              if (dist < bestDist) {
                bestDist = dist;
                nearest = st;
              }
            }
            if (nearest) {
              enterStationMode(nearest);
            }
          }
        }
      }
    },
    [
      enterStationMode,
      handleOpenRouteFinder,
      handleSelectRoute,
      isRouteFinderOpen,
      resolveStationByQueryOrObj,
      suggestionStations,
    ]
  );

  const handleSelectAlertToast = useCallback(
    (alert) => {
      if (!alert?.stationId) return;
      setActiveTab('home');
      const matched =
        nearbyStations.find((s) => s.stationId === alert.stationId) || {
          stationId: alert.stationId,
          stationName: alert.stationName,
          mobileNo: '',
        };
      enterStationMode(matched);
    },
    [nearbyStations, enterStationMode]
  );

  const bundleStatus = useMemo(() => {
    if (viewMode === 'IDLE') {
      return nearbyStatus;
    }
    if (viewMode === 'STATION') {
      return arrivalsStatus;
    }
    return resolveBundleStatus({
      overviewStatus,
      locationsStatus,
      arrivalsStatus,
    });
  }, [viewMode, nearbyStatus, overviewStatus, locationsStatus, arrivalsStatus]);

  const bundleMeta = useMemo(
    () =>
      getStatusMeta(
        bundleStatus,
        (viewMode === 'IDLE'
          ? nearbyReason
          : overviewReason || locationsReason || arrivalsReason) || null
      ),
    [bundleStatus, viewMode, nearbyReason, overviewReason, locationsReason, arrivalsReason]
  );

  const panelStatus =
    viewMode === 'ROUTE' && overviewStatus === DATA_STATUS.FALLBACK
      ? DATA_STATUS.FALLBACK
      : arrivalsStatus;
  const panelReason =
    viewMode === 'ROUTE' && overviewStatus === DATA_STATUS.FALLBACK
      ? overviewReason
      : arrivalsReason;

  const headerBadgeCls =
    HEADER_BADGE_CLASSES[bundleMeta.badgeTone] || HEADER_BADGE_CLASSES.slate;
  const headerDotCls =
    HEADER_DOT_CLASSES[bundleMeta.badgeTone] || HEADER_DOT_CLASSES.slate;

  return (
    <div className={`bus-app min-h-dvh bg-slate-100 text-slate-900 flex flex-col pb-[calc(3.75rem+env(safe-area-inset-bottom,0px))] md:pb-0 ${
      activeTab === 'feedback' ? 'h-dvh overflow-hidden' : ''
    }`}>
      {activeTab === 'home' && suggestedStation && (
        <FavoriteSuggestionDialog
          station={suggestedStation}
          onAccept={acceptSuggestion}
          onDismiss={dismissSuggestion}
        />
      )}

      {/* 반응형 5탭 메뉴바 (PC: 상단 글로벌 헤더·탭바 / 모바일: 하단 고정 탭바) */}
      <ResponsiveMenuBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          window.scrollTo(0, 0);
        }}
        unreadFeedbackCount={unreadFeedbackCount}
        versionLabel={versionLabel}
      />

      {/* 상단 실시간 상태 & 모드 바 (모바일에서는 메인 헤더, PC에서는 홈 탭 실시간 상태 툴바) */}
      <header
        className={`shrink-0 bg-emerald-700 text-white shadow-sm border-b border-emerald-800/40 ${
          activeTab !== 'home' ? 'md:hidden' : ''
        }`}
      >
        <div className="bus-header max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 md:py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="bus-brand flex items-center gap-3 min-w-0">
            <div className="bus-logo md:hidden w-10 h-10 rounded-2xl bg-white/15 border border-white/15 flex items-center justify-center shrink-0">
              <Bus className="w-5 h-5 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="bus-title flex items-center gap-2 flex-wrap">
                <h1 className="md:hidden text-lg sm:text-xl font-extrabold tracking-tight">
                  분당 버스 알리미
                </h1>
                <span className="md:hidden text-[11px] font-bold text-emerald-100">{versionLabel}</span>
                {activeTab === 'home' && <span
                  className={`bus-status inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${headerBadgeCls}`}
                  title={bundleMeta.description}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${headerDotCls}`} aria-hidden="true" />
                  {bundleMeta.label}
                </span>}
              </div>
              <p className="bus-subtitle text-xs text-emerald-100/90 truncate mt-0.5">
                성남시 17개 운수사 실시간 탐색 · 내 위치 주변 정류소 · 시간표·승차 알림
              </p>
            </div>
          </div>

          {/* 현재 모드 요약, PWA 설치 및 새로고침 */}
          <div className="bus-header-actions flex items-center gap-2 sm:gap-3 ml-auto">
            {canInstall && (
              <button
                type="button"
                onClick={promptInstall}
                aria-label="분당 버스 알리미 앱 설치"
                className="h-9 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>앱 설치</span>
              </button>
            )}

            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-800/60 border border-emerald-500/30 text-xs">
              {isRouteFinderOpen ? (
                <>
                  <RouteIcon className="w-3.5 h-3.5 text-emerald-200 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-white max-w-[240px] truncate">
                    {activeRoutePlan
                      ? `${activeRoutePlan.origin?.name || '출발'} → ${activeRoutePlan.destination?.name || '도착'}`
                      : '경로 찾기 · 택시비 비교'}
                  </span>
                </>
              ) : viewMode === 'IDLE' ? (
                <span className="font-medium text-emerald-100">
                  정류장 또는 노선을 선택하세요
                </span>
              ) : viewMode === 'STATION' ? (
                <>
                  <MapPin className="w-3.5 h-3.5 text-emerald-200 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-white max-w-[200px] truncate">
                    {selectedStation?.stationName}
                  </span>
                  {selectedStation?.mobileNo && (
                    <span className="font-mono text-[11px] text-emerald-200">
                      ({selectedStation.mobileNo})
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="font-bold text-white px-2 py-0.5 rounded-md bg-emerald-600">
                    {route?.routeName || '...'}번
                  </span>
                  <MapPin className="w-3.5 h-3.5 text-emerald-200 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-emerald-50 max-w-[180px] truncate">
                    {selectedStation?.stationName || '정류소'}
                  </span>
                </>
              )}
            </div>

            {activeTab === 'home' && viewMode !== 'IDLE' && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing || isLoadingRoute}
                aria-label="실시간 위치 및 도착 정보 새로고침"
                className="h-9 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 disabled:opacity-55 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>새로고침</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 실시간 승차 접근 알림 토스트 배너 (3전 -> 2전 -> 1전) */}
      {activeTab === 'home' && alertToasts.length > 0 && (
        <div className="w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 pt-3">
          <AlertToastBanner
            alerts={alertToasts}
            onDismiss={(id) =>
              setAlertToasts((prev) => prev.filter((item) => item.id !== id))
            }
            onDismissAll={() => setAlertToasts([])}
            onSelectAlert={handleSelectAlertToast}
          />
        </div>
      )}

      {/* 비-홈 메뉴 화면 (공지사항 · 피드백 · 커뮤니티 · 설정) */}
      {activeTab !== 'home' && (
        <section
          aria-label="선택된 메뉴 화면"
          className={`flex-1 min-w-0 w-full max-w-4xl mx-auto flex flex-col ${
            activeTab === 'feedback' ? 'min-h-0 md:px-6 md:py-5' : 'px-3.5 sm:px-6 py-4 sm:py-6'
          }`}
        >
          {activeTab === 'ledger' && <TransitLedgerPanel />}
          {activeTab === 'notices' && (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex-1">
              <NoticesView />
            </div>
          )}
          {activeTab === 'feedback' && (
            <div className="bg-white md:rounded-2xl md:border border-slate-200/90 shadow-xs overflow-hidden flex-1 min-h-0 flex flex-col">
              <FeedbackChatPanel
                onUnreadChange={setUnreadFeedbackCount}
              />
            </div>
          )}
          {activeTab === 'settings' && (
            <SettingsView mode={mode} theme={theme} onModeChange={setMode} mobility={mobility} />
          )}
          {activeTab === 'community' && (
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex-1 flex items-center justify-center">
              <ComingSoonView section={activeTab} />
            </div>
          )}
        </section>
      )}

      {/* 반응형 3단계 대시보드 본문 (WebGL 지도 상태 유지를 위해 언마운트 대신 hidden 토글) */}
      <main
        className={`bus-main flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-5 ${
          activeTab === 'home' ? '' : 'hidden'
        }`}
      >
        <div className="bus-dashboard grid grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] gap-4 lg:gap-5 items-start">
          {/* 1. 노선·정류장 통합 검색바 / 즐겨찾기 / 경로 찾기 모드 */}
          <div
            className={`min-w-0 lg:col-start-2 lg:row-start-1 ${
              isRouteFinderOpen && !isFavoritesOpen ? 'lg:row-span-2' : ''
            }`}
          >
            {isFavoritesOpen ? (
              <FavoritesPanel
                favoriteStations={favorites.favoriteStations}
                favoriteRoutes={favorites.favoriteRoutes}
                favoriteRoutePlans={favorites.favoriteRoutePlans}
                onSelectStation={enterStationMode}
                onSelectRoute={handleSelectRoute}
                onSelectRoutePlan={handleSelectFavoriteRoutePlan}
                onRemoveStation={favorites.removeFavoriteStation}
                onRemoveRoute={favorites.removeFavoriteRoute}
                onRemoveRoutePlan={favorites.removeFavoriteRoutePlan}
                onClose={() => setIsFavoritesOpen(false)}
              />
            ) : isRouteFinderOpen ? (
              <RouteFinderPanel
                initialOrigin={routeFinderSeed.origin}
                initialDestination={routeFinderSeed.destination}
                stationsCatalog={suggestionStations}
                userLocation={userLocation}
                onRequestUserLocation={handleRequestUserLocation}
                onSearchStations={searchStations}
                onPlanRoute={handlePlanRoute}
                selectedCandidateId={activeRoutePlan?.id || null}
                guiding={guiding}
                guidanceMessage={guidanceMessage}
                onToggleGuidance={toggleGuidance}
                onSelectCandidate={setActiveRoutePlan}
                favoriteRoutePlans={favorites.favoriteRoutePlans}
                isFavoriteRoutePlan={favorites.isFavoriteRoutePlan}
                onToggleFavoriteRoutePlan={favorites.toggleFavoriteRoutePlan}
                onClose={handleCloseRouteFinder}
              />
            ) : (
              <RouteSearchBar
                viewMode={viewMode}
                route={route}
                stations={stations}
                buses={buses}
                selectedStation={displayedStation}
                selectedStationId={selectedStation?.stationId || null}
                selectedStationSeq={selectedStation?.stationSeq ?? null}
                onSelectRoute={handleSelectRoute}
                onSelectStation={handleSelectStation}
                onBackToStation={handleBackToStation}
                onClearSelection={handleClearSelection}
                canReturnToStation={Boolean(originStation?.stationId)}
                dataStatus={bundleStatus}
                isLoadingRoute={isLoadingRoute}
                onOpenFavorites={() => setIsFavoritesOpen(true)}
                onOpenRouteFinder={() => handleOpenRouteFinder()}
                isStationFavorite={favorites.isFavoriteStation(selectedStation?.stationId)}
                isRouteFavorite={favorites.isFavoriteRoute(route?.routeId)}
                onToggleStationFavorite={() => favorites.toggleFavoriteStation(selectedStation)}
                onToggleRouteFavorite={() => favorites.toggleFavoriteRoute(route)}
              />
            )}
          </div>

          {/* 2. 카카오버스형 3단계 대화형 지도 + Wave 2 경로 오버레이 */}
          <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:row-span-3 lg:h-full">
            <div className="bus-map-frame lg:sticky lg:top-4 h-[380px] min-h-[360px] sm:h-[460px] lg:h-[clamp(460px,calc(100dvh-9.5rem),840px)]">
              <BundangMap
                mobility={mobility.map}
                theme={theme}
                selectedStation={displayedStation}
                viewMode={viewMode}
                nearbyStations={nearbyStations}
                route={viewMode === 'ROUTE' ? route : null}
                stations={viewMode === 'ROUTE' ? stations : []}
                polyline={viewMode === 'ROUTE' ? polyline : []}
                buses={viewMode === 'IDLE' ? [] : buses}
                selectedStationId={selectedStation?.stationId || null}
                selectedStationSeq={selectedStation?.stationSeq ?? null}
                onSelectStation={(st) =>
                  handleSelectStation(
                    st,
                    viewMode === 'ROUTE' && st.stationSeq != null ? 'route-stop' : 'map'
                  )
                }
                onViewportChange={handleViewportChange}
                signals={signals}
                incidents={incidents}
                dataStatus={bundleStatus}
                userLocation={userLocation}
                onUserLocationChange={handleUserLocationChange}
                activeRoutePlan={isRouteFinderOpen ? activeRoutePlan : null}
                isRouteFinderActive={isRouteFinderOpen}
                className="w-full h-full min-h-0"
              />
            </div>
          </div>

          {/* 3. IDLE 기본 메뉴 OR STATION/ROUTE 도착 패널 (경로 찾기 모드 활성 중에는 숨김) */}
          {(!isRouteFinderOpen || isFavoritesOpen) && (
            <div className="min-w-0 lg:col-start-2 lg:row-start-2">
              {viewMode === 'IDLE' ? (
                <IdleMenuPanel
                  watchEntries={Object.values(watchMap)}
                  onRemoveWatch={handleRemoveWatch}
                  onSelectWatchedStation={handleSelectWatchedStation}
                  nearbyStationCount={nearbyStations.length}
                />
              ) : (
                <StationArrivalPanel
                  viewMode={viewMode}
                  selectedStation={displayedStation}
                  selectedRoute={route}
                  routeGeometry={polyline}
                  selectedRouteId={route?.routeId || null}
                  arrivals={arrivals}
                  buses={buses}
                  signals={signals}
                  incidents={incidents}
                  dataStatus={panelStatus}
                  statusReason={panelReason}
                  lastUpdatedAt={lastUpdatedAt}
                  isRefreshing={isRefreshing}
                  onRefresh={handleRefresh}
                  onSelectRoute={handleSelectRoute}
                  onBackToStation={handleBackToStation}
                  onClearSelection={handleClearSelection}
                  canReturnToStation={Boolean(originStation?.stationId)}
                  watchMap={watchMap}
                  onToggleWatch={handleToggleWatch}
                  autoRefreshIntervalSec={15}
                />
              )}
            </div>
          )}

          {/* 4. 접을 수 있는 4단계 대화형 AI 교통 비서 패널 */}
          <div className="min-w-0 lg:col-start-2 lg:row-start-3">
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setIsAgentExpanded((prev) => !prev)}
                aria-expanded={isAgentExpanded}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Bot className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-bold text-slate-800">
                    AI 교통 비서<span className="bus-agent-note"> · 경로·택시비·실시간 안내</span>
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                    4단계 활성
                  </span>
                </div>
                {isAgentExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                )}
              </button>

              {isAgentExpanded && (
                <div className="border-t border-slate-100">
                  <AiAssistantPanel
                    selectedStation={displayedStation}
                    route={route}
                    arrivals={arrivalsStatus === DATA_STATUS.LIVE ? arrivals : []}
                    routeCandidates={routeCandidates}
                    activeRoutePlan={activeRoutePlan}
                    userLocation={userLocation}
                    mapCenter={mapCenter}
                    onAskAssistant={askAiTrafficAssistant}
                    onExecuteAction={handleExecuteAiAction}
                    className="border-0 shadow-none rounded-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <SpeedometerPopup mobility={mobility} />

      {/* 하단 푸터 */}
      {activeTab !== 'feedback' && <footer className="bg-white border-t border-slate-200/80 px-4 pt-4 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] text-center text-xs text-slate-500">
        분당 버스 알리미 {versionLabel} · 성남 17개 운수사
        <span className="block mt-1">교차로 위치 © <a href="https://www.openstreetmap.org/copyright" className="underline">OpenStreetMap 기여자</a> · OpenFreeMap</span>
      </footer>}
    </div>
  );
}
