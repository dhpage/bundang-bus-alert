import { useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import { MARKER_Z_INDEX, addMapMarker } from './mapMarker.js';
import { INCIDENT_SEVERITY_META, SIGNAL_PHASE_META, SIGNAL_MIN_ZOOM, isValidLngLat } from './mapStyles.js';

export function getSignalKey(signal, index) {
  if (signal?.signalId) return String(signal.signalId);
  if (signal?.intersectionId) return String(signal.intersectionId);
  return `signal-${index}`;
}

export function useTrafficMarkers({
  mapRef, signalMarkersRef, incidentMarkersRef, safeSignals, safeIncidents,
  selectedSignalKeyRef, selectedSignalKey, setSelectedSignalKey, setSelectedBusKey,
  currentZoom, retryCount,
}) {
  // Only rebuild at the zoom threshold, not on every zoom frame.
  const showSignals = currentZoom >= SIGNAL_MIN_ZOOM;
  // 7. 지도 확대 시(zoom >= 15) 교차로 3구 신호등 미니 아이콘 렌더링 (zoom < 15 즉시 숨김)
  useEffect(() => {
    const map = mapRef.current;
    signalMarkersRef.current.forEach((entry) => {
      try {
        entry?.marker?.remove?.();
      } catch {
        // 무시
      }
    });
    signalMarkersRef.current = [];

    if (!map || !showSignals || safeSignals.length === 0) return;

    safeSignals.forEach((signal, index) => {
      if (signal?.position?.lng == null || signal?.position?.lat == null) return;
      const lng = Number(signal?.position?.lng);
      const lat = Number(signal?.position?.lat);
      if (!isValidLngLat(lng, lat)) return;

      const sigKey = getSignalKey(signal, index);
      const phaseKey = String(signal.phaseState || 'UNKNOWN').toUpperCase();
      const phaseMeta = SIGNAL_PHASE_META[phaseKey] || SIGNAL_PHASE_META.UNKNOWN;
      const remainText =
        typeof signal.remainSec === 'number' && Number.isFinite(signal.remainSec)
          ? `${Math.max(0, Math.round(signal.remainSec))}초`
          : null;
      const modeBadgeText = signal.isSimulated === true ? '주기 추정' : '실시간';
      const isInitiallySelected = selectedSignalKeyRef.current === sigKey;

      const rootEl = document.createElement('button');
      rootEl.type = 'button';
      rootEl.className = 'bundang-map-signal-marker';
      rootEl.dataset.signalId = sigKey;
      rootEl.style.boxSizing = 'border-box';
      rootEl.style.margin = '0';
      rootEl.style.minWidth = '0';
      rootEl.style.minHeight = '0';
      rootEl.style.minInlineSize = '0';
      rootEl.style.minBlockSize = '0';
      rootEl.style.display = 'inline-flex';
      rootEl.style.alignItems = 'center';
      rootEl.style.justifyContent = 'center';
      rootEl.style.padding = '2px';
      rootEl.style.borderRadius = '9999px';
      rootEl.style.backgroundColor = '#0f172a';
      rootEl.style.color = '#ffffff';
      rootEl.style.border = `1.5px solid ${phaseMeta.borderHex}`;
      rootEl.style.boxShadow = isInitiallySelected
        ? `0 0 0 3px ${phaseMeta.bgHex}, 0 4px 12px rgba(15, 23, 42, 0.48)`
        : '0 3px 8px rgba(15, 23, 42, 0.35)';
      rootEl.style.cursor = 'pointer';
      rootEl.style.outline = 'none';
      rootEl.style.zIndex = isInitiallySelected
        ? MARKER_Z_INDEX.SIGNAL_SELECTED
        : MARKER_Z_INDEX.SIGNAL;
      rootEl.setAttribute('aria-pressed', isInitiallySelected ? 'true' : 'false');

      const innerWrap = document.createElement('span');
      innerWrap.style.position = 'relative';
      innerWrap.style.display = 'inline-flex';
      innerWrap.style.alignItems = 'center';
      innerWrap.style.gap = '4px';
      innerWrap.style.pointerEvents = 'none';
      rootEl.appendChild(innerWrap);

      // 3구 신호등 미니 housing (빨강 #EF4444 / 노랑 #FACC15 / 초록 #22C55E)
      const bulbsWrap = document.createElement('span');
      bulbsWrap.style.display = 'inline-flex';
      bulbsWrap.style.alignItems = 'center';
      bulbsWrap.style.gap = '1px';
      bulbsWrap.style.padding = '1px';
      bulbsWrap.style.borderRadius = '9999px';
      bulbsWrap.style.backgroundColor = '#1e293b';

      const bulbDefs = [
        { key: 'red', hex: '#EF4444' },
        { key: 'yellow', hex: '#FACC15' },
        { key: 'green', hex: '#22C55E' },
      ];
      bulbDefs.forEach((b) => {
        const bulb = document.createElement('span');
        const active = phaseMeta.activeBulb === b.key;
        bulb.style.width = '4px';
        bulb.style.height = '4px';
        bulb.style.borderRadius = '9999px';
        bulb.style.backgroundColor = b.hex;
        bulb.style.opacity = active ? '1' : '0.24';
        if (active) {
          bulb.style.boxShadow = `0 0 6px ${b.hex}`;
        }
        bulbsWrap.appendChild(bulb);
      });
      innerWrap.appendChild(bulbsWrap);

      // 호버·포커스 시 선명하게 표시되는 교차로명·현시·잔여시간·추정/실시간 구분 툴팁
      const hoverTip = document.createElement('div');
      hoverTip.style.position = 'absolute';
      hoverTip.style.bottom = 'calc(100% + 10px)';
      hoverTip.style.left = '50%';
      hoverTip.style.transform = 'translateX(-50%)';
      hoverTip.style.display = 'none';
      hoverTip.style.whiteSpace = 'nowrap';
      hoverTip.style.padding = '5px 8px';
      hoverTip.style.borderRadius = '10px';
      hoverTip.style.backgroundColor = 'rgba(15, 23, 42, 0.96)';
      hoverTip.style.color = '#ffffff';
      hoverTip.style.border = '1px solid rgba(148, 163, 184, 0.55)';
      hoverTip.style.fontSize = '10px';
      hoverTip.style.lineHeight = '1.35';
      hoverTip.style.boxShadow = '0 6px 16px rgba(15, 23, 42, 0.45)';
      hoverTip.style.pointerEvents = 'none';
      hoverTip.style.textAlign = 'left';
      hoverTip.style.zIndex = '2';

      const line1 = document.createElement('div');
      line1.style.fontWeight = '800';
      line1.textContent = signal.intersectionName || '교차로 신호등';
      hoverTip.appendChild(line1);

      const line2 = document.createElement('div');
      line2.style.color = '#e2e8f0';
      line2.textContent = `${phaseMeta.label}${remainText ? ` · ${remainText} 남음` : ''} · ${modeBadgeText}`;
      hoverTip.appendChild(line2);
      innerWrap.appendChild(hoverTip);

      const fullDesc = `${signal.intersectionName || '교차로'} · ${phaseMeta.label}${
        remainText ? ` (${remainText})` : ''
      } · ${modeBadgeText}`;
      hoverTip.setAttribute('role', 'tooltip');
      hoverTip.setAttribute('aria-hidden', 'true');
      rootEl.setAttribute('aria-label', fullDesc);

      const showTooltip = (event) => {
        if (event.type === 'focus' && !rootEl.matches(':focus-visible')) return;
        hoverTip.style.display = 'block';
        rootEl.style.zIndex = MARKER_Z_INDEX.SIGNAL_HOVER;
      };
      const hideTooltip = () => {
        hoverTip.style.display = 'none';
        rootEl.style.zIndex =
          selectedSignalKeyRef.current === sigKey
            ? MARKER_Z_INDEX.SIGNAL_SELECTED
            : MARKER_Z_INDEX.SIGNAL;
      };

      rootEl.addEventListener('mouseenter', showTooltip);
      rootEl.addEventListener('mouseleave', hideTooltip);
      rootEl.addEventListener('focus', showTooltip);
      rootEl.addEventListener('blur', hideTooltip);
      rootEl.addEventListener('click', (event) => {
        event.stopPropagation();
        hideTooltip();
        setSelectedBusKey(null);
        setSelectedSignalKey((prev) => (prev === sigKey ? null : sigKey));
      });

      const marker = addMapMarker(map, maplibregl, rootEl, [lng, lat]);
      signalMarkersRef.current.push({ marker, rootEl, hideTooltip, sigKey, phaseMeta });
    });
  }, [safeSignals, showSignals, retryCount]);

  useEffect(() => {
    signalMarkersRef.current.forEach(({ rootEl, sigKey, phaseMeta }) => {
      if (!rootEl) return;
      const isSelected = selectedSignalKey === sigKey;
      rootEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      rootEl.style.boxShadow = isSelected
        ? `0 0 0 3px ${phaseMeta.bgHex}, 0 4px 12px rgba(15, 23, 42, 0.48)`
        : '0 3px 8px rgba(15, 23, 42, 0.35)';
      if (rootEl.style.zIndex !== MARKER_Z_INDEX.SIGNAL_HOVER) {
        rootEl.style.zIndex = isSelected
          ? MARKER_Z_INDEX.SIGNAL_SELECTED
          : MARKER_Z_INDEX.SIGNAL;
      }
    });
  }, [selectedSignalKey, showSignals, safeSignals, retryCount]);

  // 8. 추후 확장용 돌발정보(NormalizedIncident[]) 오버레이 마커
  useEffect(() => {
    const map = mapRef.current;
    incidentMarkersRef.current.forEach((marker) => {
      try {
        marker.remove();
      } catch {
        // 무시
      }
    });
    incidentMarkersRef.current = [];
    if (!map || safeIncidents.length === 0) return;

    safeIncidents.forEach((incident) => {
      const lng = Number(incident?.position?.lng);
      const lat = Number(incident?.position?.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

      const sevKey = String(incident.severity || 'MODERATE').toUpperCase();
      const sevMeta = INCIDENT_SEVERITY_META[sevKey] || INCIDENT_SEVERITY_META.MODERATE;

      const el = document.createElement('div');
      el.style.display = 'inline-flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.width = '22px';
      el.style.height = '22px';
      el.style.borderRadius = '9999px';
      el.style.backgroundColor = sevMeta.bgHex;
      el.style.color = sevMeta.textHex;
      el.style.border = '2px solid #ffffff';
      el.style.fontSize = '12px';
      el.style.fontWeight = '900';
      el.style.boxShadow = '0 3px 8px rgba(15, 23, 42, 0.35)';
      el.style.zIndex = MARKER_Z_INDEX.INCIDENT;
      el.textContent = '!';
      el.title = `${incident.title || '도로 돌발정보'}${
        incident.description ? ` - ${incident.description}` : ''
      }`;

      const marker = addMapMarker(map, maplibregl, el, [lng, lat]);
      incidentMarkersRef.current.push(marker);
    });
  }, [safeIncidents, retryCount]);

}
