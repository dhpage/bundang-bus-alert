import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  CarTaxiFront,
  Clock,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Moon,
  Route as RouteIcon,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  ROUTE_SORT_OPTIONS,
  sortRouteCandidates,
} from '../../engine/routeFinder.js';
import { TAXI_FARE_DISCLAIMER_KO } from '../../engine/taxiFare.js';
import { formatRouteTime, NO_RUNNING_BUS_KO, SCHEDULE_UNAVAILABLE_KO } from '../../engine/routeTime.js';
import { getSearchSuggestionChips, parseSearchQuery } from '../../engine/search.js';
import { useRouteFavorites, buildRoutePlanId } from '../../hooks/useRouteFavorites.js';
import { isNonStopStation, searchStations } from '../../services/gbisApi.js';
import { planTransitRoute } from '../../services/routeFinderApi.js';
import { AIRPORT_NOTICE, RESTRICTED_NOTICE, isAirportQuery, isAirportStation, isBlockedTrip } from '../../services/transitPolicy.js';
import { formatStationDirection, getBusTypeTheme } from '../bus/busTheme.jsx';

const SORT_TABS = [
  { id: ROUTE_SORT_OPTIONS.FASTEST, label: '최단 시간' },
  { id: ROUTE_SORT_OPTIONS.MIN_TRANSFER, label: '최소 환승' },
  { id: ROUTE_SORT_OPTIONS.LOWEST_FARE, label: '최저 요금' },
];

const QUICK_SAMPLE_PAIRS = [
  { label: '야탑역 → 판교역', origin: '야탑역', destination: '판교역' },
  { label: '서현역 → 미금역', origin: '서현역', destination: '미금역' },
  { label: '야탑역 → 정자역', origin: '야탑역', destination: '정자역' },
];

function formatDurationMin(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return '1분 미만';
  const mins = Math.max(1, Math.round(num / 60));
  return `${mins}분`;
}

function formatWaitLabel(waitSec, isRealtimeWait, waitSource) {
  const num = Number(waitSec);
  if (!Number.isFinite(num)) return '';
  const source = isRealtimeWait ? '실시간' : waitSource === 'TIMETABLE' ? '시간표 기준' : '예상';
  if (num <= 0) return `${source} 곧 승차`;
  const mins = Math.max(1, Math.round(num / 60));
  return `${source} 대기 약 ${mins}분`;
}

function mergeStationCandidates(...lists) {
  const seen = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const st of list) {
      if (!st?.stationId || isAirportStation(st) || isNonStopStation(st)) continue;
      const key = String(st.stationId);
      if (!seen.has(key)) {
        seen.set(key, st);
      }
    }
  }
  return Array.from(seen.values());
}

