import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Wallet } from 'lucide-react';
import {
  EVENTS_KEY, FARES, LEDGER_KEY, RIDERS, deleteRide, emptyLedger, hasSelectedRideStops, kstMonth, kstTime,
  previewRideFare, saveRide, summarizeMonth, updateLedger,
} from '../../engine/fareLedger.js';
import { estimateLedgerDistance, loadLedgerRoadDistance } from '../../engine/ledgerDistance.js';
import { StationPickerInput } from './StationPickerInput.jsx';

const money = n => n.toLocaleString('ko-KR') + '원';
const box = 'rounded-2xl border border-[var(--border-color)] bg-[var(--surface)] p-4 shadow-sm sm:p-5';
const control = 'block min-w-0 w-full rounded-lg border border-[var(--border-color)] bg-[var(--input-bg)] px-2 py-2 text-base text-[var(--text-primary)]';
const button = 'rounded-lg border border-[var(--border-color)] px-3 py-2 text-sm font-semibold';
const primary = 'inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white';
const kilometers = meters => (meters / 1000).toFixed(1);

function distanceLabel(meters, source) {
  const value = `${kilometers(meters)}km`;
  if (source === 'gps') return 'GPS 기준 약 ' + value;
  if (source === 'road') return `도로 기준 약 ${value}`;
  if (source === 'estimated') return `추정 약 ${value}`;
  return value;
}

