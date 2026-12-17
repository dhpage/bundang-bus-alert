import { isBlockedRoute, isAirportStation, transitRestriction } from '../../services/transitPolicy.js';
import { formatDirectionLabel, searchResultDirection } from '../../services/directionLabels.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import './busMobile.css';
import {
  ArrowLeft,
  Bus,
  ChevronDown,
  Clock,
  Loader2,
  MapPin,
  Navigation,
  Route,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  DATA_STATUS,
  addSearchHistoryItem,
  clearSearchHistory,
  isNonStopStation,
  loadNearbyStations,
  loadSearchHistory,
  loadStationArrivals,
  removeSearchHistoryItem,
  searchBusRoutes,
  searchStations,
} from '../../services/index.js';
import { formatStationDirection, getBusTypeTheme } from './busTheme.jsx';
import { getSearchSuggestionChips, parseSearchQuery } from '../../engine/search.js';
import { MOCK_SEONGNAM_STATIONS, searchMockRoutes } from '../../services/mockBundangData.js';
import { distanceMeters } from '../../hooks/useNearbyFavoritePrompt.js';

const SEARCH_TABS = [
  { id: 'all', label: '통합' },
  { id: 'route', label: '노선 번호' },
  { id: 'station', label: '정류장 이름' },
];

function formatRouteEndpoints(item) {
  const start = typeof item?.startStationName === 'string' ? item.startStationName.trim() : '';
  const end = typeof item?.endStationName === 'string' ? item.endStationName.trim() : '';
  if (start && end) return `${start} ↔ ${end}`;
  if (start || end) return formatDirectionLabel(start || end);
  const region = typeof item?.regionName === 'string' ? item.regionName.trim() : '';
  const name = typeof item?.routeName === 'string' ? item.routeName.trim() : '';
  if (name) return `${region ? `${region} ` : ''}${name}번 노선`;
  return '노선 상세 보기';
}

