import { Bus, ChevronDown, ChevronUp, Gauge, X } from 'lucide-react';

export function SpeedometerPopup({ mobility }) {
  if (!(mobility?.enabled || mobility?.simulation) || !mobility.map.tracking) return null;
  const { tracker, candidates, selectedRoute, targetStop, stopsLeft, minutes, expanded, setExpanded } =
    mobility;
  const status = tracker.transferDetected
    ? '환승 확인 필요'
    : tracker.status === 'onboard'
      ? '탑승 중'
      : candidates.length
        ? '탑승 가능성 감지'
        : '위치 확인 중';
  return (
    <aside
      aria-label="실시간 속도계"
      className="fixed z-[70] right-3 bottom-20 sm:bottom-5 w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-emerald-300 bg-white shadow-xl text-slate-900 overflow-hidden"
    >
      <div className="flex items-center gap-2 p-3 bg-emerald-50">
        <Gauge className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
        <button
          type="button"
          className="flex-1 text-left flex items-center gap-2"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          <strong className="text-lg tabular-nums">
            {Math.round(tracker.position?.speedKmh || 0)} <span className="text-xs">km/h</span>
          </strong>
          <span className="text-xs font-semibold text-emerald-800">{status}</span>
          {expanded ? <ChevronDown className="w-4 h-4 ml-auto" /> : <ChevronUp className="w-4 h-4 ml-auto" />}
        </button>
        <button type="button" aria-label="속도계 접기" onClick={() => setExpanded(false)}>
          <X className="w-4 h-4" />
        </button>
      </div>
      {expanded && (
        <div className="p-3 space-y-3 text-sm max-h-[55vh] overflow-y-auto">
          {mobility.simulation && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-amber-700">개발·검증용 시뮬레이션 중</p>
              <button
                type="button"
                onClick={mobility.exitSimulation}
                className="rounded-lg border px-2 py-1 text-xs"
              >
                시뮬레이션 종료
              </button>
            </div>
          )}
          {candidates.length > 0 && (
            <div>
              <p className="text-xs text-slate-600 mb-2">탑승한 버스를 선택해 주세요</p>
              <div className="flex flex-wrap gap-2">
                {candidates.map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    onClick={() => mobility.chooseRoute(route.id)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold ${selectedRoute?.id === route.id ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-emerald-800 border-emerald-300'}`}
                  >
                    <Bus className="inline w-3.5 h-3.5 mr-1" />
                    {route.routeNo}번
                  </button>
                ))}
              </div>
            </div>
          )}
          {selectedRoute && (
            <>
              <label className="block text-xs font-bold text-slate-700">
                하차·환승 정류장 선택
                <select
                  aria-label="하차·환승 정류장 선택"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
                  value={tracker.targetStopId || ''}
                  onChange={(e) => mobility.selectTarget(e.target.value)}
                >
                  <option value="">정류장을 선택하세요</option>
                  {selectedRoute.stops.map((stop) => (
                    <option key={stop.id} value={stop.id}>
                      {stop.name}{selectedRoute.stops.filter((item) => item.name === stop.name).length > 1
                        ? ` (${stop.stationSeq ?? selectedRoute.stops.indexOf(stop) + 1}번째 정차)` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {targetStop && (
                <p className="rounded-xl bg-slate-50 p-2 text-xs font-semibold">
                  {targetStop.name} 정류장까지{' '}
                  {minutes == null ? '남은 시간 확인 중' : `약 ${minutes}분 (${stopsLeft}정거장)`}
                </p>
              )}
            </>
          )}
          {tracker.transferDetected && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3">
              <strong>환승하셨나요?</strong>
              <p className="text-xs mt-1">새로 탄 버스를 확인해 주세요.</p>
              <button
                type="button"
                className="mt-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white"
                onClick={() => mobility.confirm('transfer')}
              >
                환승 확인
              </button>
            </div>
          )}
          {tracker.prompt && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
              <p className="font-semibold">
                {tracker.prompt.stop?.name || tracker.prompt.stop?.stationName || '정류장'}{' '}
                {tracker.prompt.type === 'board'
                  ? '승차하셨나요?'
                  : tracker.prompt.type === 'transfer'
                    ? '환승하셨나요?'
                    : '하차하셨나요?'}
              </p>
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  className="rounded-lg bg-sky-700 px-3 py-2 text-xs text-white"
                  onClick={() => mobility.confirm(tracker.prompt.type)}
                >
                  확인
                </button>
                <button
                  type="button"
                  className="rounded-lg border px-3 py-2 text-xs"
                  onClick={mobility.dismissPrompt}
                >
                  나중에
                </button>
              </div>
            </div>
          )}
          {tracker.deviated && (
            <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-3">
              <p className="font-semibold">
                경로를 이탈했습니다. 현재 위치에서 돌아가는 경로를 다시 추천할까요?
              </p>
              <div className="flex gap-2 mt-2">
                {mobility.canReroute ? (
                  <button
                    type="button"
                    onClick={mobility.reroute}
                    className="rounded-lg bg-rose-700 text-white px-3 py-2 text-xs font-bold"
                  >
                    경로 다시 추천
                  </button>
                ) : (
                  <span className="text-xs">다시 추천하려면 하차 정류장을 먼저 선택해 주세요.</span>
                )}
                <button
                  type="button"
                  onClick={mobility.dismissPrompt}
                  className="rounded-lg border px-3 py-2 text-xs"
                >
                  닫기
                </button>
              </div>
            </div>
          )}
          {tracker.status === 'onboard' && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => mobility.confirm('board')}
                className="rounded-lg border border-emerald-300 px-3 py-2 text-xs font-bold"
              >
                승차 확인
              </button>
              <button
                type="button"
                onClick={() => mobility.confirm('alight')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold"
              >
                하차 확인
              </button>
            </div>
          )}
          {mobility.error && (
            <p role="status" className="text-xs text-rose-700">
              {mobility.error}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
export default SpeedometerPopup;
