import { Sparkles } from 'lucide-react';
import { sanitizeDirectionText } from '../../services/directionLabels.js';

/**
 * Unified version labels & color palette per routeType across all UI components.
 */
export const APP_VERSION_LABEL = 'v4.10';

export function formatVersionLabel(rawVersion = '4.10.0-beta.1') {
  if (!rawVersion) return APP_VERSION_LABEL;
  const trimmed = String(rawVersion).trim();
  if (trimmed.startsWith('v')) return trimmed.split('.')[0] + (trimmed.includes('.') && trimmed.split('.').length > 1 ? '.' + trimmed.split('.')[1] : '');
  if (/^\d/.test(trimmed)) {
    const parts = trimmed.split('.');
    return parts.length >= 2 ? `v${parts[0]}.${parts[1]}` : `v${parts[0]}`;
  }
  return APP_VERSION_LABEL;
}

export const BUS_TYPE_THEMES = {
  VILLAGE: {
    routeType: 'VILLAGE',
    shortLabel: '마을',
    fullLabel: '마을버스',
    badgeClass: 'bg-amber-400 text-slate-950 border border-amber-500',
    dotClass: 'bg-amber-400 border border-amber-500',
    pillClass: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  REGULAR: {
    routeType: 'REGULAR',
    shortLabel: '시내',
    fullLabel: '시내버스',
    badgeClass: 'bg-emerald-600 text-white border border-emerald-700',
    dotClass: 'bg-emerald-600',
    pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  WIDE: {
    routeType: 'WIDE',
    shortLabel: '광역',
    fullLabel: '광역버스',
    badgeClass: 'bg-red-600 text-white border border-red-700',
    dotClass: 'bg-red-600',
    pillClass: 'bg-red-50 text-red-700 border-red-200',
  },
  EXPRESS: {
    routeType: 'EXPRESS',
    shortLabel: '직행',
    fullLabel: '직행좌석',
    badgeClass: 'bg-red-600 text-white border border-red-700',
    dotClass: 'bg-red-600',
    pillClass: 'bg-red-50 text-red-700 border-red-200',
  },
  AIRPORT: {
    routeType: 'AIRPORT',
    shortLabel: '공항',
    fullLabel: '공항버스',
    badgeClass: 'bg-amber-900 text-white border border-amber-950',
    dotClass: 'bg-amber-900',
    pillClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  NIGHT: {
    routeType: 'NIGHT',
    shortLabel: '심야',
    fullLabel: '심야버스',
    badgeClass: 'bg-indigo-700 text-white border border-indigo-800',
    dotClass: 'bg-indigo-700',
    pillClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  OTHER: {
    routeType: 'OTHER',
    shortLabel: '버스',
    fullLabel: '기타 노선',
    badgeClass: 'bg-slate-600 text-white border border-slate-700',
    dotClass: 'bg-slate-600',
    pillClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export function getBusTypeTheme(routeType) {
  const key = typeof routeType === 'string' ? routeType.trim().toUpperCase() : 'OTHER';
  return BUS_TYPE_THEMES[key] || BUS_TYPE_THEMES.OTHER;
}

export function sanitizeDirectionLabel(value) {
  return sanitizeDirectionText(value);
}

export function formatStationDirection(station, fallback = '도착정보') {
  if (!station) return fallback;
  const next = sanitizeDirectionLabel(station.nextStationName)
    .replace(/\s*방면\s*$/, '')
    .trim();
  if (next) return `다음 정류장: ${next}`;
  const dir =
    sanitizeDirectionLabel(station.directionLabel) ||
    sanitizeDirectionLabel(station.directionText);
  if (dir) return dir.endsWith('방면') ? dir : `${dir} 방면`;
  return fallback;
}

export function BetaBadge({ className = '', size = 'sm' }) {
  const sizeCls =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10px]'
      : 'px-2.5 py-0.5 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-bold tracking-tight bg-gradient-to-r from-emerald-200 via-teal-200 to-cyan-200 text-slate-950 border border-emerald-300/80 shadow-xs ${sizeCls} ${className}`}
      title="분당 버스 알리미 v4.10 Beta"
    >
      <Sparkles className="w-3 h-3 text-emerald-900 shrink-0" aria-hidden="true" />
      <span>v4.10 Beta</span>
    </span>
  );
}
