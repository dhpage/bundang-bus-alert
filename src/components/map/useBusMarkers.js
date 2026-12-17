import { useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import { MARKER_Z_INDEX, addMapMarker } from './mapMarker.js';
import {
  computeDeclutteredBusLayout, busMarkerGeometry, extractPlateLast4, formatSpeedLabel,
  getCrowdingMeta, getRouteTypeMeta, mapPointName,
} from './mapStyles.js';

function createBusSvgElement() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.3');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flexShrink = '0';

  const body = document.createElementNS(ns, 'rect');
  body.setAttribute('x', '4');
  body.setAttribute('y', '3');
  body.setAttribute('width', '16');
  body.setAttribute('height', '15');
  body.setAttribute('rx', '3');
  svg.appendChild(body);

  const divider = document.createElementNS(ns, 'path');
  divider.setAttribute('d', 'M4 11h16');
  svg.appendChild(divider);

  const legL = document.createElementNS(ns, 'path');
  legL.setAttribute('d', 'M7 18v2');
  svg.appendChild(legL);

  const legR = document.createElementNS(ns, 'path');
  legR.setAttribute('d', 'M17 18v2');
  svg.appendChild(legR);

  return svg;
}

function createBearingArrowElement(bearing) {
  const ns = 'http://www.w3.org/2000/svg';
  const wrap = document.createElement('span');
  wrap.style.display = 'inline-flex';
  wrap.style.alignItems = 'center';
  wrap.style.justifyContent = 'center';
  wrap.style.width = '14px';
  wrap.style.height = '14px';
  wrap.style.borderRadius = '9999px';
  wrap.style.backgroundColor = 'rgba(15, 23, 42, 0.22)';
  wrap.style.flexShrink = '0';

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.transform = `rotate(${Math.round(bearing)}deg)`;

  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', '8,2 13,13 8,10.5 3,13');
  poly.setAttribute('fill', 'currentColor');
  svg.appendChild(poly);
  wrap.appendChild(svg);

  return wrap;
}

