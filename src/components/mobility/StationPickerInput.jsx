import { useEffect, useRef, useState } from 'react';
import { point } from '../../engine/mobilityTracker.js';
import { AIRPORT_NOTICE, isAirportQuery } from '../../services/transitPolicy.js';
import { formatDirectionLabel, searchResultDirection } from '../../services/directionLabels.js';
import { searchStations } from '../../services/gbisApi.js';

export function StationPickerInput({ label, value, station, onChange, inputClass, buttonClass }) {
  const [search, setSearch] = useState(null);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  function dismiss() {
    request.current?.abort();
    setSearch(null);
  }

  async function findStops() {
    const query = value.trim();
    if (!query) return;
    request.current?.abort();
    if (isAirportQuery(query)) { setSearch({ notice: AIRPORT_NOTICE }); return; }
    const controller = new AbortController();
    request.current = controller;
    setSearch({ loading: true });
    try {
      const { stations } = await searchStations(query, { directions: 'results', signal: controller.signal });
      if (controller.signal.aborted) return;
      const unique = new Map(stations.filter(stop => stop.stationId && stop.stationName)
        .map(stop => [stop.stationId, stop]));
      setSearch({ stops: [...unique.values()] });
    } catch {
      if (!controller.signal.aborted) setSearch({ failed: true });
    }
  }

  return (
    <div className="min-w-0">
      <div className="flex items-end gap-1">
        <label className="min-w-0 flex-1">{label}
          <input className={inputClass} value={value} maxLength={80} onChange={e => {
            dismiss();
            onChange(e.target.value, null);
          }} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              findStops();
            }
            if (e.key === 'Escape') dismiss();
          }} />
        </label>
        <button type="button" className={buttonClass + ' shrink-0'} aria-label={`${label} 검색`}
          disabled={!value.trim() || search?.loading} onClick={findStops}>검색</button>
      </div>
      {station && <p className="mt-1 text-xs text-[var(--text-muted)]">
        {[formatDirectionLabel(station.direction), station.mobileNo].filter(Boolean).join(' · ')}
      </p>}
      {search && (
        <section aria-label={`${label} 검색 결과`} className="mt-1 rounded-lg border border-[var(--border-color)]">
          {search.stops?.length > 0 ? (
            <ul className="max-h-52 divide-y divide-[var(--border-color)] overflow-y-auto">
              {search.stops.map(stop => {
                const direction = searchResultDirection(stop);
                return <li key={stop.stationId}>
                  <button type="button" className="w-full break-words px-2 py-2 text-left hover:bg-[var(--input-bg)]"
                    onClick={() => {
                      dismiss();
                      onChange(stop.stationName, {
                        id: String(stop.stationId), name: stop.stationName, ...point(stop),
                        direction, mobileNo: String(stop.mobileNo ?? ''),
                      });
                    }}>
                    <span className="block font-semibold">{stop.stationName}</span>
                    <span className="block text-xs text-[var(--text-muted)]">
                      {direction || '방향 정보 미확인'}{stop.mobileNo ? ` · ${stop.mobileNo}` : ''}
                    </span>
                  </button>
                </li>;
              })}
            </ul>
          ) : <p role="status" className="p-2 text-xs text-[var(--text-muted)]">
            {search.notice || (search.loading ? '정류장 검색 중…' : search.failed ? '검색에 실패했습니다. 직접 입력할 수 있습니다.' : '검색 결과가 없습니다. 직접 입력할 수 있습니다.')}
          </p>}
        </section>
      )}
    </div>
  );
}