export function RouteSearchBar({
  viewMode,
  route = null,
  stations = [],
  buses = [],
  selectedStationId = null,
  selectedStationSeq = null,
  selectedStation = null,
  onOpenFavorites,
  onOpenRouteFinder = null,
  isStationFavorite = false,
  isRouteFavorite = false,
  onToggleStationFavorite,
  onToggleRouteFavorite,
  onSelectRoute,
  onSelectStation,
  onBackToStation,
  onClearSelection,
  canReturnToStation = false,
  onSearch,
  onSearchStations,
  dataStatus = DATA_STATUS.LOADING,
  isLoadingRoute = false,
  className = '',
}) {
  const resolvedViewMode = viewMode || (route ? 'ROUTE' : 'IDLE');

  const [searchTab, setSearchTab] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [routeResults, setRouteResults] = useState([]);
  const [stationResults, setStationResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchNotice, setSearchNotice] = useState(null);
  const [suggestionCandidates, setSuggestionCandidates] = useState([]);
  const [interpretation, setInterpretation] = useState('');
  const [alternatives, setAlternatives] = useState([]);
  const [searchHistory, setSearchHistory] = useState(() => loadSearchHistory());
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);
  const [isRouteStopsExpanded, setIsRouteStopsExpanded] = useState(false);

  const containerRef = useRef(null);
  const activeStationChipRef = useRef(null);
  const searchSeqRef = useRef(0);
  const suggestionSeqRef = useRef(0);

  const visibleStations = useMemo(
    () => (Array.isArray(stations) ? stations.filter((s) => !isNonStopStation(s)) : []),
    [stations]
  );

  useEffect(() => {
    if (!isDropdownOpen) return;
    const close = () => setIsDropdownOpen(false);
    function dismissOutside(event) {
      if (!(event.target instanceof Node) || !containerRef.current?.contains(event.target)) close();
    }
    const escape = event => { if (event.key === 'Escape') close(); };
    const zoom = event => { if (event.ctrlKey || event.metaKey) close(); else dismissOutside(event); };
    const scale = window.visualViewport?.scale;
    const viewportResize = () => { if (window.visualViewport?.scale !== scale) close(); };
    const events = { pointerdown: dismissOutside, focusin: dismissOutside, scroll: dismissOutside, wheel: zoom, keydown: escape };
    for (const [type, listener] of Object.entries(events)) document.addEventListener(type, listener, true);
    window.addEventListener('popstate', close);
    window.visualViewport?.addEventListener('resize', viewportResize);
    return () => {
      for (const [type, listener] of Object.entries(events)) document.removeEventListener(type, listener, true);
      window.removeEventListener('popstate', close);
      window.visualViewport?.removeEventListener('resize', viewportResize);
    };
  }, [isDropdownOpen]);

  useEffect(() => {
    if (activeStationChipRef.current) {
      activeStationChipRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    }
  }, [selectedStationId, selectedStationSeq]);

  useEffect(() => { setIsRouteStopsExpanded(false); }, [route?.routeId]);


  useEffect(() => {
    const text = keyword.trim().replace(/\s+/g, '');
    if (text.length < 2 || transitRestriction({ keyword: text })) { setSuggestionCandidates([]); return undefined; }
    let cancelled = false;
    const seq = ++suggestionSeqRef.current;
    const timer = setTimeout(async () => {
      try {
        const prefix = text.slice(0, Math.max(2, text.length - 1));
        const [stationRes, routeRes] = await Promise.all([
          (onSearchStations || searchStations)(prefix, { directions: 'none' }),
          /\d/.test(prefix) ? (onSearch || searchBusRoutes)(prefix) : Promise.resolve(null),
        ]);
        if (!cancelled && seq === suggestionSeqRef.current) setSuggestionCandidates([...(stationRes?.stations || []), ...(routeRes?.routes || [])]);
      } catch { if (!cancelled) setSuggestionCandidates([]); }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [keyword, onSearch, onSearchStations]);
  const suggestions = useMemo(() => transitRestriction({ keyword }) ? [] : getSearchSuggestionChips(keyword, [
    ...MOCK_SEONGNAM_STATIONS, ...searchMockRoutes(''), ...stations, ...suggestionCandidates,
    ...searchHistory.map((item) => item.label), '야탑역', '미금역', '서현역', '판교역',
  ]), [keyword, stations, suggestionCandidates, searchHistory]);

  function renderSuggestionChips() {
    return suggestions.map(({ label, tone }) => (
      <button
        key={`${tone}-${label}`}
        type="button"
        data-suggestion-tone={tone}
        className={`text-xs font-semibold rounded-lg px-2.5 py-1 transition cursor-pointer ${
          tone === 'exact'
            ? 'text-slate-600 bg-slate-100 border border-slate-300 hover:bg-slate-200'
            : 'text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100'
        }`}
        onClick={(event) => {
          setKeyword(label);
          handleSearchSubmit(event, label);
        }}
      >
        {label}
      </button>
    ));
  }

  function invalidateSearch() {
    ++searchSeqRef.current;
    ++suggestionSeqRef.current;
    setIsSearching(false);
    setRouteResults([]);
    setStationResults([]);
    setSearchNotice(null);
    setSearchError(null);
    setInterpretation('');
    setAlternatives([]);
  }

  async function handleSearchSubmit(event, suppliedKeyword, suppliedTab) {
    event.preventDefault();
    const trimmed = (suppliedKeyword ?? keyword).trim();
    const activeTab = suppliedTab || searchTab;
    if (!trimmed) {
      setRouteResults([]);
      setStationResults([]);
      setIsDropdownOpen(false);
      setSearchError(null);
      setSearchNotice(null);
      return;
    }

    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setSearchError(null);
    setSearchNotice(null);
    setInterpretation('');
    setAlternatives([]);
    setRouteResults([]);
    setStationResults([]);
    setIsDropdownOpen(true);
    const restriction = transitRestriction({ keyword: trimmed });
    if (restriction) {
      setIsSearching(false);
      setSearchNotice(restriction);
      return;
    }

    try {
      const parsed = parseSearchQuery(trimmed);
      const naturalPlace = Boolean(parsed.isNatural && parsed.place && activeTab !== 'route');
      const findStations = onSearchStations || searchStations;
      const findRoutes = onSearch || searchBusRoutes;
      const stationRes = (naturalPlace || activeTab !== 'route')
        ? await findStations(naturalPlace ? parsed.place : trimmed, { directions: 'results' }) : null;
      if (seq !== searchSeqRef.current) return;
      const rawStations = Array.isArray(stationRes?.stations) ? stationRes.stations : Array.isArray(stationRes) ? stationRes : [];
      const sList = rawStations.filter((st) => !isNonStopStation(st));
      let displayedStations = sList;
      let routeRes = null;
      let rList = [];
      let hasFallback = !!stationRes?.isFallback;
      let nextInterpretation = '';
      let nextAlternatives = [];
      if (naturalPlace && parsed.isNearby) {
        const anchor = sList.find((station) => Number.isFinite(Number(station?.position?.lat)) && Number.isFinite(Number(station?.position?.lng)) && station?.position?.lat != null && station?.position?.lng != null);
        if (anchor) {
          const point = { lat: Number(anchor.position.lat), lng: Number(anchor.position.lng) };
          const nearby = await loadNearbyStations(point);
          if (seq !== searchSeqRef.current) return;
          hasFallback ||= nearby.isFallback;
          const unique = new Map();
          for (const station of [anchor, ...(nearby.stations || [])]) {
            const lat = Number(station?.position?.lat), lng = Number(station?.position?.lng);
            if (!station.stationId || station?.position?.lat == null || station?.position?.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || isNonStopStation(station)) continue;
            const distance = distanceMeters(point, { lat, lng });
            if (distance <= 1000) unique.set(station.stationId, { ...station, searchDistanceMeters: Math.round(distance) });
          }
          displayedStations = [...unique.values()].sort((a, b) => a.searchDistanceMeters - b.searchDistanceMeters);
          nextInterpretation = `“${anchor.stationName}” 기준 직선거리 1km 안의 정류장입니다. 실제 이동 거리는 다를 수 있습니다.`;
        } else if (sList.length) {
          nextInterpretation = '기준 정류장의 좌표가 없어 이름이 일치하는 정류장만 표시합니다. 지도에서 위치를 확인해 주세요.';
        } else {
          nextInterpretation = `“${parsed.place}” 기준 정류장을 찾지 못했습니다.`;
        }
      } else if (naturalPlace && activeTab !== 'station') {
        const stationArrivals = await Promise.all(sList.slice(0, 8).map((station) => loadStationArrivals(station)));
        if (seq !== searchSeqRef.current) return;
        hasFallback ||= stationArrivals.some((result) => result.isFallback);
        const unique = new Map();
        for (const result of stationArrivals) for (const item of result.arrivals || []) {
          // Linked arrivals are nearby alternatives, not routes serving this stop.
          if (item.isLinkedArrival || item.linkedStation) continue;
          const routeMatches = !parsed.routeNumber || String(item.routeName).toLowerCase() === parsed.routeNumber.toLowerCase();
          const typeMatches = !parsed.routeType || item.routeType === parsed.routeType || (parsed.routeType === 'WIDE' && item.routeType === 'EXPRESS');
          if (item.routeId && routeMatches && typeMatches) unique.set(item.routeId, item);
        }
        rList = [...unique.values()];
        displayedStations = [];
        if (rList.length) {
          nextInterpretation = `“${parsed.place}” 정류장에 정차하는${parsed.routeNumber ? ` ${parsed.routeNumber}번` : ''}${parsed.routeType === 'WIDE' ? ' 광역' : ''} 노선입니다. 목적지 방향은 노선 상세에서 확인해 주세요.${sList.length > 8 ? ' 일치 정류장 중 앞의 8곳을 조회했습니다.' : ''}`;
        } else {
          nextInterpretation = sList.length ? '조건에 맞는 경유 노선을 찾지 못했습니다.' : `“${parsed.place}” 정류장을 찾지 못했습니다.`;
          nextAlternatives.push({ label: `“${parsed.place}” 정류장 확인`, keyword: parsed.place, tab: 'station' });
          if (parsed.routeNumber) nextAlternatives.push({ label: `${parsed.routeNumber}번 노선 확인`, keyword: parsed.routeNumber, tab: 'route' });
          else if (parsed.routeType) nextAlternatives.push({ label: '버스 유형 없이 다시 찾기', keyword: `${parsed.place} 가는 버스`, tab: 'all' });
        }
      } else {
        const routeKeyword = parsed.routeNumber || trimmed;
        routeRes = activeTab !== 'station' && !parsed.isNearby ? await findRoutes(routeKeyword) : null;
        rList = Array.isArray(routeRes?.routes) ? routeRes.routes : Array.isArray(routeRes) ? routeRes : [];
        if (parsed.routeType) rList = rList.filter((item) => item.routeType === parsed.routeType || (parsed.routeType === 'WIDE' && item.routeType === 'EXPRESS'));
      }
      if (seq !== searchSeqRef.current) return;
      setInterpretation(nextInterpretation);
      setAlternatives(nextAlternatives);
      setRouteResults(rList.filter(item => !isBlockedRoute(item)));
      setStationResults(displayedStations);

      if (routeRes?.isFallback || hasFallback) {
        setSearchNotice('실시간 정보 지연으로 저장된 목록을 표시합니다. 잠시 후 다시 시도해 주세요.');
      }
    } catch {
      if (seq !== searchSeqRef.current) return;
      setSearchError('검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      setRouteResults([]);
      setStationResults([]);
    } finally {
      if (seq === searchSeqRef.current) {
        setIsSearching(false);
      }
    }
  }

  function handleSelectRouteItem(item) {
    if (!item?.routeId || isBlockedRoute(item)) return;
    setSearchHistory(addSearchHistoryItem({ type: 'route', ...item }));
    setIsDropdownOpen(false);
    setKeyword(item.routeName || '');
    onSelectRoute?.(item.routeId, item);
  }

  function handleSelectStationItem(station) {
    if (!station?.stationId || isAirportStation(station)) return;
    setSearchHistory(addSearchHistoryItem({ type: 'station', ...station }));
    setIsDropdownOpen(false);
    setKeyword(station.stationName || '');
    onSelectStation?.(station, 'search');
  }

  function handleClearSearch() {
    invalidateSearch();
    setKeyword('');
    setIsDropdownOpen(false);
  }

  function handleSelectHistoryItem(entry) {
    if (!entry || isBlockedRoute(entry) || isAirportStation(entry)) return;
    setSearchHistory(addSearchHistoryItem(entry));
    setIsDropdownOpen(false);
    if (entry.type === 'route' && entry.routeId) {
      setKeyword(entry.routeName || '');
      onSelectRoute?.(entry.routeId, entry);
      return;
    }
    if (entry.type === 'station' && entry.stationId) {
      setKeyword(entry.stationName || '');
      onSelectStation?.(entry, 'search');
    }
  }

  function handleRemoveHistoryItem(key) {
    setSearchHistory(removeSearchHistoryItem(key));
  }

  function handleClearHistory() {
    setSearchHistory(clearSearchHistory());
  }

  function handleStationDropdownChange(event) {
    const nextKey = event.target.value;
    const found = visibleStations.find((s) => `${s.stationId}:${s.stationSeq ?? ''}` === nextKey);
    if (found) {
      onSelectStation?.(found, 'route-stop');
    }
  }

  const routeTheme = getBusTypeTheme(route?.routeType);
  const selectedStationKey = (() => {
    const match = visibleStations.find((s) => String(s.stationId) === String(selectedStationId) &&
      (selectedStationSeq === null || String(s.stationSeq) === String(selectedStationSeq)));
    return match ? `${match.stationId}:${match.stationSeq ?? ''}` : '';
  })();
  const routeTypeLabel = route?.routeTypeLabel || routeTheme.fullLabel;

  const allocText = (() => {
    const peek = route?.peekAlloc;
    const nPeek = route?.nPeekAlloc;
    if (peek && nPeek && peek !== nPeek) return `배차 ${peek}~${nPeek}분`;
    if (peek) return `배차 약 ${peek}분`;
    if (nPeek) return `배차 약 ${nPeek}분`;
    return '배차 정보 제공';
  })();

  const hasAnySearchResult = routeResults.length > 0 || stationResults.length > 0;
  const searchPlaceholder =
    searchTab === 'route'
      ? '노선 번호 검색'
      : searchTab === 'station'
        ? '정류장 이름·번호 검색'
        : '노선 번호·정류장 검색';

  return (
    <section
      aria-label="노선 및 정류소 통합 검색"
      className={`bus-search-panel bg-white rounded-2xl border border-slate-200/90 shadow-xs p-3 sm:p-4 space-y-2 sm:space-y-3 ${className}`}
    >
      {/* 검색 모드 탭 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div role="tablist" aria-label="검색 대상 선택" className="inline-flex rounded-xl bg-slate-100 p-0.5">
          {SEARCH_TABS.map((tab) => {
            const active = searchTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => { invalidateSearch(); setIsDropdownOpen(false); setSearchTab(tab.id); }}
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

        <button type="button" onClick={() => setIsHistoryExpanded((value) => !value)} aria-expanded={isHistoryExpanded} className="min-[769px]:hidden text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1 cursor-pointer">
          <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
          최근 검색 <ChevronDown className={`w-3 h-3 ${isHistoryExpanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>

        {resolvedViewMode === 'ROUTE' && (onBackToStation || onClearSelection) && (
          <div className="hidden min-[769px]:flex items-center gap-1.5">
            {canReturnToStation && onBackToStation && (
              <button
                type="button"
                onClick={onBackToStation}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                <span>정류소로 돌아가기</span>
              </button>
            )}
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                <span>선택 해제</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 통합 검색 입력창 & 결과 드롭다운 */}
      <div ref={containerRef} className="relative">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={keyword}
              onChange={(e) => { invalidateSearch(); setSuggestionCandidates([]); setKeyword(e.target.value); setIsDropdownOpen(false); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setIsDropdownOpen(false);
              }}
              placeholder={searchPlaceholder}
              aria-label="버스 노선 또는 정류장 검색"
              className="w-full h-11 pl-10 pr-9 rounded-xl border border-slate-200 bg-slate-50/70 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition"
            />
            {keyword && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="검색어 지우기"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={isSearching}
            className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer shadow-xs"
          >
            {isSearching ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="w-4 h-4" aria-hidden="true" />
            )}
            <span>검색</span>
          </button>
        </form>

        {suggestions.length > 0 && keyword.trim() && !isDropdownOpen && (
          <div aria-label="검색어 추천" className="flex flex-wrap gap-1.5 mt-2">
            {renderSuggestionChips()}
          </div>
        )}
        {/* 통합 검색 결과 드롭다운 */}
        {isDropdownOpen && (
          <div
            role="region"
            aria-label="노선 및 정류장 검색 결과"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-80 overflow-y-auto overscroll-contain"
          >
            {!isSearching && suggestions.length > 0 && (
              <div aria-label="검색어 추천" className="flex flex-wrap gap-1.5 px-3 py-2 border-b border-slate-100">
                {renderSuggestionChips()}
              </div>
            )}
            {alternatives.length > 0 && (
              <div className="flex flex-wrap gap-2 px-3 py-2 border-b border-slate-100">
                {alternatives.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg px-3 py-1.5 transition cursor-pointer"
                    onClick={(event) => {
                      setKeyword(option.keyword);
                      setSearchTab(option.tab);
                      handleSearchSubmit(event, option.keyword, option.tab);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            {interpretation && <p role="status" className="px-3.5 py-2 text-xs text-slate-700 bg-slate-50">{interpretation}</p>}
            {searchNotice && (
              <div role="status" className="px-3.5 py-2 text-[11px] font-medium text-amber-700 bg-amber-50 border-b border-amber-100">
                {searchNotice}
              </div>
            )}

            {isSearching ? (
              <div className="py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" aria-hidden="true" />
                <span>성남시 노선·정류장을 검색하고 있습니다...</span>
              </div>
            ) : searchError ? (
              <p className="py-5 px-4 text-center text-xs text-rose-600">{searchError}</p>
            ) : !hasAnySearchResult ? (
              <p className="py-5 px-4 text-center text-xs text-slate-500">
                &ldquo;{keyword.trim()}&rdquo;에 해당하는 성남시 노선·정류장을 찾지 못했습니다.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {routeResults.length > 0 && (
                  <div>
                    <div className="px-3.5 py-1.5 bg-slate-50 text-[11px] font-bold text-slate-500">
                      버스 노선 ({routeResults.length})
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {routeResults.map((item) => {
                        const theme = getBusTypeTheme(item.routeType);
                        const isCurrent =
                          resolvedViewMode === 'ROUTE' && item.routeId === route?.routeId;
                        return (
                          <li key={`route-${item.routeId}`}>
                            <button
                              type="button"
                              onClick={() => handleSelectRouteItem(item)}
                              className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-emerald-50/70 transition cursor-pointer ${
                                isCurrent ? 'bg-emerald-50/80' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold shrink-0 ${theme.badgeClass}`}
                                >
                                  {item.routeName}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 truncate">
                                    {formatRouteEndpoints(item)}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {item.routeTypeLabel || theme.fullLabel}
                                    {item.companyName ? ` · ${item.companyName}` : ''}
                                    {item.regionName ? ` · ${item.regionName}` : ''}
                                  </p>
                                </div>
                              </div>
                              {isCurrent && (
                                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                                  선택됨
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {stationResults.length > 0 && (
                  <div>
                    <div className="px-3.5 py-1.5 bg-slate-50 text-[11px] font-bold text-slate-500">
                      정류장 ({stationResults.length})
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {stationResults.map((station) => {
                        const isCurrent = station.stationId === selectedStationId;
                        return (
                          <li key={`st-${station.stationId}`}>
                            <button
                              type="button"
                              onClick={() => handleSelectStationItem(station)}
                              className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-emerald-50/70 transition cursor-pointer ${
                                isCurrent ? 'bg-emerald-50/80' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
                                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 truncate">
                                    {station.stationName}
                                  </p>
                                  <p data-station-direction="" className="mt-0.5 text-xs font-bold text-emerald-700">
                                    {searchResultDirection(station) || '방향 정보 미확인'}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {station.mobileNo || ''}{station.searchDistanceMeters != null ? ` · 직선거리 ${station.searchDistanceMeters}m` : ''}
                                    {station.regionName ? ` · ${station.regionName}` : ''}
                                  </p>
                                </div>
                              </div>
                              {isCurrent && (
                                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                                  선택됨
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {(onOpenRouteFinder || onOpenFavorites || (selectedStation && onToggleStationFavorite) || (route && onToggleRouteFavorite)) && (
        <div className="bus-search-favorites flex flex-wrap items-center gap-1.5">
          {onOpenRouteFinder && (
            <button
              type="button"
              onClick={onOpenRouteFinder}
              aria-label="경로 찾기 모드 열기"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer"
            >
              <Route className="w-3.5 h-3.5" aria-hidden="true" />
              <span>경로 찾기</span>
            </button>
          )}
          {onOpenFavorites && <button type="button" onClick={onOpenFavorites} className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 cursor-pointer"><Star className="w-3.5 h-3.5" aria-hidden="true" />즐겨찾기 열기</button>}
          {selectedStation && onToggleStationFavorite && <button type="button" onClick={onToggleStationFavorite} aria-pressed={isStationFavorite} className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${isStationFavorite ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-slate-200 text-slate-600'}`}>정류장 {isStationFavorite ? '저장됨' : '저장'}</button>}
          {route && onToggleRouteFavorite && <button type="button" onClick={onToggleRouteFavorite} aria-pressed={isRouteFavorite} className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${isRouteFavorite ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-slate-200 text-slate-600'}`}>노선 {isRouteFavorite ? '저장됨' : '저장'}</button>}
        </div>
      )}

      {/* 최근 검색 기록 칩 (노선·정류장 통합, 개별 × 및 전체 삭제) */}
      <div className={`bus-search-history space-y-1.5 ${isHistoryExpanded ? '' : 'hidden min-[769px]:block'}`}>
        <div className="flex items-center justify-end min-[769px]:justify-between gap-2">
          <button type="button" onClick={() => setIsHistoryExpanded((value) => !value)} aria-expanded={isHistoryExpanded} className="hidden min-[769px]:inline-flex text-[11px] font-semibold text-slate-500 items-center gap-1 cursor-pointer min-[769px]:pointer-events-none">
            <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
            <span>최근 검색</span><ChevronDown className={`w-3 h-3 min-[769px]:hidden ${isHistoryExpanded ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {searchHistory.length > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              className={`text-[11px] font-medium text-slate-400 hover:text-rose-600 transition cursor-pointer ${isHistoryExpanded ? '' : 'hidden min-[769px]:block'}`}
            >
              전체 삭제
            </button>
          )}
        </div>

        <div className={isHistoryExpanded ? '' : 'hidden min-[769px]:block'}>
        {searchHistory.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            검색한 노선이나 정류장을 선택하면 최근 검색에 저장됩니다.
          </p>
        ) : (
          <div className="flex items-center gap-1.5 flex-wrap">
            {searchHistory.map((entry) => {
              const isRoute = entry.type === 'route';
              const chipTheme = isRoute ? getBusTypeTheme(entry.routeType) : null;
              const isActive = isRoute
                ? resolvedViewMode === 'ROUTE' && entry.routeId === route?.routeId
                : entry.stationId === selectedStationId;

              return (
                <div
                  key={entry.key}
                  className={`inline-flex items-center rounded-full border text-xs font-semibold transition ${
                    isActive
                      ? isRoute
                        ? chipTheme.badgeClass
                        : 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectHistoryItem(entry)}
                    aria-pressed={isActive}
                    className="pl-2.5 pr-1 py-1 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isRoute ? (
                      !isActive && (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${chipTheme.dotClass}`}
                          aria-hidden="true"
                        />
                      )
                    ) : (
                      <MapPin
                        className={`w-3 h-3 shrink-0 ${
                          isActive ? 'text-white' : 'text-emerald-600'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="max-w-[140px] truncate">{entry.label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveHistoryItem(entry.key)}
                    aria-label={`${entry.label} 검색 기록 삭제`}
                    className={`pr-2 pl-0.5 py-1 inline-flex items-center justify-center rounded-r-full transition cursor-pointer ${
                      isActive
                        ? 'opacity-80 hover:opacity-100'
                        : 'text-slate-400 hover:text-rose-600'
                    }`}
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {/* ROUTE 모드일 때만 선택 노선 요약 및 경유 정류소 펼침 (IDLE/STATION에서는 깔끔히 숨김) */}
      {resolvedViewMode === 'ROUTE' && (route || isLoadingRoute) && (
        <div className="bus-search-route space-y-2 pt-1 border-t border-slate-100">
          <button type="button" onClick={() => setIsRouteStopsExpanded((value) => !value)} aria-expanded={isRouteStopsExpanded} className="min-[769px]:hidden w-full flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-700 cursor-pointer">
            <span>{route?.routeName ? `${route.routeName}번 노선 정보·경유 정류장` : '노선 정보 불러오는 중'}</span>
            <span className="text-emerald-700 shrink-0">{isRouteStopsExpanded ? '접기' : '펼치기'}</span>
          </button>
          <div className={`space-y-3 ${isRouteStopsExpanded ? '' : 'hidden min-[769px]:block'}`}>
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className={`px-3 py-1.5 rounded-xl text-center shrink-0 shadow-xs ${routeTheme.badgeClass}`}>
                <span className="block text-[10px] font-medium opacity-90 leading-tight">
                  {routeTypeLabel}
                </span>
                <span className="block text-lg font-extrabold leading-tight">
                  {route?.routeName || (isLoadingRoute ? '...' : '')}
                </span>
              </div>

              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {route
                    ? `${route.startStationName || '기점'} ↔ ${route.endStationName || '종점'}`
                    : '노선 정보를 불러오는 중...'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Navigation className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                    {allocText}
                  </span>
                  {route?.companyName && <span>{route.companyName}</span>}
                  {route?.upFirstTime && route?.upLastTime && (
                    <span>
                      첫차 {route.upFirstTime} · 막차 {route.upLastTime}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  dataStatus === DATA_STATUS.NO_BUSES
                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>운행 {Array.isArray(buses) ? buses.length : 0}대</span>
              </span>
            </div>
          </div>

          {visibleStations.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="station-quick-select"
                  className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span>경유 정류소 선택 ({visibleStations.length}개)</span>
                </label>

                <div className="relative flex-1 max-w-xs">
                  <select
                    id="station-quick-select"
                    value={selectedStationKey}
                    onChange={handleStationDropdownChange}
                    aria-label="경유 정류소 드롭다운 선택"
                    className="w-full h-9 pl-3 pr-8 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 appearance-none focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
                  >
                    {visibleStations.map((station) => (
                      <option key={`${station.stationId}-${station.stationSeq}`} value={`${station.stationId}:${station.stationSeq ?? ''}`}>
                        {station.stationSeq}. {station.stationName}
                        {station.mobileNo ? ` (${station.mobileNo})` : ''}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {selectedStation && <p className="text-xs font-medium text-slate-600">{formatStationDirection(selectedStation)}</p>}
              <div
                role="list"
                aria-label="경유 정류소 빠른 칩 목록"
                className="flex items-center gap-1.5 overflow-x-auto pb-1"
              >
                {visibleStations.map((station) => {
                  const isSelected = `${station.stationId}:${station.stationSeq ?? ''}` === selectedStationKey;
                  return (
                    <button
                      key={`${station.stationId}-${station.stationSeq}`}
                      ref={isSelected ? activeStationChipRef : null}
                      type="button"
                      role="listitem"
                      onClick={() => onSelectStation?.(station, 'route-stop')}
                      aria-pressed={isSelected}
                      className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer inline-flex items-center gap-1 ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className={isSelected ? 'text-emerald-300 font-bold' : 'text-slate-400'}>
                        {station.stationSeq}
                      </span>
                      <span className="max-w-[130px] truncate">{station.stationName}</span>
                      {station.turnYn === 'Y' && (
                        <span
                          className={`text-[10px] px-1 rounded ${
                            isSelected ? 'bg-amber-400/20 text-amber-200' : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          회차
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          </div>
        </div>
      )}
    </section>
  );
}

export default RouteSearchBar;
