import { useState } from 'react';
import {
  Bell,
  Building2,
  ChevronDown,
  ChevronUp,
  MapPin,
  Route,
  TrafficCone,
  Trash2,
} from 'lucide-react';
import { SEONGNAM_CARRIERS } from '../../services/index.js';
import { getArrivalWatchKey } from '../../engine/notification.js';
import { BUS_TYPE_THEMES, DevBadge, getBusTypeTheme } from './busTheme.jsx';

const LEGEND_ITEMS = [
  BUS_TYPE_THEMES.VILLAGE,
  BUS_TYPE_THEMES.REGULAR,
  BUS_TYPE_THEMES.WIDE,
  BUS_TYPE_THEMES.AIRPORT,
];

export function IdleMenuPanel({
  watchEntries = [],
  onRemoveWatch,
  onSelectWatchedStation,
  nearbyStationCount = 0,
  onOpenRouteFinder = null,
  renderSearchBar = null,
  className = '',
}) {
  const [carriersExpanded, setCarriersExpanded] = useState(false);

  const activeWatches = Array.isArray(watchEntries) ? watchEntries : [];

  return (
    <section
      aria-label="분당 버스 알리미 Dev 대기 메뉴"
      className={`space-y-3 ${className}`}
    >
      {typeof renderSearchBar === 'function' ? renderSearchBar() : null}

      {/* 카카오버스형 간결 안내 카드 (IDLE 모드: 버스 위치/도착시간 미표시) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5 text-emerald-600" aria-hidden="true" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900">
                정류소 · 노선을 선택해 시작하세요
              </h2>
              <DevBadge size="xs" />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              지도에서 버스 정류장을 클릭하면 정차 노선과 도착 예정 시간이 표시됩니다
            </p>
            {nearbyStationCount > 0 && (
              <p className="text-[11px] font-medium text-emerald-700 pt-0.5">
                현재 지도 영역에 성남시 정류장 {nearbyStationCount}개가 표시 중입니다.
              </p>
            )}
          </div>
        </div>

        {typeof onOpenRouteFinder === 'function' && (
          <button
            type="button"
            onClick={onOpenRouteFinder}
            aria-label="경로 찾기 모드 열기"
            className="w-full flex items-center justify-between gap-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3.5 py-2.5 text-xs font-bold text-emerald-800 transition cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Route className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>경로 찾기 · 예상 택시비 비교</span>
            </span>
            <span className="text-[11px] font-semibold text-emerald-700">바로 열기 →</span>
          </button>
        )}

        {/* 4대 버스 유형 색상 안내 */}
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 space-y-2">
          <p className="text-[11px] font-semibold text-slate-500">
            성남·분당 버스 유형별 색상 구분
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {LEGEND_ITEMS.map((item) => (
              <span
                key={item.routeType}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200/90 px-2.5 py-1 rounded-lg"
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.dotClass}`}
                  aria-hidden="true"
                />
                <span>{item.fullLabel}</span>
              </span>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-0.5">
            <TrafficCone className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            <span>지도를 줌 15 이상 확대하면 교차로 신호등 상태도 함께 표시됩니다.</span>
          </p>
        </div>

        {/* 지원 17개 성남시 소속 운수사 배지 목록 (접기/펼치기) */}
        <div className="border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setCarriersExpanded((prev) => !prev)}
            aria-expanded={carriersExpanded}
            className="w-full flex items-center justify-between gap-2 text-left py-1 text-xs font-semibold text-slate-700 hover:text-emerald-700 transition cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>지원 성남시 소속 운수사 ({SEONGNAM_CARRIERS.length}곳)</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <span>{carriersExpanded ? '접기' : '펼쳐보기'}</span>
              {carriersExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </span>
          </button>

          {carriersExpanded && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {SEONGNAM_CARRIERS.map((carrier) => (
                <span
                  key={carrier.id}
                  className="text-[11px] font-medium px-2 py-1 rounded-lg bg-slate-50 text-slate-700 border border-slate-200/80"
                >
                  {carrier.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 현재 켜둔 승차 알림 요약 (있을 때만 표시) */}
      {activeWatches.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200/90 shadow-xs p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
              <span>켜둔 승차 알림 ({activeWatches.length}건)</span>
            </h3>
            <span className="text-[11px] text-amber-700 font-medium">
              승차 접근 자동 알림
            </span>
          </div>

          <ul className="space-y-1.5">
            {activeWatches.map((watch) => {
              const theme = getBusTypeTheme(watch.routeType);
              const watchKey = getArrivalWatchKey(watch);
              return (
                <li
                  key={watchKey}
                  className="rounded-xl bg-amber-50/70 border border-amber-200/70 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelectWatchedStation?.(watch)}
                    className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-85"
                  >
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 ${theme.badgeClass}`}
                    >
                      {watch.routeName}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {watch.stationName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {watch.completed
                          ? '알림 완료'
                          : watch.lastNotifiedStops && Number.isFinite(watch.lastNotifiedStops)
                            ? `${watch.lastNotifiedStops}정거장 전 알림 발송됨`
                            : '승차 알림 대기 중'}
                      </p>
                    </div>
                  </button>

                  {onRemoveWatch && (
                    <button
                      type="button"
                      onClick={() => onRemoveWatch(watch)}
                      aria-label={`${watch.routeName}번 승차 알림 해제`}
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

export default IdleMenuPanel;
