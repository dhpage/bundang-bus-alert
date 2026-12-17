import { Bus, Download, MapPin, RefreshCw, Route as RouteIcon } from 'lucide-react';
import { usePwaInstall } from '../../hooks/usePwaInstall.js';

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

export function StatusHeader({
  activeTab, versionLabel, bundleMeta, isRouteFinderOpen, activeRoutePlan,
  viewMode, selectedStation, route, handleRefresh, isRefreshing, isLoadingRoute,
}) {
  const { canInstall, promptInstall } = usePwaInstall();
  const headerBadgeCls =
    HEADER_BADGE_CLASSES[bundleMeta.badgeTone] || HEADER_BADGE_CLASSES.slate;
  const headerDotCls =
    HEADER_DOT_CLASSES[bundleMeta.badgeTone] || HEADER_DOT_CLASSES.slate;

  return (
    <header
      className={`shrink-0 bg-emerald-700 text-white shadow-sm border-b border-emerald-800/40 ${
        activeTab !== 'home' ? 'md:hidden' : ''
      }`}
    >
      <div className="bus-header mx-auto px-4 sm:px-6 py-2.5 md:py-2.5 flex flex-wrap items-center justify-between gap-3">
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
                aria-description={bundleMeta.description}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${headerDotCls}`} aria-hidden="true" />
                {bundleMeta.label}
              </span>}
            </div>
            <p className="bus-subtitle text-xs text-emerald-100/90 truncate mt-0.5">
              성남시 버스 실시간 탐색 · 내 위치 주변 정류소 · 시간표·승차 알림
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
  );
}