function EndpointPicker({
  role,
  label,
  ariaLabel,
  placeholder,
  value,
  query,
  onQueryChange,
  onSelectEndpoint,
  onClearEndpoint,
  stationsCatalog,
  onSearchStations,
  extraAction = null,
}) {
  const [results, setResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);
  const lookup = useRef(null);
  const blocked = isAirportQuery(query) || isAirportStation(value);
  useEffect(() => () => lookup.current?.abort(), []);
  useEffect(() => {
    if (lookup.current?.query !== query.trim() || value) {
      lookup.current?.abort();
      setIsOpen(false);
    }
  }, [query, value]);

  const allLocalStations = useMemo(
    () => mergeStationCandidates(stationsCatalog),
    [stationsCatalog]
  );

  const suggestions = useMemo(() => {
    const trimmed = query.trim();
    if (blocked || trimmed.length < 2 || (value && value.stationName === trimmed)) return [];
    return getSearchSuggestionChips(trimmed, allLocalStations, 3);
  }, [query, value, allLocalStations, blocked]);

  useEffect(() => {
    function onOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const executeLookup = useCallback(
    async (rawText) => {
      const trimmed = String(rawText || '').trim();
      lookup.current?.abort();
      if (!trimmed || isAirportQuery(trimmed)) {
        setResults([]);
        setIsOpen(false);
        return;
      }
      const parsed = parseSearchQuery(trimmed);
      const searchKeyword = parsed.place || trimmed;
      const controller = new AbortController();
      controller.query = trimmed;
      lookup.current = controller;
      setIsSearching(true);
      setLookupFailed(false);
      setIsOpen(true);

      try {
        let remoteStations = [];
        let failed = false;
        try {
          const fetcher = onSearchStations || searchStations;
          const res = await fetcher(searchKeyword, { signal: controller.signal, directions: 'results' });
          if (res?.isFallback) failed = true;
          remoteStations = res?.isFallback ? [] : Array.isArray(res?.stations)
            ? res.stations
            : Array.isArray(res)
              ? res
              : [];
        } catch {
          failed = true;
          remoteStations = [];
        }

        if (controller.signal.aborted) return;
        setLookupFailed(failed);
        const combined = mergeStationCandidates(remoteStations);
        setResults(combined.slice(0, 10));
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    },
    [onSearchStations]
  );

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
          <span
            className={`w-2 h-2 rounded-full ${
              role === 'origin' ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
        {extraAction}
      </div>

      <div className="relative flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              const nextVal = e.target.value;
              onQueryChange(nextVal);
              if (nextVal.trim().length >= 1) {
                executeLookup(nextVal);
              } else {
                setResults([]);
                setIsOpen(false);
              }
            }}
            onFocus={() => {
              if (query.trim().length >= 1 && (!value || value.stationName !== query.trim())) {
                executeLookup(query);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                executeLookup(query);
              } else if (e.key === 'Escape') {
                setIsOpen(false);
              }
            }}
            placeholder={placeholder}
            aria-label={ariaLabel}
            className="w-full h-10 pl-8 pr-8 rounded-xl border border-slate-200 bg-slate-50/70 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                onClearEndpoint();
                setResults([]);
                setIsOpen(false);
              }}
              aria-label={`${label} 입력 지우기`}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {suggestions.length > 0 && (
        <div aria-label={`${label} 검색어 추천`} className="flex flex-wrap gap-1.5">
          {suggestions.map(({ label: suggestionLabel, tone }) => (
            <button
              key={`${tone}-${suggestionLabel}`}
              type="button"
              data-suggestion-tone={tone}
              onClick={() => {
                onQueryChange(suggestionLabel);
                executeLookup(suggestionLabel);
              }}
              className={`text-[11px] font-semibold rounded-lg px-2 py-1 transition cursor-pointer ${
                tone === 'exact'
                  ? 'text-slate-600 bg-slate-100 border border-slate-300 hover:bg-slate-200'
                  : 'text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              {suggestionLabel}
            </button>
          ))}
        </div>
      )}

      {blocked && <p role="alert" className="text-xs font-medium text-[var(--warn)]">{AIRPORT_NOTICE}</p>}
      {!blocked && isOpen && (
        <div
          role="region"
          aria-label={`${label} 정류장 검색 결과`}
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 bg-white rounded-xl border border-slate-200 shadow-xl max-h-60 overflow-y-auto"
        >
          {isSearching ? (
            <div className="py-4 px-3 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" aria-hidden="true" />
              <span>정류장을 찾는 중...</span>
            </div>
          ) : results.length === 0 ? (
            <p className="py-4 px-3 text-center text-xs text-slate-500">
              {lookupFailed ? '실제 정류장 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.' : '일치하는 성남시 정류장을 찾지 못했습니다.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {results.map((station) => (
                <li key={`${role}-${station.stationId}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectEndpoint(station);
                      setIsOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 flex items-start gap-2 hover:bg-emerald-50/70 transition cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 break-words">
                        {station.stationName}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {formatStationDirection(station)}
                        {station.mobileNo ? ` · ${station.mobileNo}` : ''}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function RouteFinderPanel({
  initialOrigin = null,
  initialDestination = null,
  stationsCatalog = [],
  userLocation = null,
  onRequestUserLocation,
  onSearchStations,
  onPlanRoute,
  selectedCandidateId = null,
  onStartNavigation,
  onSelectCandidate,
  favoriteRoutePlans: externalFavoriteRoutePlans = null,
  isFavoriteRoutePlan: externalIsFavoriteRoutePlan = null,
  onToggleFavoriteRoutePlan = null,
  onClose,
  className = '',
}) {
  const localFavorites = useRouteFavorites();
  const favoriteRoutePlans = externalFavoriteRoutePlans ?? localFavorites.favoriteRoutePlans;
  const isFavoritePlan = externalIsFavoriteRoutePlan ?? localFavorites.isFavoriteRoutePlan;
  const toggleFavoritePlan = onToggleFavoriteRoutePlan ?? localFavorites.toggleFavoriteRoutePlan;

  const [origin, setOrigin] = useState(initialOrigin);
  const [destination, setDestination] = useState(initialDestination);
  const [originQuery, setOriginQuery] = useState(
    initialOrigin?.stationName || initialOrigin?.name || ''
  );
  const [destQuery, setDestQuery] = useState(
    initialDestination?.stationName || initialDestination?.name || ''
  );

  const [sortBy, setSortBy] = useState(ROUTE_SORT_OPTIONS.FASTEST);
  const [timeMode, setTimeMode] = useState('NOW');
  const [specifiedTime, setSpecifiedTime] = useState('');
  const [fareChoice, setPassengerType] = useState(null);
  const passengerType = fareChoice || 'ADULT';
  const [candidates, setCandidates] = useState([]);
  const [internalSelectedId, setInternalSelectedId] = useState(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [planError, setPlanError] = useState(false);
  const [planDetails, setPlanDetails] = useState(null);

  const pendingPlan = useRef(null);
  const pendingPair = useRef(null);
  useEffect(() => () => pendingPair.current?.abort(), [originQuery, destQuery]);
  const activeSelectedId = selectedCandidateId ?? internalSelectedId;

  useEffect(() => {
    if (initialOrigin) {
      setOrigin(initialOrigin);
      setOriginQuery(initialOrigin.stationName || initialOrigin.name || '');
    }
  }, [initialOrigin]);

  useEffect(() => {
    if (initialDestination) {
      setDestination(initialDestination);
      setDestQuery(initialDestination.stationName || initialDestination.name || '');
    }
  }, [initialDestination]);

  const runPlanSearch = useCallback(
    async (nextOrigin, nextDestination, nextSortBy = sortBy) => {
      pendingPlan.current?.abort();
      if (!nextOrigin || !nextDestination || [nextOrigin, nextDestination].some(endpoint =>
        isAirportStation(endpoint) || isAirportQuery(endpoint.stationName || endpoint.name))) {
        onSelectCandidate?.(null);
        setIsPlanning(false);
        setPlanDetails(null);
        setCandidates([]);
        return;
      }
      const controller = new AbortController();
      pendingPlan.current = controller;
      setIsPlanning(true);
      setStatusMessage(null);
      setPlanError(false);

      try {
        const request = onPlanRoute || planTransitRoute;
        let res;
        try {
          res = await request({
            signal: controller.signal,
            origin: nextOrigin,
            destination: nextDestination,
            sortBy: nextSortBy,
            departAt: timeMode === 'SPECIFIED' ? `${specifiedTime}+09:00` : null,
          });
        } catch {
          res = { ok: false };
        }
        const details = res?.data || res;
        const failed = res?.ok === false || Boolean(details?.isFallback);
        const rawList = failed ? [] : Array.isArray(details?.candidates) ? details.candidates : Array.isArray(res) ? res : [];

        if (controller.signal.aborted) return;
        const sorted = sortRouteCandidates(rawList.filter(trip => !isBlockedTrip(trip)), nextSortBy);
        if (failed && [AIRPORT_NOTICE, RESTRICTED_NOTICE].includes(res.reason)) setStatusMessage(res.reason);
        setCandidates(sorted);
        setPlanError(failed);
        setPlanDetails(failed ? null : details);

        if (sorted.length > 0) {
          setInternalSelectedId(sorted[0].id);
          onSelectCandidate?.(sorted[0]);
        } else {
          setInternalSelectedId(null);
          onSelectCandidate?.(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsPlanning(false);
        }
      }
    },
    [onPlanRoute, onSelectCandidate, sortBy, specifiedTime, timeMode]
  );

  useEffect(() => {
    if (origin && destination && (timeMode === 'NOW' || specifiedTime)) {
      runPlanSearch(origin, destination, sortBy);
    } else {
      onSelectCandidate?.(null);
      setCandidates([]);
      setPlanDetails(null);
      setIsPlanning(false);
    }
    return () => pendingPlan.current?.abort();
  }, [origin, destination, runPlanSearch, sortBy, onSelectCandidate, specifiedTime, timeMode]);

  const sortedCandidates = useMemo(
    () => sortRouteCandidates(candidates, sortBy),
    [candidates, sortBy]
  );

  const handleSelectOrigin = (station) => {
    setOrigin(station);
    setOriginQuery(station.stationName || station.name || '');
  };

  const handleSelectDestination = (station) => {
    setDestination(station);
    setDestQuery(station.stationName || station.name || '');
  };

  const handleSwapEndpoints = () => {
    const prevOrigin = origin;
    const prevDest = destination;
    const prevOriginText = originQuery;
    const prevDestText = destQuery;

    setOrigin(prevDest);
    setDestination(prevOrigin);
    setOriginQuery(prevDestText);
    setDestQuery(prevOriginText);
  };

  const applyMyLocationAsOrigin = (loc) => {
    const lat = Number(loc?.lat);
    const lng = Number(loc?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) {
      return false;
    }
    const endpoint = {
      stationId: null,
      stationName: '내 위치',
      name: '내 위치',
      position: { lat, lng },
    };
    setOrigin(endpoint);
    setOriginQuery('내 위치');
    setStatusMessage('현재 위치를 출발지로 설정했습니다.');
    return true;
  };

  const handleUseMyLocation = async () => {
    if (applyMyLocationAsOrigin(userLocation)) return;

    setIsLocating(true);
    setStatusMessage(null);
    try {
      if (typeof onRequestUserLocation === 'function') {
        const nextLoc = await onRequestUserLocation();
        if (applyMyLocationAsOrigin(nextLoc)) return;
      }

      if (typeof navigator !== 'undefined' && navigator.geolocation?.getCurrentPosition) {
        const position = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 5000,
            maximumAge: 15000,
          });
        });
        const coords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        if (applyMyLocationAsOrigin(coords)) return;
      }
      setStatusMessage('위치 권한이 없거나 GPS를 확인할 수 없어 출발지를 직접 선택해 주세요.');
    } catch {
      setStatusMessage('위치 정보를 가져오지 못했습니다. 정류장 이름을 검색해 선택해 주세요.');
    } finally {
      setIsLocating(false);
    }
  };

  const canBookmarkCurrent = Boolean(origin && destination);
  const currentPlanId = canBookmarkCurrent ? buildRoutePlanId(origin, destination) : '';
  const isCurrentFavorite = canBookmarkCurrent && isFavoritePlan(currentPlanId || { origin, destination });

  const handleToggleBookmark = () => {
    if (!canBookmarkCurrent) return;
    toggleFavoritePlan({
      id: currentPlanId,
      origin,
      destination,
      sortBy,
      passengerType,
    });
  };

  const handleQuickSample = async (sample) => {
    setStatusMessage(null);
    pendingPair.current?.abort();
    const controller = new AbortController();
    pendingPair.current = controller;
    try {
      const fetcher = onSearchStations || searchStations;
      const [originRes, destinationRes] = await Promise.all([sample.origin, sample.destination].map(
        query => fetcher(query, { signal: controller.signal })));
      if (controller.signal.aborted) return;
      const originList = originRes?.isFallback ? [] : Array.isArray(originRes) ? originRes : originRes?.stations || [];
      const destinationList = destinationRes?.isFallback ? [] : Array.isArray(destinationRes) ? destinationRes : destinationRes?.stations || [];
      const o = mergeStationCandidates(originList)[0];
      const d = mergeStationCandidates(destinationList)[0];
      if (!o || !d) throw new Error('정류장 검증 실패');
      setOrigin(o);
      setOriginQuery(o.stationName);
      setDestination(d);
      setDestQuery(d.stationName);
    } catch {
      if (!controller.signal.aborted) setStatusMessage('실제 정류장 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  const handleSelectFavoriteChip = (plan) => {
    if (!plan?.origin || !plan?.destination) return;
    setOrigin(plan.origin);
    setOriginQuery(plan.origin.stationName || plan.origin.name || '');
    setDestination(plan.destination);
    setDestQuery(plan.destination.stationName || plan.destination.name || '');
    if (plan.sortBy) setSortBy(plan.sortBy);
    if (plan.passengerType) setPassengerType(plan.passengerType);
  };

  return (
    <section
      aria-label="경로 찾기 및 택시비 비교"
      className={`bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3.5 sm:p-4 space-y-3.5 ${className}`}
    >
      {/* 상단 헤더 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <RouteIcon className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">대중교통 경로 찾기</h2>
            <p className="text-[11px] text-slate-500">
              직통 · 1회 환승 경로 및 예상 택시비 비교
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleBookmark}
            disabled={!canBookmarkCurrent}
            aria-label="현재 경로 즐겨찾기"
            aria-pressed={isCurrentFavorite}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              isCurrentFavorite
                ? 'bg-amber-100 border-amber-300 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 ${isCurrentFavorite ? 'fill-amber-500 text-amber-600' : ''}`}
              aria-hidden="true"
            />
            <span>{isCurrentFavorite ? '저장됨' : '경로 저장'}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="경로 찾기 닫기"
              className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200/80 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>일반 검색</span>
            </button>
          )}
        </div>
      </div>

      {/* 출발지 / 스왑 / 도착지 입력 영역 */}
      <div className="rounded-2xl bg-slate-50/70 border border-slate-200/80 p-3 space-y-2.5">
        <EndpointPicker
          role="origin"
          label="출발지"
          ariaLabel="출발지 정류장 또는 장소 검색"
          placeholder="출발 정류장 또는 장소 검색"
          value={origin}
          query={originQuery}
          onQueryChange={(next) => {
            setOriginQuery(next);
            setOrigin(null);
          }}
          onSelectEndpoint={handleSelectOrigin}
          onClearEndpoint={() => {
            setOrigin(null);
            setOriginQuery('');
            setCandidates([]);
          }}
          stationsCatalog={stationsCatalog}
          onSearchStations={onSearchStations}
          extraAction={
            <button
              type="button"
              onClick={handleUseMyLocation}
              disabled={isLocating}
              aria-label="내 위치를 출발지로 설정"
              className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 px-2 py-1 text-[11px] font-semibold text-emerald-700 transition cursor-pointer"
            >
              {isLocating ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <LocateFixed className="w-3 h-3" aria-hidden="true" />
              )}
              <span>내 위치</span>
            </button>
          }
        />

        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={handleSwapEndpoints}
            aria-label="출발지와 도착지 바꾸기"
            className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 hover:bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600 shadow-xs transition cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            <span>출발 ↔ 도착 바꾸기</span>
          </button>
        </div>

        <EndpointPicker
          role="destination"
          label="도착지"
          ariaLabel="도착지 정류장 또는 장소 검색"
          placeholder="도착 정류장 또는 장소 검색"
          value={destination}
          query={destQuery}
          onQueryChange={(next) => {
            setDestQuery(next);
            setDestination(null);
          }}
          onSelectEndpoint={handleSelectDestination}
          onClearEndpoint={() => {
            setDestination(null);
            setDestQuery('');
            setCandidates([]);
          }}
          stationsCatalog={stationsCatalog}
          onSearchStations={onSearchStations}
        />
      </div>

      {statusMessage && (
        <p role="status" className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          {statusMessage}
        </p>
      )}

      {/* 저장된 즐겨찾기 경로 원클릭 칩 */}
      {favoriteRoutePlans.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1">
            <Star className="w-3 h-3 text-amber-500 fill-amber-400" aria-hidden="true" />
            <span>저장한 경로</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {favoriteRoutePlans.map((plan) => (
              <button
                key={plan.id}
                type="button"
                onClick={() => handleSelectFavoriteChip(plan)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  currentPlanId === plan.id
                    ? 'bg-amber-100 border-amber-300 text-amber-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="max-w-[95px] truncate">{plan.origin?.stationName}</span>
                <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                <span className="max-w-[95px] truncate">{plan.destination?.stationName}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {(!origin || !destination) && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-500">분당 주요 구간 바로 찾기</p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_SAMPLE_PAIRS.map((sample) => (
              <button key={sample.label} type="button" onClick={() => handleQuickSample(sample)} className="rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer">{sample.label}</button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="출발 시각 기준" className="inline-flex rounded-xl bg-slate-100 p-0.5">
          {[['NOW', '현재 시각'], ['SPECIFIED', '시간 지정']].map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={timeMode === mode} onClick={() => setTimeMode(mode)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold ${timeMode === mode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}>
              {label}
            </button>
          ))}
        </div>
        {timeMode === 'SPECIFIED' && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            한국 시간
            <input type="datetime-local" aria-label="출발 시각 (한국 시간)" value={specifiedTime}
              onChange={(event) => setSpecifiedTime(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900" />
          </label>
        )}
      </div>

      {/* 정렬 탭 & 성인/청소년 요금 토글 */}
      <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-slate-100">
        <div role="tablist" aria-label="경로 정렬 기준" className="inline-flex rounded-xl bg-slate-100 p-0.5">
          {SORT_TABS.map((tab) => {
            const active = sortBy === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSortBy(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div role="group" aria-label="버스 요금 기준" className="inline-flex rounded-xl bg-slate-100 p-0.5">
          {[
            { id: 'ADULT', label: '성인' },
            { id: 'YOUTH', label: '청소년' },
          ].map((item) => {
            const active = passengerType === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setPassengerType(item.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {selectedCandidateId && sortedCandidates.some(c => c.id === selectedCandidateId) && !isPlanning && onStartNavigation && (
        <button type="button" onClick={() => onStartNavigation(sortedCandidates.find(c => c.id === selectedCandidateId), fareChoice?.toLowerCase())}
          className="w-full rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white py-2.5 px-3 text-sm font-bold cursor-pointer">
          선택한 경로 안내 시작
        </button>
      )}


      {/* 결과 영역 */}
      {isPlanning ? (
        <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" aria-hidden="true" />
          <span>최적 버스 경로와 택시비 비교를 계산하고 있습니다...</span>
        </div>
      ) : origin && destination && timeMode === 'SPECIFIED' && !specifiedTime ? (
        <p role="status" className="text-xs text-slate-600">출발 날짜와 시각을 선택해 주세요.</p>
      ) : origin && destination && sortedCandidates.length === 0 ? (
        <div data-service-status={planDetails?.serviceStatus || undefined} role="status"
          className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 text-center space-y-1">
          <p className="text-xs font-semibold text-slate-700">
            {planDetails?.serviceStatus === 'OUT_OF_SERVICE' ? NO_RUNNING_BUS_KO
              : planDetails?.serviceStatus === 'SCHEDULE_UNAVAILABLE' ? SCHEDULE_UNAVAILABLE_KO
                : planError ? '실제 버스 경로를 검증할 수 없습니다. 잠시 후 다시 시도해 주세요.'
                  : '선택한 출발지와 도착지를 잇는 직통·1회 환승 경로를 찾지 못했습니다.'}
          </p>
          {planDetails?.firstDeparture && (
            <div aria-label="가장 빠른 첫차" className="text-xs text-slate-700">
              <p>가장 빠른 첫차 {formatRouteTime(planDetails.firstDeparture.boardingAt)} · {planDetails.firstDeparture.routeName}번 · {planDetails.firstDeparture.stationName}</p>
            </div>
          )}
          {planDetails?.taxiAlternative && (
            <div aria-label="택시 대안" className="space-y-1 text-xs text-slate-700">
              <p>택시 예상 약 {planDetails.taxiAlternative.estimatedTaxiFareKrw.toLocaleString('ko-KR')}원 · 약 {planDetails.taxiAlternative.estimatedTaxiDurationMin}분
                {planDetails.taxiAlternative.isLateNight ? ' · 심야 30% 할증 반영' : ''}
              </p>
              <p className="text-[10px] text-slate-500">{planDetails.taxiAlternative.disclaimerKo}</p>
            </div>
          )}
        </div>
      ) : sortedCandidates.length > 0 ? (
        <div data-service-status={planDetails?.serviceStatus || undefined} className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>추천 경로 {sortedCandidates.length}건 (카드를 누르면 지도에 표시됩니다)</span>

          </div>

          {(() => {
            const candidate = sortedCandidates[0];
            const comp = candidate?.taxiComparison;
            if (!comp) return null;
            const busFare = passengerType === 'YOUTH' ? comp.busFareYouthKrw : comp.busFareAdultKrw;
            const taxiFare = comp.estimatedTaxiFareKrw;
            const savings = passengerType === 'YOUTH' ? comp.savingsYouthKrw : comp.savingsAdultKrw;
            return <div aria-label="택시와 버스 요금 비교"><p className="text-[11px] text-slate-500 mb-1">첫 번째 추천 경로 기준</p>                  {/* 예상 택시비 vs 버스비 비교 카드 */}
                  {comp && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                          <CarTaxiFront className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                          <span>
                            버스 {Number(busFare).toLocaleString('ko-KR')}원 vs 택시 약{' '}
                            {Number(taxiFare).toLocaleString('ko-KR')}원
                          </span>
                        </span>
                        {savings > 0 && (
                          <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            버스 이용 시 약 {Number(savings).toLocaleString('ko-KR')}원 절약
                          </span>
                        )}
                      </div>

                      <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                        <span>
                          택시 예상 약 {comp.estimatedTaxiDurationMin}분 ({comp.roadDistanceKm}km)
                          {comp.timeDiffMin > 0
                            ? ` · 버스보다 약 ${comp.timeDiffMin}분 빠름`
                            : comp.timeDiffMin < 0
                              ? ` · 버스가 약 ${Math.abs(comp.timeDiffMin)}분 더 빠름`
                              : ' · 소요 시간 비슷'}
                        </span>
                        {comp.isLateNight && (
                          <span className="inline-flex items-center gap-1 text-indigo-700 font-semibold">
                            <Moon className="w-3 h-3" aria-hidden="true" />
                            <span>심야 30% 할증 반영</span>
                          </span>
                        )}
                      </div>

                      <p className="text-[10px] text-slate-400 leading-snug">
                        {comp.disclaimerKo || TAXI_FARE_DISCLAIMER_KO}
                      </p>
                    </div>
                  )}

            </div>;
          })()}

          <div className="space-y-2.5" role="list" aria-label="추천 경로 목록">
            {sortedCandidates.map((candidate, index) => {
              const isSelected = activeSelectedId === candidate.id;
              const comp = candidate.taxiComparison;
              const rawAdultFare =
                typeof candidate.busFareKrw === 'number'
                  ? candidate.busFareKrw
                  : candidate.busFareKrw?.adult ?? 1450;
              const rawYouthFare =
                typeof candidate.busFareYouthKrw === 'number'
                  ? candidate.busFareYouthKrw
                  : candidate.busFareKrw?.youth ?? 1010;
              const busFare =
                passengerType === 'YOUTH'
                  ? comp?.busFareYouthKrw ?? rawYouthFare
                  : comp?.busFareAdultKrw ?? rawAdultFare;

              const busLegs = (candidate.legs || []).filter((l) => l.mode === 'BUS');
              const firstBusLeg = busLegs[0];
              const transferBadge =
                candidate.transferCount === 0
                  ? '직통'
                  : `${candidate.transferCount}회 환승`;

              const feasibilityLabel =
                candidate.transferStation?.feasibility === 'SAFE'
                  ? '환승 여유'
                  : candidate.transferStation?.feasibility === 'TIGHT'
                    ? '환승 빠듯'
                    : candidate.transferStation?.feasibility === 'RISKY'
                      ? '환승 주의'
                      : null;

              const feasibilityClass =
                candidate.transferStation?.feasibility === 'SAFE'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : candidate.transferStation?.feasibility === 'TIGHT'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200';

              return (
                <div key={candidate.id} role="listitem">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setInternalSelectedId(candidate.id);
                    onSelectCandidate?.(candidate);
                  }}
                  className={`w-full text-left rounded-2xl border p-3.5 space-y-3 transition cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50/40 border-2 border-emerald-500 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-emerald-300 hover:bg-slate-50/50'
                  }`}
                >
                  {/* 카드 상단: 소요 시간 + 환승 + 정류장수 + 대기시간 */}
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-lg font-black text-slate-900">
                        {formatDurationMin(candidate.totalDurationSec)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                          candidate.transferCount === 0
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-sky-50 text-sky-700 border-sky-200'
                        }`}
                      >
                        {transferBadge}
                      </span>
                      {index === 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-900 text-white">
                          추천
                        </span>
                      )}
                      {feasibilityLabel && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${feasibilityClass}`}
                        >
                          {feasibilityLabel}
                        </span>
                      )}
                    </div>

                    <div className="text-right">
                      <p className="text-xs font-extrabold text-emerald-700">
                        {Number(busFare).toLocaleString('ko-KR')}원
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {candidate.totalStops}정거장
                        {firstBusLeg
                          ? ` · ${formatWaitLabel(firstBusLeg.waitSec, firstBusLeg.isRealtimeWait, firstBusLeg.waitSource)}`
                          : ''}
                      </p>
                      {candidate.estimatedArrivalAt && (
                        <p className="text-[11px] font-semibold text-slate-600">예상 도착 {formatRouteTime(candidate.estimatedArrivalAt)}</p>
                      )}
                    </div>
                  </div>

                  {/* 구간 타임라인 */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700">
                    {(candidate.legs || []).map((leg, legIdx) => {
                      if (leg.mode === 'WALK') {
                        return (
                          <span
                            key={`walk-${legIdx}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600"
                          >
                            <Footprints className="w-3 h-3 text-slate-500" aria-hidden="true" />
                            <span>
                              도보 {leg.distanceMeters}m ({formatDurationMin(leg.durationSec)})
                            </span>
                          </span>
                        );
                      }

                      const theme = getBusTypeTheme(leg.routeType);
                      return (
                        <span
                          key={`bus-${leg.routeId}-${legIdx}`}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-50 border border-slate-200/80 px-2 py-1 text-[11px]"
                        >
                          <span className={`px-1.5 py-0.5 rounded-md font-extrabold ${theme.badgeClass}`}>
                            {leg.routeName}
                          </span>
                          <span className="font-semibold text-slate-800 break-words">
                            {leg.boardStation?.stationName}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="font-semibold text-slate-800 break-words">
                            {leg.alightStation?.stationName}
                          </span>
                          <span className="text-slate-500">({leg.stopCount}정거장)</span>
                          {legIdx > (candidate.legs || []).indexOf(firstBusLeg) && leg.waitSource && (
                            <span className="text-slate-500">{formatWaitLabel(leg.waitSec, leg.isRealtimeWait, leg.waitSource)}</span>
                          )}
                        </span>
                      );
                    })}
                  </div>

                  {candidate.transferStation && (
                    <p className="text-[11px] text-slate-600 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                      <span>
                        환승: <strong>{candidate.transferStation.stationName}</strong>
                        {candidate.transferStation.summaryKo
                          ? ` — ${candidate.transferStation.summaryKo}`
                          : ''}
                      </span>
                    </p>
                  )}

                </button>
                {onStartNavigation && <button type="button" onClick={() => onStartNavigation(candidate, fareChoice?.toLowerCase())}
                  className="mt-1.5 w-full rounded-xl bg-emerald-700 hover:bg-emerald-800 py-2.5 text-sm font-bold text-white">
                  안내 시작
                </button>}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default RouteFinderPanel;
