import { sanitizeDirectionText, formatDirectionLabel } from '../../services/directionLabels.js';

/**
 * Unified version labels & color palette per routeType across all UI components.
 */
export const APP_VERSION_LABEL = 'v5.0';

export function formatVersionLabel(rawVersion = '5.0.0') {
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
  return formatDirectionLabel(station.nextStationName) || formatDirectionLabel(station.directionLabel) ||
    formatDirectionLabel(station.directionText) || fallback;
}