function RiderSelect({ label, value, onChange }) {
  return <label className="block text-sm">{label}
    <select aria-label={label} className={control} value={value} onChange={e => onChange(e.target.value)}>
      {Object.entries(RIDERS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  </label>;
}

function RideForm({ ledger, ride, onSave, onCancel }) {
  const [day, time] = kstTime(ride.timestamp).split('T');
  const [draft, set] = useState({ ...ride, day, time });
  const [manualKm, setManualKm] = useState(() => ride.distanceMeters == null ||
    ['road', 'estimated'].includes(ride.distanceSource) ? null : String(ride.distanceMeters / 1000));
  const [road, setRoad] = useState(null);
  const { boardStation, alightStation } = draft;
  const routeNo = draft.routeNo.trim().toUpperCase();
  const estimate = estimateLedgerDistance(boardStation, alightStation);
  const sameRide = routeNo === ride.routeNo.trim().toUpperCase() && boardStation === ride.boardStation && alightStation === ride.alightStation;
  const savedRoad = sameRide && ride.distanceSource === 'road' ? ride.distanceMeters : null;
  const currentRoad = road?.routeNo === routeNo && road.boardStation === boardStation && road.alightStation === alightStation
    ? road.meters : savedRoad;
  const isAutomatic = manualKm === null;
  const autoDistance = currentRoad ?? estimate;
  const autoSource = currentRoad != null ? 'road' : 'estimated';
  const km = isAutomatic ? autoDistance == null ? '' : kilometers(autoDistance) : manualKm;
  const { day: date, time: clock, ...row } = draft;
  const item = {
    ...row,
    timestamp: day === date && time === clock ? ride.timestamp : Date.parse(date + 'T' + clock + ':00+09:00'),
    routeNo: row.routeNo.trim(),
    distanceMeters: km === '' ? undefined : isAutomatic ? autoDistance : Math.round(Number(km) * 1000),
    distanceSource: km === '' ? undefined : isAutomatic ? autoSource : 'manual',
    amount: row.amount === '' || row.amount == null ? null : Number(row.amount),
  };
  const fare = previewRideFare(ledger, item);
  const hasStops = hasSelectedRideStops(item);
  const form = useRef(null);
  useEffect(() => { form.current.scrollIntoView({ block: 'nearest' }); }, []);
  useEffect(() => {
    if (!isAutomatic || estimate == null || !routeNo || savedRoad != null) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const meters = await loadLedgerRoadDistance(routeNo, boardStation, alightStation, { signal: controller.signal });
        if (!controller.signal.aborted && meters != null) setRoad({ routeNo, boardStation, alightStation, meters });
      } catch {
        // Keep the immediate estimate when a lookup fails.
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [routeNo, boardStation, alightStation, estimate, isAutomatic, savedRoad]);
  const field = (name, label, props) => (
    <label className="block min-w-0">{label}
      <input aria-label={label} className={control} value={draft[name] ?? ''} maxLength={80}
        onChange={e => set({ ...draft, [name]: e.target.value })} {...props} />
    </label>
  );
  return (
    <form ref={form} className={box + ' space-y-4 text-sm'} onSubmit={e => {
      e.preventDefault();
      onSave(item);
    }}>
      <h3 className="font-bold">{ride.id ? '탑승 기록 수정' : '탑승 기록 추가'}</h3>
      <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3">
        {field('day', '탑승 날짜', { type: 'date', required: true, min: '2000-01-01', max: '9999-12-31' })}
        {field('time', '탑승 시각', { type: 'time', required: true })}
        {field('routeNo', '노선번호', { required: !hasStops, maxLength: 24, placeholder: hasStops ? '선택 · 예) 60' : '예) 60' })}
        <StationPickerInput label="승차 정류장" value={draft.boardStop ?? ''} station={boardStation}
          onChange={(boardStop, boardStation) => {
            if (boardStation) setManualKm(null);
            set(previous => ({ ...previous, boardStop, boardStation }));
          }}
          inputClass={control} buttonClass={button} />
        <StationPickerInput label="하차 정류장" value={draft.alightStop ?? ''} station={alightStation}
          onChange={(alightStop, alightStation) => {
            if (alightStation) setManualKm(null);
            set(previous => ({ ...previous, alightStop, alightStation }));
          }}
          inputClass={control} buttonClass={button} />
        <label>버스 유형<select aria-label="버스 유형" className={control} value={draft.routeType} onChange={e => set({ ...draft, routeType: e.target.value })}>
          {Object.entries(FARES).map(([type, fare]) => <option key={type} value={type}>{fare.label}</option>)}
        </select></label>
        <RiderSelect label="요금 유형" value={draft.rider} onChange={rider => set({ ...draft, rider })} />
        <div>
          <label className="block">이동 거리(km)
            <input className={control} value={km} onChange={e => setManualKm(e.target.value)} type="number"
              min={0} max={1000} step={0.001} placeholder="선택" />
          </label>
          {isAutomatic && autoDistance != null && <p role="status" className="mt-1 text-xs text-[var(--text-muted)]">
            {distanceLabel(autoDistance, autoSource)}
          </p>}
          {!isAutomatic && estimate != null && <button type="button" className="mt-1 text-xs underline"
            onClick={() => setManualKm(null)}>거리 자동 계산</button>}
        </div>
        {field('amount', '요금', { type: 'number', min: 0, max: 9999999, step: 1, placeholder: '비우면 자동 계산' })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="mr-auto flex items-center gap-2"><input type="checkbox" aria-label="환승" checked={!!draft.isTransfer} onChange={e => set({ ...draft, isTransfer: e.target.checked })} />환승</label>
        {fare && <p data-ledger-fare-preview="" role="status" className="text-sm font-semibold">
          {fare.isManualFare ? '입력 요금' : '예상 요금'} {money(fare.amount)}
        </p>}
        <button type="button" className={button} onClick={onCancel}>취소</button>
        <button type="submit" className={primary}>저장</button>
      </div>
    </form>
  );
}

export function TransitLedgerPanel() {
  const [ledger, setLedger] = useState(emptyLedger);
  const [today, setToday] = useState(() => kstMonth());
  const [archive, setArchive] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const month = archive || today;
  const totals = useMemo(() => summarizeMonth(ledger.rows, month), [ledger, month]);
  const months = [...new Set([today, month, ...ledger.rows.map(r => kstMonth(r.timestamp))])].sort().reverse();

  function commit(change) {
    try {
      setLedger(updateLedger(window.localStorage, change));
      setError('');
      return true;
    } catch (e) {
      setError(e.message?.startsWith('탑승') ? e.message : '기기 저장소를 확인해 주세요. 변경 내용을 저장하지 못했습니다.');
      return false;
    }
  }

  useEffect(() => {
    let timer;
    function sync(event) {
      if (event?.type === 'storage' && ![EVENTS_KEY, LEDGER_KEY, null].includes(event.key)) return;
      setToday(kstMonth());
      commit();
      clearTimeout(timer);
      // Wake at the next KST midnight, and catch up when a suspended WebView resumes.
      const now = Date.now();
      timer = setTimeout(sync, 86400000 - ((now + 9 * 3600000) % 86400000));
    }
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    window.addEventListener('ledgerchange', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('ledgerchange', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  function save(row) {
    const item = row.id ? row : { ...row, id: crypto.randomUUID(), source: 'manual' };
    if (commit(state => saveRide(state, item))) {
      setDraft(null);
      setArchive(kstMonth(item.timestamp) === today ? null : kstMonth(item.timestamp));
    }
  }

  return (
    <div data-ledger="" className="w-full min-w-0 space-y-4 pb-16 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-black"><Wallet size={22} /> 교통 가계부</h2>
        {!draft && <button className={primary} onClick={() => setDraft({
          timestamp: archive ? Date.parse(month + '-01T09:00:00+09:00') : Date.now(), routeNo: '', rider: ledger.rider, routeType: 'REGULAR',
        })}><Plus size={16} />기록 추가</button>}
      </div>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(18rem,1fr)_minmax(0,2fr)] xl:gap-6">
      <div className="min-w-0 space-y-4 lg:sticky lg:top-5">
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0 text-sm">조회 월<select aria-label="조회 월" className={control} value={month}
          onChange={e => setArchive(e.target.value === today ? null : e.target.value)}>
          {months.map(m => <option key={m} value={m}>{m}{m === today ? ' (이번 달)' : ''}</option>)}
        </select></label>
        <RiderSelect label="기본 요금 유형" value={ledger.rider} onChange={rider => commit(s => ({ ...s, rider }))} />
      </div>
      <section className="rounded-2xl bg-emerald-900 p-5 text-white sm:p-6">
        <p className="text-sm font-semibold text-emerald-100">{month === today ? '이번 달' : month} 총 버스비</p>
        <p data-ledger-total="" className="mt-1 text-3xl font-black tabular-nums">{money(totals.total)}</p>
        <div className="mt-5 flex flex-wrap justify-between gap-2 border-t border-emerald-700 pt-3 text-sm">
          <span>탑승 {totals.count}회</span><span>환승 절약 추정액 <b data-ledger-saving="">{money(totals.saving)}</b></span>
        </div>
      </section>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        이 기기에만 저장합니다. 기본 요금 유형은 새 기록부터 적용됩니다. 성남 교통카드 기준으로 시내버스는 거리비례로 추정하며 거리 미입력 시 기본 구간으로 봅니다.
        환승은 하차 후 30분 이내(21시~다음 날 7시는 60분)에 적용합니다. 하차 시각이 없으면 승차 시각을 사용합니다. 조조 할인 등 실제 결제액과 다르면 수정해 주세요.
      </p>
      </div>
      <div className="min-w-0 space-y-4">
      {error && <p role="alert" className="text-sm font-bold">{error}</p>}
      {draft && <RideForm ledger={ledger} ride={draft} onCancel={() => setDraft(null)} onSave={save} />}
      {!totals.count && <p className={box + ' text-center text-sm'}>이 달의 탑승 기록이 없습니다. 탑승을 확정하거나 직접 추가해 보세요.</p>}
      {[...totals.days].map(([date, rows]) => (
        <section key={date} className={box}>
          <h3 className="mb-2 flex justify-between gap-2 text-sm font-bold"><time>{date}</time><span>{money(rows.reduce((n, r) => n + r.amount, 0))}</span></h3>
          {rows.map(row => (
            <article data-ledger-row="" key={row.id} className="space-y-2 border-t border-[var(--border-color)] py-3 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong>{kstTime(row.timestamp).slice(11)} · {row.routeNo || '노선 미확인'} {row.isTransfer && (row.transfer ? '환승' : '환승 미적용')}</strong>
                <b>{money(row.amount)}</b>
              </div>
              <p className="text-sm">{row.boardStop || '승차지 미입력'} → {row.alightStop || '하차지 미입력'}</p>
              {row.distanceMeters != null && <p className="text-xs text-[var(--text-muted)]">{distanceLabel(row.distanceMeters, row.distanceSource)}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-xs text-[var(--text-muted)]">{FARES[row.routeType].label} · {RIDERS[row.rider]} · {!row.isManualFare ? '예상 요금' : '직접 입력'}</span>
                <button disabled={!!draft} className={button} onClick={() => setDraft(ledger.rows.find(r => r.id === row.id))}>수정</button>
                <button disabled={!!draft} className={button} onClick={() => {
                  if (window.confirm('이 탑승 기록을 삭제할까요?')) commit(state => deleteRide(state, row.id));
                }}>삭제</button>
              </div>
            </article>
          ))}
        </section>
      ))}
      </div>
      </div>
    </div>
  );
}
