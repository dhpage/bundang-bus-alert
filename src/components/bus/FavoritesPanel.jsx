import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Bus, MapPin, Route, Star, Trash2 } from 'lucide-react';
import { getBusTypeTheme } from './busTheme.jsx';

export function FavoritesPanel({
  favoriteStations = [],
  favoriteRoutes = [],
  favoriteRoutePlans = [],
  onSelectStation,
  onSelectRoute,
  onSelectRoutePlan,
  onRemoveStation,
  onRemoveRoute,
  onRemoveRoutePlan,
  onClose,
}) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3 sm:p-4 space-y-4" aria-label="즐겨찾기">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-slate-900 inline-flex items-center gap-2"><Star className="w-4 h-4 text-amber-500" aria-hidden="true" />즐겨찾기</h2>
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer"><ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />검색으로</button>
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-bold text-slate-600">정류장 ({favoriteStations.length})</h3>
        {favoriteStations.length === 0 ? <p className="text-xs text-slate-500">저장한 정류장이 없습니다.</p> : (
          <ul className="divide-y divide-slate-100">
            {favoriteStations.map((station) => <li key={station.stationId} className="flex items-center gap-2 py-1">
              <button type="button" onClick={() => onSelectStation?.(station)} className="flex flex-1 min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-emerald-50 cursor-pointer">
                <MapPin className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900 break-words">{station.stationName || '정류장'}</span>{station.mobileNo && <span className="text-xs text-slate-500">{station.mobileNo}</span>}</span>
              </button>
              <button type="button" onClick={() => onRemoveStation?.(station.stationId)} aria-label={`${station.stationName || '정류장'} 즐겨찾기 삭제`} className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" aria-hidden="true" /></button>
            </li>)}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-bold text-slate-600">노선 ({favoriteRoutes.length})</h3>
        {favoriteRoutes.length === 0 ? <p className="text-xs text-slate-500">저장한 노선이 없습니다.</p> : (
          <ul className="divide-y divide-slate-100">
            {favoriteRoutes.map((route) => <li key={route.routeId} className="flex items-center gap-2 py-1">
              <button type="button" onClick={() => onSelectRoute?.(route.routeId, route)} className="flex flex-1 min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-emerald-50 cursor-pointer">
                <span className={`rounded-lg px-2 py-1 text-xs font-bold shrink-0 ${getBusTypeTheme(route.routeType).badgeClass}`}>{route.routeName || route.routeId}</span>
                <span className="min-w-0 text-xs text-slate-600 break-words">{route.startStationName && route.endStationName ? `${route.startStationName} ↔ ${route.endStationName}` : route.directionText || '노선 보기'}</span>
                <Bus className="sr-only" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => onRemoveRoute?.(route.routeId)} aria-label={`${route.routeName || route.routeId} 노선 즐겨찾기 삭제`} className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" aria-hidden="true" /></button>
            </li>)}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-bold text-slate-600">자주 찾는 경로 ({favoriteRoutePlans.length})</h3>
        {favoriteRoutePlans.length === 0 ? <p className="text-xs text-slate-500">저장한 경로가 없습니다.</p> : (
          <ul className="divide-y divide-slate-100">
            {favoriteRoutePlans.map((plan) => {
              const originLabel = plan.origin?.stationName || '출발지';
              const destLabel = plan.destination?.stationName || '도착지';
              return (
                <li key={plan.id} className="flex items-center gap-2 py-1">
                  <button
                    type="button"
                    onClick={() => onSelectRoutePlan?.(plan)}
                    className="flex flex-1 min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-emerald-50 cursor-pointer"
                  >
                    <Route className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 flex-wrap text-sm font-semibold text-slate-900 break-words">
                        <span>{originLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>{destLabel}</span>
                      </span>
                      <span className="block text-[11px] text-slate-500">
                        {plan.sortBy === 'MIN_TRANSFER' ? '최소 환승' : plan.sortBy === 'LOWEST_FARE' ? '최저 요금' : '최단 시간'}
                        {plan.passengerType === 'YOUTH' ? ' · 청소년 요금' : ''}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveRoutePlan?.(plan.id)}
                    aria-label={`${originLabel}에서 ${destLabel} 경로 즐겨찾기 삭제`}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export function FavoriteSuggestionDialog({ station, onAccept, onDismiss }) {
  const dismissRef = useRef(null);
  useEffect(() => {
    if (!station) return undefined;
    const previous = document.activeElement;
    dismissRef.current?.focus();
    function onKeyDown(event) { if (event.key === 'Escape') onDismiss?.(); }
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); previous?.focus?.(); };
  }, [station, onDismiss]);
  if (!station) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="favorite-suggestion-title" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <h2 id="favorite-suggestion-title" className="text-base font-bold leading-relaxed text-slate-900">이 버스 정류장({station.stationName || '정류장'})을 즐겨찾기에 추가할까요?</h2>
        <div className="flex justify-end gap-2">
          <button ref={dismissRef} type="button" onClick={onDismiss} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 cursor-pointer">나중에</button>
          <button type="button" onClick={onAccept} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white cursor-pointer">추가</button>
        </div>
      </div>
    </div>
  );
}