export function useBusMarkers({
  mapRef, busMarkersRef, safeViewMode, visibleBuses, selectedBusKey,
  setSelectedBusKey, setSelectedSignalKey, currentZoom, retryCount, theme,
}) {
  // 6. 실시간 버스 위치 마커 (순수 분산 배치 computeDeclutteredBusLayout + 마커 재사용 + 실제 도로 기준점 및 SVG 연결선)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || safeViewMode === 'IDLE') {
      busMarkersRef.current.forEach(({ marker, rootEl }) => {
        try { marker.remove(); } catch { rootEl.remove(); }
      });
      busMarkersRef.current.clear();
      return;
    }

    const layouts = computeDeclutteredBusLayout(visibleBuses, {
      zoom: currentZoom,
      project: (coord) => {
        try {
          return map.project(coord);
        } catch {
          return null;
        }
      },
    });

    const activeKeys = new Set();
    // Badge, line and origin all live in the same MapLibre marker. Re-project
    // the GeoJSON endpoint while the camera is moving, including fractional zoom.
    function syncGeometry(entry) {
      const { rootEl, item, badgeBtn, svgEl, lineEl, baseDot } = entry;
      const { realCoord, displayCoord, dx, dy, connector } = busMarkerGeometry(item, map);
      rootEl.dataset.realCoord = JSON.stringify(realCoord);
      rootEl.dataset.displayCoord = JSON.stringify(displayCoord);
      rootEl.dataset.offset = String(!!connector);
      badgeBtn.style.left = dx + 'px';
      badgeBtn.style.top = dy + 'px';
      if (connector) {
        lineEl.dataset.busConnector = JSON.stringify(connector);
        if (svgEl.parentNode !== rootEl) rootEl.prepend(svgEl, baseDot);
      } else {
        svgEl?.remove();
        baseDot?.remove();
      }
    }

    layouts.forEach((item) => {
      const { key, bus, coord, dx, dy } = item;

      const isSelected = selectedBusKey === key;
      const crowdingMeta = getCrowdingMeta(bus.crowding);
      const busRouteMeta = getRouteTypeMeta(bus);
      const plateLast4 = extractPlateLast4(bus.vehicleNo);
      const speedLabel = formatSpeedLabel(bus.position?.speedKmh);
      const bearing = Number(bus.position?.bearing);
      const hasBearing = bus.position?.bearing != null && Number.isFinite(bearing);

      let entry = busMarkersRef.current.get(key);
      let rootEl;
      let marker;

      if (entry) {
        rootEl = entry.rootEl;
        marker = entry.marker;
        try {
          marker.setLngLat(coord);
        } catch {
          // Drop this key in the sweep instead of showing the old location.
          return;
        }
      } else {
        rootEl = document.createElement('div');
        // MapLibre owns the root's absolute positioning and transform.
        rootEl.dataset.busMarker = key;
        rootEl.style.position = 'absolute';
        rootEl.style.width = '0px';
        rootEl.style.height = '0px';
        rootEl.style.overflow = 'visible';
        rootEl.style.pointerEvents = 'none';

        marker = addMapMarker(map, maplibregl, rootEl, coord);

        entry = { marker, rootEl, badgeBtn: null, coord };
        busMarkersRef.current.set(key, entry);
      }

      entry.coord = coord;
      entry.item = item;
      activeKeys.add(key);
      rootEl.style.zIndex = isSelected ? MARKER_Z_INDEX.BUS_SELECTED : MARKER_Z_INDEX.BUS;

      const ariaDesc = [
        `${bus.routeName || ''}번(${busRouteMeta.label}) 버스`,
        bus.vehicleNo ? `차량 ${bus.vehicleNo}` : '',
        `혼잡도 ${crowdingMeta.label}`,
        speedLabel ? `속력 ${speedLabel}` : '',
        bus.isLowFloor ? '저상버스' : '',
        bus.isLastBus ? '막차' : '',
        bus.currentStationName ? `현재 ${mapPointName(bus.currentStationName)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');


      const isStationMode = safeViewMode === 'STATION';
      const pillBg = isStationMode ? busRouteMeta.markerBgHex : crowdingMeta.bgHex;
      const pillText = isStationMode ? busRouteMeta.markerTextHex : crowdingMeta.textHex;
      const ringShadow = isStationMode ? 'rgba(15, 23, 42, 0.28)' : crowdingMeta.ringHex;

      // Build the next frame off-DOM. Large clusters can exceed 60 px in any direction.
      entry.svgEl = entry.lineEl = entry.baseDot = null;
      if (dx !== 0 || dy !== 0) {
        const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const padX = Math.max(60, Math.abs(dx) + 4);
        const padY = Math.max(60, Math.abs(dy) + 4);
        svgEl.setAttribute('width', String(2 * padX));
        svgEl.setAttribute('height', String(2 * padY));
        svgEl.setAttribute('viewBox', [60 - padX, 60 - padY, 2 * padX, 2 * padY].join(' '));
        svgEl.style.position = 'absolute';
        svgEl.style.left = -padX + 'px';
        svgEl.style.top = -padY + 'px';
        svgEl.style.overflow = 'visible';
        svgEl.style.pointerEvents = 'none';
        svgEl.style.zIndex = '1';

        const lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        entry.lineEl = lineEl;
        lineEl.setAttribute('x1', '60');
        lineEl.setAttribute('y1', '60');
        lineEl.setAttribute('x2', String(60 + dx));
        lineEl.setAttribute('y2', String(60 + dy));
        lineEl.setAttribute('stroke', busRouteMeta.colorHex || '#16a34a');
        lineEl.setAttribute('stroke-width', '2');
        lineEl.style.filter = 'drop-shadow(0 0 1px white)';
        lineEl.setAttribute('stroke-dasharray', '3,2');
        lineEl.setAttribute('stroke-opacity', '0.85');
        svgEl.appendChild(lineEl);
        entry.svgEl = svgEl;

        const baseDot = document.createElement('div');
        baseDot.style.position = 'absolute';
        baseDot.style.left = '-3.5px';
        baseDot.style.top = '-3.5px';
        baseDot.style.width = '7px';
        baseDot.style.height = '7px';
        baseDot.style.borderRadius = '9999px';
        baseDot.style.backgroundColor = busRouteMeta.markerBgHex;
        baseDot.style.border = '1.5px solid #ffffff';
        baseDot.style.boxShadow = '0 1px 4px rgba(15, 23, 42, 0.35)';
        baseDot.style.pointerEvents = 'none';
        baseDot.style.zIndex = '2';
        entry.baseDot = baseDot;
      }

      // 2) 클릭 가능한 버스 배지 버튼 (pointer-events: auto)
      const badgeBtn = entry.badgeBtn || document.createElement('button');
      if (!entry.badgeBtn) {
        entry.badgeBtn = badgeBtn;
        badgeBtn.addEventListener('mouseenter', () => {
          if (entry.pillEl) entry.pillEl.style.transform = 'scale(1.06)';
          rootEl.style.zIndex = entry.isSelected ? MARKER_Z_INDEX.BUS_SELECTED : MARKER_Z_INDEX.BUS_HOVER;
        });
        badgeBtn.addEventListener('mouseleave', () => {
          if (entry.pillEl) entry.pillEl.style.transform = 'none';
          rootEl.style.zIndex = entry.isSelected ? MARKER_Z_INDEX.BUS_SELECTED : MARKER_Z_INDEX.BUS;
        });
        badgeBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          setSelectedSignalKey(null);
          setSelectedBusKey(key);
          try { map.easeTo({ center: entry.coord, duration: 400 }); } catch { /* map disposed */ }
        });

      }
      entry.isSelected = isSelected;
      badgeBtn.setAttribute('data-bus-badge', '');
      badgeBtn.setAttribute('aria-label', ariaDesc);
      badgeBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      badgeBtn.replaceChildren();
      badgeBtn.type = 'button';
      badgeBtn.style.position = 'absolute';
      badgeBtn.style.transform = 'translate(-50%, -50%)';
      badgeBtn.style.minWidth = '0';
      badgeBtn.style.minHeight = '0';
      badgeBtn.style.minInlineSize = '0';
      badgeBtn.style.minBlockSize = '0';
      badgeBtn.style.display = 'inline-flex';
      badgeBtn.style.flexDirection = 'column';
      badgeBtn.style.alignItems = 'center';
      badgeBtn.style.padding = '0';
      badgeBtn.style.border = 'none';
      badgeBtn.style.background = 'transparent';
      badgeBtn.style.cursor = 'pointer';
      badgeBtn.style.outline = 'none';
      badgeBtn.style.pointerEvents = 'auto';
      badgeBtn.style.zIndex = '10';

      const pillEl = document.createElement('div');
      entry.pillEl = pillEl;
      pillEl.style.display = 'inline-flex';
      pillEl.style.alignItems = 'center';
      pillEl.style.gap = '4px';
      pillEl.style.padding = '3px 7px';
      pillEl.style.borderRadius = '9999px';
      pillEl.style.backgroundColor = pillBg;
      pillEl.style.color = pillText;
      pillEl.style.border = isSelected ? '2.5px solid #0f172a' : '2px solid #ffffff';
      pillEl.style.boxShadow = isSelected
        ? `0 0 0 4px ${ringShadow}, 0 8px 18px rgba(15, 23, 42, 0.35)`
        : '0 3px 10px rgba(15, 23, 42, 0.28)';
      pillEl.style.fontSize = '11px';
      pillEl.style.fontWeight = '800';
      pillEl.style.lineHeight = '1.1';
      pillEl.style.whiteSpace = 'nowrap';

      pillEl.appendChild(createBusSvgElement());

      if (isStationMode) {
        const routeSpan = document.createElement('span');
        routeSpan.style.fontVariantNumeric = 'tabular-nums';
        routeSpan.textContent = bus.routeName ? `${bus.routeName}` : plateLast4;
        pillEl.appendChild(routeSpan);

        const crowdingDot = document.createElement('span');
        crowdingDot.style.width = '7px';
        crowdingDot.style.height = '7px';
        crowdingDot.style.borderRadius = '9999px';
        crowdingDot.style.backgroundColor = crowdingMeta.bgHex;
        crowdingDot.style.border = '1px solid #ffffff';
        crowdingDot.style.flexShrink = '0';
        pillEl.appendChild(crowdingDot);
      } else {
        const typeDot = document.createElement('span');
        typeDot.style.width = '6px';
        typeDot.style.height = '6px';
        typeDot.style.borderRadius = '9999px';
        typeDot.style.backgroundColor = busRouteMeta.markerBgHex;
        typeDot.style.border = '1px solid rgba(255,255,255,0.85)';
        typeDot.style.flexShrink = '0';
        pillEl.appendChild(typeDot);

        const plateSpan = document.createElement('span');
        plateSpan.style.fontVariantNumeric = 'tabular-nums';
        plateSpan.style.letterSpacing = '-0.02em';
        plateSpan.textContent = plateLast4;
        pillEl.appendChild(plateSpan);
      }

      if (bus.isLowFloor === true) {
        const lowFloorBadge = document.createElement('span');
        lowFloorBadge.style.backgroundColor = 'rgba(255, 255, 255, 0.94)';
        lowFloorBadge.style.color = '#0f172a';
        lowFloorBadge.style.borderRadius = '9999px';
        lowFloorBadge.style.padding = '1px 4px';
        lowFloorBadge.style.fontSize = '9px';
        lowFloorBadge.style.fontWeight = '800';
        lowFloorBadge.style.lineHeight = '1.1';
        lowFloorBadge.textContent = '저상';
        pillEl.appendChild(lowFloorBadge);
      }

      if (bus.isLastBus === true) {
        const lastBusBadge = document.createElement('span');
        lastBusBadge.style.backgroundColor = '#0f172a';
        lastBusBadge.style.color = '#fde047';
        lastBusBadge.style.borderRadius = '9999px';
        lastBusBadge.style.padding = '1px 4px';
        lastBusBadge.style.fontSize = '9px';
        lastBusBadge.style.fontWeight = '800';
        lastBusBadge.style.lineHeight = '1.1';
        lastBusBadge.textContent = '막차';
        pillEl.appendChild(lastBusBadge);
      }

      if (hasBearing) {
        pillEl.appendChild(createBearingArrowElement(bearing));
      }

      badgeBtn.appendChild(pillEl);

      if (speedLabel !== null) {
        const speedChip = document.createElement('span');
        speedChip.style.position = 'absolute';
        speedChip.style.top = 'calc(100% + 2px)';
        speedChip.style.left = '50%';
        speedChip.style.transform = 'translateX(-50%)';
        speedChip.style.padding = '1px 5px';
        speedChip.style.borderRadius = '9999px';
        speedChip.style.backgroundColor = 'rgba(15, 23, 42, 0.88)';
        speedChip.style.color = '#f8fafc';
        speedChip.style.border = '1px solid rgba(255, 255, 255, 0.65)';
        speedChip.style.fontSize = '9px';
        speedChip.style.fontWeight = '700';
        speedChip.style.lineHeight = '1.15';
        speedChip.style.fontVariantNumeric = 'tabular-nums';
        speedChip.style.whiteSpace = 'nowrap';
        speedChip.textContent = speedLabel;
        badgeBtn.appendChild(speedChip);
      }

      const pointerTip = document.createElement('span');
      pointerTip.style.position = 'absolute';
      pointerTip.style.top = 'calc(100% - 4px)';
      pointerTip.style.left = '50%';
      pointerTip.style.width = '7px';
      pointerTip.style.height = '7px';
      pointerTip.style.backgroundColor = pillBg;
      pointerTip.style.borderRight = isSelected ? '2px solid #0f172a' : '1.5px solid #ffffff';
      pointerTip.style.borderBottom = isSelected ? '2px solid #0f172a' : '1.5px solid #ffffff';
      pointerTip.style.transform = 'translateX(-50%) rotate(45deg)';
      pointerTip.style.display = speedLabel !== null ? 'none' : 'block';
      pointerTip.style.pointerEvents = 'none';
      badgeBtn.appendChild(pointerTip);
      rootEl.replaceChildren(badgeBtn);
      syncGeometry(entry);
    });

    // 목록에서 사라진 버스 마커 정리
    busMarkersRef.current.forEach((entry, key) => {
      if (!activeKeys.has(key)) {
        try {
          entry.marker.remove();
        } catch {
          entry.rootEl.remove();
        }
        busMarkersRef.current.delete(key);
      }
    });
    const syncCamera = () => {
      for (const entry of busMarkersRef.current.values()) {
        if (entry.lineEl) syncGeometry(entry);
      }
    };
    map.on('move', syncCamera);
    return () => { map.off('move', syncCamera); };
  }, [safeViewMode, visibleBuses, selectedBusKey, currentZoom, retryCount, theme]);
}
