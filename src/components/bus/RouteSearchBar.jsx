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
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  DATA_STATUS,
  addSearchHistoryItem,
  clearSearchHistory,
  isNonStopStation,
  loadSearchHistory,
  removeSearchHistoryItem,
  searchBusRoutes,
  searchStations,
} from '../../services/index.js';
import { getBusTypeTheme } from './busTheme.jsx';

const SEARCH_TABS = [
  { id: 'all', label: '통합' },
  { id: 'route', label: '노선 번호' },
  { id: 'station', label: '정류장 이름' },
];

function formatRouteEndpoints(item) {
  const start = typeof item?.startStationName === 'string' ? item.startStationName.trim() : '';
  const end = typeof item?.endStationName === 'string' ? item.endStationName.trim() : '';
  if (start && end) return `${start} ↔ ${end}`;
  if (start) return `${start} 방면`;
  if (end) return `${end} 방면`;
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
  const [searchHistory, setSearchHistory] = useState(() => loadSearchHistory());
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);
  const [isRouteStopsExpanded, setIsRouteStopsExpanded] = useState(false);

  const containerRef = useRef(null);
  const activeStationChipRef = useRef(null);
  const searchSeqRef = useRef(0);

  const visibleStations = useMemo(
    () => (Array.isArray(stations) ? stations.filter((s) => !isNonStopStation(s)) : []),
    [stations]
  );

  useEffect(() => {
    function handleOutsideClick(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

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

  async function handleSearchSubmit(event) {
    event.preventDefault();
    const trimmed = keyword.trim();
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
    setIsDropdownOpen(true);

    try {
      const needRoutes = searchTab === 'all' || searchTab === 'route';
      const needStations = searchTab === 'all' || searchTab === 'station';

      const [routeRes, stationRes] = await Promise.all([
        needRoutes
          ? onSearch
            ? onSearch(trimmed)
            : searchBusRoutes(trimmed)
          : Promise.resolve(null),
        needStations
          ? onSearchStations
            ? onSearchStations(trimmed)
            : searchStations(trimmed)
          : Promise.resolve(null),
      ]);

      if (seq !== searchSeqRef.current) return;

      const rList = Array.isArray(routeRes?.routes)
        ? routeRes.routes
        : Array.isArray(routeRes)
          ? routeRes
          : [];
      const rawStations = Array.isArray(stationRes?.stations)
        ? stationRes.stations
        : Array.isArray(stationRes)
          ? stationRes
          : [];
      const sList = rawStations.filter((st) => !isNonStopStation(st));

      setRouteResults(rList);
      setStationResults(sList);

      if (routeRes?.isFallback || stationRes?.isFallback) {
        setSearchNotice('분당 모의 목록 기준 검색 결과입니다.');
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
    if (!item?.routeId) return;
    setSearchHistory(addSearchHistoryItem({ type: 'route', ...item }));
    setIsDropdownOpen(false);
    setKeyword(item.routeName || '');
    onSelectRoute?.(item.routeId, item);
  }

  function handleSelectStationItem(station) {
    if (!station?.stationId) return;
    setSearchHistory(addSearchHistoryItem({ type: 'station', ...station }));
    setIsDropdownOpen(false);
    setKeyword(station.stationName || '');
    onSelectStation?.(station, 'search');
  }

  function handleClearSearch() {
    setKeyword('');
    setRouteResults([]);
    setStationResults([]);
    setIsDropdownOpen(false);
    setSearchError(null);
    setSearchNotice(null);
  }

  function handleSelectHistoryItem(entry) {
    if (!entry) return;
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
                onClick={() => setSearchTab(tab.id)}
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
              onChange={(e) => setKeyword(e.target.value)}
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

        {/* 통합 검색 결과 드롭다운 */}
        {isDropdownOpen && (
          <div
            role="region"
            aria-label="노선 및 정류장 검색 결과"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-80 overflow-y-auto"
          >
            {searchNotice && (
              <div className="px-3.5 py-2 text-[11px] font-medium text-amber-700 bg-amber-50 border-b border-amber-100">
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
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {station.mobileNo ? `정류소 번호 ${station.mobileNo}` : '정류소'}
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

      {(onOpenFavorites || (selectedStation && onToggleStationFavorite) || (route && onToggleRouteFavorite)) && (
        <div className="bus-search-favorites flex flex-wrap items-center gap-1.5">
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
