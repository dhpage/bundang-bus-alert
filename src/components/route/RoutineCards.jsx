import { useEffect, useState } from 'react';
import { ArrowRight, Navigation, RefreshCw } from 'lucide-react';
import { planTransitRoute } from '../../services/routeFinderApi.js';

const endpoint = value => !value.stationId && value.position && ['내 위치', '현재 위치', '선택 지점'].includes(value.stationName)
  ? { position: value.position } : value;

function Routine({ plan, onStart }) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let timer;
    let controller;
    const refresh = async () => {
      clearTimeout(timer);
      controller?.abort();
      if (document.hidden) return;
      const current = new AbortController();
      controller = current;
      try {
        const result = await planTransitRoute({
          origin: endpoint(plan.origin), destination: endpoint(plan.destination),
          sortBy: plan.sortBy, signal: current.signal,
        });
        if (current.signal.aborted) return;
        const candidate = result.ok && result.serviceStatus !== 'OUT_OF_SERVICE'
          ? result.candidates.find(c => c.legs?.some(l => l.mode === 'BUS')) : null;
        setSnapshot({ candidate, message: result.serviceStatus === 'OUT_OF_SERVICE' ? '지금은 운행이 끝났어요' :
          result.reason || '지금 탈 수 있는 버스가 없어요' });
      } catch {
        if (!current.signal.aborted) setSnapshot({ message: '도착 정보를 확인하지 못했어요' });
      } finally {
        if (!current.signal.aborted) timer = setTimeout(refresh, 60000);
      }
    };
    document.addEventListener('visibilitychange', refresh);
    // Defer one tick so a discarded mount never starts a duplicate query.
    timer = setTimeout(refresh, 0);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      controller?.abort();
      clearTimeout(timer);
    };
  }, [plan, revision]);
  const candidate = snapshot?.candidate;
  const bus = candidate?.legs.find(l => l.mode === 'BUS');
  const wait = bus?.waitSec == null ? '대기 시간 미정' :
    (bus.isRealtimeWait ? '실시간' : bus.waitSource === 'TIMETABLE' ? '시간표' : '예상') +
    (bus.waitSec < 60 ? ' · 곧 도착' : ' · ' + Math.ceil(bus.waitSec / 60) + '분 후');
  return <button type="button" className="flex min-w-0 items-center gap-3 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-left text-sm text-slate-800"
    disabled={!snapshot} onClick={() => {
      if (candidate) onStart(candidate, plan.passengerType?.toLowerCase());
      else { setSnapshot(null); setRevision(n => n + 1); }
    }}>
    <span className="min-w-0 flex-1">
      <strong className="flex items-center gap-1"><span className="truncate">{plan.origin.stationName}</span>
        <ArrowRight size={16} className="shrink-0" />
        <span className="truncate">{plan.destination.stationName}</span></strong>
      <span className="mt-1 block text-xs text-slate-600">
        {bus ? bus.routeName + '번 · ' + wait + ' · 총 약 ' + Math.ceil(candidate.totalDurationSec / 60) + '분'
          : snapshot?.message || '지금 탈 수 있는 버스를 찾고 있어요…'}
      </span>
    </span>
    {snapshot && <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-emerald-700">
      {bus ? <><Navigation size={15} />바로 안내</> : <><RefreshCw size={15} />다시 시도</>}
    </span>}
  </button>;
}

export function RoutineCards({ plans, onStart }) {
  if (!plans.length) return null;
  return <section aria-label="원터치 루틴" className="mb-4 grid gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3">
    <h2 className="px-1 text-sm font-bold text-emerald-900">원터치 루틴</h2>
    {plans.slice(0, 3).map(plan => <Routine key={plan.id} plan={plan} onStart={onStart} />)}
  </section>;
}
