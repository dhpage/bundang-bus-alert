import { BellRing, MapPin, Volume2, X } from 'lucide-react';
import { getBusTypeTheme } from './busTheme.jsx';

export function AlertToastBanner({
  alerts = [],
  onDismiss,
  onDismissAll,
  onSelectAlert,
  className = '',
}) {
  const list = Array.isArray(alerts) ? alerts : [];
  if (list.length === 0) return null;

  return (
    <div
      role="region"
      aria-live="assertive"
      aria-label="실시간 승차 접근 알림"
      className={`space-y-2 ${className}`}
    >
      {list.length > 1 && onDismissAll && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onDismissAll}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-white hover:bg-slate-700 transition cursor-pointer"
          >
            알림 {list.length}건 모두 닫기
          </button>
        </div>
      )}

      {list.map((alert) => {
        const theme = getBusTypeTheme(alert.routeType);
        const isUrgent = alert.stopsAway !== null && alert.stopsAway <= 1;

        return (
          <div
            key={alert.id}
            className={`rounded-2xl border shadow-lg px-4 py-3 flex items-start justify-between gap-3 transition ${
              isUrgent
                ? 'bg-amber-50 border-amber-400 text-slate-900 ring-2 ring-amber-400/40'
                : 'bg-white border-emerald-300 text-slate-900 ring-1 ring-emerald-500/20'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectAlert?.(alert)}
              disabled={!onSelectAlert}
              className={`flex items-start gap-3 min-w-0 flex-1 text-left ${
                onSelectAlert ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  isUrgent
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                <BellRing className="w-4.5 h-4.5 animate-bounce" aria-hidden="true" />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {alert.routeName && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${theme.badgeClass}`}
                    >
                      {alert.routeName}
                    </span>
                  )}
                  {alert.stopsAway !== null && alert.stopsAway !== undefined && (
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        isUrgent
                          ? 'bg-red-600 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {alert.stopsAway === 0 ? '진입 중' : `${alert.stopsAway}정거장 전`}
                    </span>
                  )}
                  <span className="text-xs font-bold text-slate-900">{alert.title}</span>
                </div>

                <p className="text-xs text-slate-700 leading-snug">{alert.message}</p>

                <div className="flex items-center gap-2.5 text-[11px] text-slate-500 flex-wrap">
                  {alert.stationName && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                      {alert.stationName}
                    </span>
                  )}
                  {alert.etaText && (
                    <span className="font-semibold text-emerald-700">{alert.etaText}</span>
                  )}
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <Volume2 className="w-3 h-3" aria-hidden="true" />
                    알림음·진동
                  </span>
                </div>
              </div>
            </button>

            {onDismiss && (
              <button
                type="button"
                onClick={() => onDismiss(alert.id)}
                aria-label="알림 닫기"
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default AlertToastBanner;
