import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bus, MapPin, RefreshCw } from 'lucide-react';
import { BundangMap } from './components/map/index.js';
import { RouteSearchBar, StationArrivalPanel } from './components/bus/index.js';
import { AgentPlaceholderPanel } from './components/agent/index.js';
import {
  DATA_STATUS,
  DEFAULT_ROUTE_ID,
  getStatusMeta,
  loadRouteLocations,
  loadRouteOverview,
  loadStationArrivals,
  pickDefaultStation,
  resolveBundleStatus,
} from './services/index.js';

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
    error?.message === 'UNMOUNTED'
  );
}

export default function App() {
  const [route, setRoute] = useState(null);
  const [stations, setStations] = useState([]);
  const [polyline, setPolyline] = useState([]);
  const [buses, setBuses] = useState([]);
  const [selectedStation, setSelectedStation] = useState(null);
  const [arrivals, setArrivals] = useState([]);

  // Stage 2~3 expansion slots (signals / incidents overlays & ETA engine inputs)
  const [signals] = useState([]);
  const [incidents] = useState([]);

  const [overviewStatus, setOverviewStatus] = useState(DATA_STATUS.LOADING);
  const [overviewReason, setOverviewReason] = useState(null);
  const [locationsStatus, setLocationsStatus] = useState(DATA_STATUS.LOADING);
  const [locationsReason, setLocationsReason] = useState(null);
  const [arrivalsStatus, setArrivalsStatus] = useState(DATA_STATUS.LOADING);
  const [arrivalsReason, setArrivalsReason] = useState(null);

  const [isLoadingRoute, setIsLoadingRoute] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const routeSeqRef = useRef(0);
  const locationSeqRef = useRef(0);
  const arrivalSeqRef = useRef(0);
  const routeAbortRef = useRef(null);
  const locationAbortRef = useRef(null);
  const arrivalAbortRef = useRef(null);
  const refreshInFlightRef = useRef(false);

  const activeRouteIdRef = useRef(DEFAULT_ROUTE_ID);
  const selectedStationRef = useRef(null);

  activeRouteIdRef.current = route?.routeId || DEFAULT_ROUTE_ID;
  selectedStationRef.current = selectedStation;

  const fetchArrivalsForStation = useCallback(async (station, targetRouteId) => {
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
    setArrivalsStatus((prev) => (prev === DATA_STATUS.LOADING ? prev : DATA_STATUS.LOADING));

    try {
      const result = await loadStationArrivals(
        {
          stationId: station.stationId,
          routeId: targetRouteId,
          stationName: station.stationName,
          mobileNo: station.mobileNo,
        },
        { signal: controller.signal }
      );

      if (seq !== arrivalSeqRef.current || controller.signal.aborted) return;

      setArrivals(result.arrivals);
      setArrivalsStatus(result.status);
      setArrivalsReason(result.reason);
      setLastUpdatedAt(result.fetchedAt || new Date().toISOString());
    } catch (error) {
      if (isAbortError(error)) return;
    } finally {
      if (seq === arrivalSeqRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  const loadRouteBundle = useCallback(
    async (targetRouteId = DEFAULT_ROUTE_ID) => {
      const normalizedId = String(targetRouteId || DEFAULT_ROUTE_ID).trim();

      if (routeAbortRef.current) {
        routeAbortRef.current.abort(new Error('ROUTE_CHANGED'));
      }
      if (locationAbortRef.current) {
        locationAbortRef.current.abort(new Error('ROUTE_CHANGED'));
      }
      if (arrivalAbortRef.current) {
        arrivalAbortRef.current.abort(new Error('ROUTE_CHANGED'));
      }

      const controller = new AbortController();
      routeAbortRef.current = controller;
      locationAbortRef.current = controller;
      const routeSeq = ++routeSeqRef.current;
      const locationSeq = ++locationSeqRef.current;
      arrivalSeqRef.current += 1;

      setIsLoadingRoute(true);
      setIsRefreshing(true);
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
        const resolvedStations = overviewRes.stations || [];
        const defaultStation =
          overviewRes.defaultStation || pickDefaultStation(resolvedStations);

        activeRouteIdRef.current = resolvedRouteId;
        selectedStationRef.current = defaultStation;

        setRoute(resolvedRoute);
        setStations(resolvedStations);
        setPolyline(overviewRes.polyline || []);
        setOverviewStatus(overviewRes.status);
        setOverviewReason(overviewRes.reason);

        if (locationSeq === locationSeqRef.current) {
          setBuses(locationsRes.buses || []);
          setLocationsStatus(locationsRes.status);
          setLocationsReason(locationsRes.reason);
        }

        setSelectedStation(defaultStation);
        setLastUpdatedAt(locationsRes.fetchedAt || overviewRes.fetchedAt || new Date().toISOString());
        setIsLoadingRoute(false);

        if (defaultStation?.stationId) {
          await fetchArrivalsForStation(defaultStation, resolvedRouteId);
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

  useEffect(() => {
    loadRouteBundle(DEFAULT_ROUTE_ID);

    return () => {
      routeAbortRef.current?.abort(new Error('UNMOUNTED'));
      locationAbortRef.current?.abort(new Error('UNMOUNTED'));
      arrivalAbortRef.current?.abort(new Error('UNMOUNTED'));
    };
  }, [loadRouteBundle]);

  const handleSelectRoute = useCallback(
    (nextRouteId) => {
      if (!nextRouteId) return;
      loadRouteBundle(nextRouteId);
    },
    [loadRouteBundle]
  );

  const handleSelectStation = useCallback(
    (station) => {
      if (!station?.stationId) return;
      setSelectedStation(station);
      selectedStationRef.current = station;
      fetchArrivalsForStation(station, activeRouteIdRef.current);
    },
    [fetchArrivalsForStation]
  );

  const handleRefresh = useCallback(async () => {
    if (refreshInFlightRef.current || isLoadingRoute) return;

    const currentRouteId = activeRouteIdRef.current;
    const currentStation = selectedStationRef.current;
    if (!currentRouteId) return;

    refreshInFlightRef.current = true;
    setIsRefreshing(true);

    const routeSeqAtStart = routeSeqRef.current;
    const locationSeqAtStart = ++locationSeqRef.current;
    const arrivalSeqAtStart = ++arrivalSeqRef.current;

    if (locationAbortRef.current && locationAbortRef.current !== routeAbortRef.current) {
      locationAbortRef.current.abort(new Error('MANUAL_REFRESH'));
    }
    if (arrivalAbortRef.current) {
      arrivalAbortRef.current.abort(new Error('MANUAL_REFRESH'));
    }
    const locController = new AbortController();
    const arrController = new AbortController();
    locationAbortRef.current = locController;
    arrivalAbortRef.current = arrController;

    try {
      const locationPromise = loadRouteLocations(currentRouteId, {
        signal: locController.signal,
      }).catch((err) => {
        if (isAbortError(err)) return null;
        throw err;
      });
      const arrivalPromise = currentStation?.stationId
        ? loadStationArrivals(
            {
              stationId: currentStation.stationId,
              routeId: currentRouteId,
              stationName: currentStation.stationName,
              mobileNo: currentStation.mobileNo,
            },
            { signal: arrController.signal }
          ).catch((err) => {
            if (isAbortError(err)) return null;
            throw err;
          })
        : Promise.resolve(null);

      const [locationsRes, arrivalsRes] = await Promise.all([
        locationPromise,
        arrivalPromise,
      ]);

      if (
        locationsRes &&
        !locController.signal.aborted &&
        routeSeqAtStart === routeSeqRef.current &&
        locationSeqAtStart === locationSeqRef.current
      ) {
        setBuses(locationsRes.buses || []);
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
      }

      if (locationsRes || arrivalsRes) {
        setLastUpdatedAt(
          arrivalsRes?.fetchedAt || locationsRes?.fetchedAt || new Date().toISOString()
        );
      }
    } catch (error) {
      if (isAbortError(error)) return;
    } finally {
      refreshInFlightRef.current = false;
      if (arrivalSeqAtStart === arrivalSeqRef.current) {
        setIsRefreshing(false);
      }
    }
  }, [isLoadingRoute]);

  const bundleStatus = useMemo(
    () =>
      resolveBundleStatus({
        overviewStatus,
        locationsStatus,
        arrivalsStatus,
      }),
    [overviewStatus, locationsStatus, arrivalsStatus]
  );

  const bundleMeta = useMemo(
    () =>
      getStatusMeta(
        bundleStatus,
        overviewReason || locationsReason || arrivalsReason || null
      ),
    [bundleStatus, overviewReason, locationsReason, arrivalsReason]
  );

  const panelStatus =
    overviewStatus === DATA_STATUS.FALLBACK ? DATA_STATUS.FALLBACK : arrivalsStatus;
  const panelReason =
    overviewStatus === DATA_STATUS.FALLBACK ? overviewReason : arrivalsReason;

  const headerBadgeCls =
    HEADER_BADGE_CLASSES[bundleMeta.badgeTone] || HEADER_BADGE_CLASSES.slate;
  const headerDotCls =
    HEADER_DOT_CLASSES[bundleMeta.badgeTone] || HEADER_DOT_CLASSES.slate;

  return (
    <div className="min-h-dvh bg-slate-100 text-slate-900 flex flex-col">
      {/* 상단 앱 헤더 */}
      <header className="bg-emerald-700 text-white shadow-sm border-b border-emerald-800/40">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/15 flex items-center justify-center shrink-0">
              <Bus className="w-5 h-5 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
                  분당 버스 알리미
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${headerBadgeCls}`}
                  title={bundleMeta.description}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${headerDotCls}`} aria-hidden="true" />
                  {bundleMeta.label}
                </span>
              </div>
              <p className="text-xs text-emerald-100/90 truncate mt-0.5">
                성남·분당 실시간 노선·도착 대시보드
              </p>
            </div>
          </div>

          {/* 선택 노선/정류소 요약 및 수동 새로고침 */}
          <div className="flex items-center gap-2 sm:gap-3 ml-auto">
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-800/60 border border-emerald-500/30 text-xs">
              <span className="font-bold text-white px-2 py-0.5 rounded-md bg-emerald-600">
                {route?.routeName || '380'}번
              </span>
              <MapPin className="w-3.5 h-3.5 text-emerald-200 shrink-0" aria-hidden="true" />
              <span className="font-medium text-emerald-50 max-w-[180px] truncate">
                {selectedStation?.stationName || '정류소 선택 중'}
              </span>
              {selectedStation?.mobileNo && (
                <span className="font-mono text-[11px] text-emerald-200">
                  ({selectedStation.mobileNo})
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing || isLoadingRoute}
              aria-label="전체 실시간 위치 및 도착 정보 새로고침"
              className="h-9 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 disabled:opacity-55 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>새로고침</span>
            </button>
          </div>
        </div>
      </header>

      {/* 반응형 대시보드 본문 (모바일: 검색→지도→도착→AI / PC: 좌측 지도 + 우측 3단 패널) */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4 sm:py-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_auto_1fr] gap-4 lg:gap-5 items-start">
          {/* 1. 노선 검색 & 정류소 빠른 선택 (모바일 1번, PC 우측 상단) */}
          <div className="lg:col-start-8 lg:col-span-5 lg:row-start-1">
            <RouteSearchBar
              route={route}
              stations={stations}
              buses={buses}
              selectedStationId={selectedStation?.stationId || null}
              onSelectRoute={handleSelectRoute}
              onSelectStation={handleSelectStation}
              dataStatus={bundleStatus}
              isLoadingRoute={isLoadingRoute}
            />
          </div>

          {/* 2. 대화형 분당 지도 (모바일 2번 min-h-[360px], PC 좌측 스티키) */}
          <div className="lg:col-start-1 lg:col-span-7 lg:row-start-1 lg:row-span-3 lg:h-full">
            <div className="lg:sticky lg:top-4 h-[380px] min-h-[360px] sm:h-[460px] lg:h-[calc(100dvh-7.5rem)] lg:min-h-[580px] lg:max-h-[840px]">
              <BundangMap
                route={route}
                stations={stations}
                polyline={polyline}
                buses={buses}
                selectedStationId={selectedStation?.stationId || null}
                onSelectStation={handleSelectStation}
                signals={signals}
                incidents={incidents}
                dataStatus={bundleStatus}
                className="w-full h-full min-h-[360px]"
              />
            </div>
          </div>

          {/* 3. 선택 정류소 실시간 도착 카드 & 15초 자동 갱신 (모바일 3번, PC 우측 중단) */}
          <div className="lg:col-start-8 lg:col-span-5 lg:row-start-2">
            <StationArrivalPanel
              selectedStation={selectedStation}
              selectedRouteId={route?.routeId || DEFAULT_ROUTE_ID}
              arrivals={arrivals}
              signals={signals}
              incidents={incidents}
              dataStatus={panelStatus}
              statusReason={panelReason}
              lastUpdatedAt={lastUpdatedAt}
              isRefreshing={isRefreshing}
              onRefresh={handleRefresh}
              onSelectRoute={handleSelectRoute}
              autoRefreshIntervalSec={15}
            />
          </div>

          {/* 4. 4단계 AI 교통 비서 예약 패널 (모바일 4번, PC 우측 하단) */}
          <div className="lg:col-start-8 lg:col-span-5 lg:row-start-3">
            <AgentPlaceholderPanel
              selectedStation={selectedStation}
              route={route}
              arrivals={arrivals}
            />
          </div>
        </div>
      </main>

      {/* 하단 푸터 */}
      <footer className="bg-white border-t border-slate-200/80 px-4 py-3 text-center text-[11px] text-slate-400 safe-bottom">
        동아리 최종 프로젝트 · 분당 버스 알리미 (GBIS 서버리스 프록시 · MapLibre GL JS · 순수 계산 엔진)
      </footer>
    </div>
  );
}
