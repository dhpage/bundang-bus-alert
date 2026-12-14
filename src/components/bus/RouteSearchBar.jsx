import { useEffect, useRef, useState } from 'react';
import {
  Bus,
  ChevronDown,
  Loader2,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import {
  DATA_STATUS,
  DEFAULT_QUICK_ROUTES,
  searchBusRoutes,
} from '../../services/index.js';

const ROUTE_TYPE_STYLE = {
  REGULAR: 'bg-emerald-600 text-white',
  WIDE: 'bg-rose-600 text-white',
  EXPRESS: 'bg-rose-600 text-white',
  VILLAGE: 'bg-lime-600 text-white',
  NIGHT: 'bg-indigo-700 text-white',
  OTHER: 'bg-slate-600 text-white',
};

const ROUTE_TYPE_LABEL_KO = {
  REGULAR: '경기 일반',
  WIDE: '경기 광역',
  EXPRESS: '경기 직행좌석',
  VILLAGE: '마을버스',
  NIGHT: '심야버스',
  OTHER: '기타 노선',
};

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

function pickBestRouteMatch(routes, targetName) {
  if (!Array.isArray(routes) || routes.length === 0) return null;
  const normalizedTarget = String(targetName || '').trim().toLowerCase();
  const exactMatches = routes.filter(
    (r) => String(r?.routeName || '').trim().toLowerCase() === normalizedTarget
  );
  const pool = exactMatches.length > 0 ? exactMatches : routes;
  const seongnamMatch = pool.find((r) => /성남|분당/.test(String(r?.regionName || '')));
  return seongnamMatch || pool[0];
}

export function RouteSearchBar({
  route = null,
  stations = [],
  buses = [],
  selectedStationId = null,
  onSelectRoute,
  onSelectStation,
  onSearch,
  quickRoutes = DEFAULT_QUICK_ROUTES,
  dataStatus = DATA_STATUS.LOADING,
  isLoadingRoute = false,
  className = '',
}) {
  const [keyword, setKeyword] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchNotice, setSearchNotice] = useState(null);
  const [resolvingQuickKey, setResolvingQuickKey] = useState(null);

  const containerRef = useRef(null);
  const activeStationChipRef = useRef(null);
  const quickResolveSeqRef = useRef(0);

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
  }, [selectedStationId]);

  async function handleSearchSubmit(event) {
    event.preventDefault();
    const trimmed = keyword.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsDropdownOpen(false);
      setSearchError(null);
      setSearchNotice(null);
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    setSearchNotice(null);
    setIsDropdownOpen(true);

    try {
      const result = onSearch ? await onSearch(trimmed) : await searchBusRoutes(trimmed);
      const list = Array.isArray(result?.routes) ? result.routes : Array.isArray(result) ? result : [];
      setSearchResults(list);
      if (result?.isFallback) {
        setSearchNotice('모의 노선 목록 기준 검색 결과입니다.');
      }
    } catch {
      setSearchError('노선 검색 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  }

  function handleSelectSearchItem(item) {
    if (!item?.routeId) return;
    setIsDropdownOpen(false);
    setKeyword(item.routeName || '');
    onSelectRoute?.(item.routeId, item);
  }

  function handleClearSearch() {
    setKeyword('');
    setSearchResults([]);
    setIsDropdownOpen(false);
    setSearchError(null);
    setSearchNotice(null);
  }

  async function handleQuickRouteClick(item) {
    if (!item) return;

    if (item.verifiedLiveId && item.routeId) {
      quickResolveSeqRef.current += 1;
      setResolvingQuickKey(null);
      onSelectRoute?.(item.routeId, item);
      return;
    }

    const chipKey = item.routeId || item.routeName;
    const seq = ++quickResolveSeqRef.current;
    setResolvingQuickKey(chipKey);

    try {
      const result = onSearch
        ? await onSearch(item.routeName)
        : await searchBusRoutes(item.routeName);
      if (seq !== quickResolveSeqRef.current) return;

      const list = Array.isArray(result?.routes)
        ? result.routes
        : Array.isArray(result)
          ? result
          : [];
      const matched = !result?.isFallback ? pickBestRouteMatch(list, item.routeName) : null;
      if (matched?.routeId) {
        onSelectRoute?.(matched.routeId, matched);
      } else if (item.routeId) {
        onSelectRoute?.(item.routeId, item);
      }
    } catch {
      if (seq === quickResolveSeqRef.current && item.routeId) {
        onSelectRoute?.(item.routeId, item);
      }
    } finally {
      if (seq === quickResolveSeqRef.current) {
        setResolvingQuickKey(null);
      }
    }
  }

  function handleStationDropdownChange(event) {
    const nextId = event.target.value;
    const found = stations.find((s) => s.stationId === nextId);
    if (found) {
      onSelectStation?.(found);
    }
  }

  const routeBadgeStyle = ROUTE_TYPE_STYLE[route?.routeType] || ROUTE_TYPE_STYLE.OTHER;
  const routeTypeLabel =
    route?.routeTypeLabel || ROUTE_TYPE_LABEL_KO[route?.routeType] || '노선 정보';

  const allocText = (() => {
    const peek = route?.peekAlloc;
    const nPeek = route?.nPeekAlloc;
    if (peek && nPeek && peek !== nPeek) return `배차 ${peek}~${nPeek}분`;
    if (peek) return `배차 약 ${peek}분`;
    if (nPeek) return `배차 약 ${nPeek}분`;
    return '배차 정보 제공';
  })();

  return (
    <section
      aria-label="노선 검색 및 정류소 선택"
      className={`bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3.5 ${className}`}
    >
      {/* 노선 검색 입력창 & 결과 드롭다운 */}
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
              placeholder="노선 번호 검색 (예: 380, 33, 1500-2)"
              aria-label="버스 노선 번호 검색"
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

        {/* 검색 결과 드롭다운 */}
        {isDropdownOpen && (
          <div
            role="region"
            aria-label="노선 검색 결과"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-72 overflow-y-auto"
          >
            {searchNotice && (
              <div className="px-3.5 py-2 text-[11px] font-medium text-amber-700 bg-amber-50 border-b border-amber-100">
                {searchNotice}
              </div>
            )}

            {isSearching ? (
              <div className="py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" aria-hidden="true" />
                <span>노선을 검색하고 있습니다...</span>
              </div>
            ) : searchError ? (
              <p className="py-5 px-4 text-center text-xs text-rose-600">{searchError}</p>
            ) : searchResults.length === 0 ? (
              <p className="py-5 px-4 text-center text-xs text-slate-500">
                &ldquo;{keyword.trim()}&rdquo;에 해당하는 노선을 찾지 못했습니다.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {searchResults.map((item) => {
                  const badgeCls = ROUTE_TYPE_STYLE[item.routeType] || ROUTE_TYPE_STYLE.OTHER;
                  const isCurrent = item.routeId === route?.routeId;
                  return (
                    <li key={item.routeId}>
                      <button
                        type="button"
                        onClick={() => handleSelectSearchItem(item)}
                        className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-emerald-50/70 transition cursor-pointer ${
                          isCurrent ? 'bg-emerald-50/80' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-extrabold shrink-0 ${badgeCls}`}
                          >
                            {item.routeName}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {formatRouteEndpoints(item)}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {item.routeTypeLabel || ROUTE_TYPE_LABEL_KO[item.routeType] || '버스'}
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
            )}
          </div>
        )}
      </div>

      {/* 빠른 노선 선택 칩 */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] font-semibold text-slate-500 mr-0.5">빠른 선택</span>
        {quickRoutes.map((item) => {
          const chipKey = item.routeId || item.routeName;
          const isResolving = resolvingQuickKey === chipKey;
          const isActive =
            item.routeId === route?.routeId ||
            (Boolean(route?.routeName) && route.routeName === item.routeName);
          return (
            <button
              key={chipKey}
              type="button"
              onClick={() => handleQuickRouteClick(item)}
              disabled={isResolving}
              aria-pressed={isActive}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer inline-flex items-center gap-1 disabled:opacity-70 ${
                isActive
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800'
              }`}
            >
              {isResolving && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
              <span>{item.label || `${item.routeName}번`}</span>
              {item.corridor && (
                <span className={`hidden sm:inline text-[10px] ${isActive ? 'text-emerald-100' : 'text-slate-400'}`}>
                  {item.corridor}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 현재 선택 노선 요약 */}
      <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`px-3 py-1.5 rounded-xl text-center shrink-0 shadow-xs ${routeBadgeStyle}`}>
            <span className="block text-[10px] font-medium opacity-90 leading-tight">
              {routeTypeLabel}
            </span>
            <span className="block text-lg font-extrabold leading-tight">
              {route?.routeName || (isLoadingRoute ? '...' : '380')}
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

      {/* 경유 정류소 빠른 선택 (지도 마커 클릭과 양방향 동기화) */}
      {Array.isArray(stations) && stations.length > 0 && (
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="station-quick-select"
              className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>경유 정류소 선택 ({stations.length}개)</span>
            </label>

            <div className="relative flex-1 max-w-xs">
              <select
                id="station-quick-select"
                value={selectedStationId || ''}
                onChange={handleStationDropdownChange}
                aria-label="경유 정류소 드롭다운 선택"
                className="w-full h-9 pl-3 pr-8 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 appearance-none focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
              >
                {stations.map((station) => (
                  <option key={`${station.stationId}-${station.stationSeq}`} value={station.stationId}>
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
            {stations.map((station) => {
              const isSelected = station.stationId === selectedStationId;
              return (
                <button
                  key={`${station.stationId}-${station.stationSeq}`}
                  ref={isSelected ? activeStationChipRef : null}
                  type="button"
                  role="listitem"
                  onClick={() => onSelectStation?.(station)}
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
    </section>
  );
}

export default RouteSearchBar;
