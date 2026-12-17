import { getDisplayStationName, getStationDisplayLabel, isYatap3DownboundException } from './mapStyles.js';
import { MARKER_Z_INDEX } from './mapMarker.js';

export function createStationMarkerDom(station, routeColor, isSelected, onClick) {
  const isTurn = station?.turnYn === 'Y';

  const rootEl = document.createElement('button');
  rootEl.type = 'button';
  rootEl.style.minWidth = '0';
  rootEl.style.minHeight = '0';
  rootEl.style.minInlineSize = '0';
  rootEl.style.minBlockSize = '0';
  rootEl.style.width = isTurn ? '24px' : '20px';
  rootEl.style.height = isTurn ? '24px' : '20px';
  rootEl.style.padding = '0';
  rootEl.style.border = 'none';
  rootEl.style.background = 'transparent';
  rootEl.style.display = 'flex';
  rootEl.style.alignItems = 'center';
  rootEl.style.justifyContent = 'center';
  rootEl.style.cursor = 'pointer';
  rootEl.style.outline = 'none';
  rootEl.style.zIndex = isSelected
    ? MARKER_Z_INDEX.STATION_SELECTED
    : isTurn
      ? MARKER_Z_INDEX.STATION_TURN
      : MARKER_Z_INDEX.STATION;

  const stationTitle = getDisplayStationName(station);
  rootEl.setAttribute('aria-label', `${stationTitle} 선택`);
  rootEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

  const innerWrap = document.createElement('span');
  innerWrap.style.position = 'relative';
  innerWrap.style.display = 'flex';
  innerWrap.style.alignItems = 'center';
  innerWrap.style.justifyContent = 'center';
  innerWrap.style.width = '100%';
  innerWrap.style.height = '100%';
  innerWrap.style.pointerEvents = 'none';
  rootEl.appendChild(innerWrap);

  const haloEl = document.createElement('span');
  haloEl.className = 'animate-ping';
  haloEl.style.position = 'absolute';
  haloEl.style.width = '24px';
  haloEl.style.height = '24px';
  haloEl.style.borderRadius = '9999px';
  haloEl.style.backgroundColor = routeColor;
  haloEl.style.opacity = '0.45';
  haloEl.style.pointerEvents = 'none';
  haloEl.style.display = isSelected ? 'block' : 'none';
  innerWrap.appendChild(haloEl);

  const dotEl = document.createElement('span');
  dotEl.style.display = 'flex';
  dotEl.style.alignItems = 'center';
  dotEl.style.justifyContent = 'center';
  dotEl.style.borderRadius = '9999px';
  dotEl.style.transition = 'all 140ms ease';
  dotEl.style.pointerEvents = 'none';

  const innerCenterEl = document.createElement('span');
  innerCenterEl.style.borderRadius = '9999px';
  innerCenterEl.style.pointerEvents = 'none';
  dotEl.appendChild(innerCenterEl);
  innerWrap.appendChild(dotEl);

  const labelEl = document.createElement('span');
  labelEl.className = isYatap3DownboundException(station)
    ? 'bundang-map-station-label bundang-map-exception-label'
    : 'bundang-map-station-label';
  labelEl.style.setProperty('--station-route-color', routeColor);
  labelEl.style.position = 'absolute';
  labelEl.style.bottom = '24px';
  labelEl.style.left = '50%';
  labelEl.style.transform = 'translateX(-50%)';
  labelEl.style.whiteSpace = 'normal';
  labelEl.style.width = 'max-content';
  labelEl.style.maxWidth = '220px';
  labelEl.style.textAlign = 'center';
  labelEl.style.pointerEvents = 'none';
  labelEl.style.borderRadius = '9999px';
  labelEl.style.padding = '3px 8px';
  labelEl.style.fontSize = '11px';
  labelEl.style.fontWeight = '700';
  labelEl.style.lineHeight = '1.2';
  labelEl.style.boxShadow = '0 4px 10px rgba(15, 23, 42, 0.25)';
  labelEl.textContent = getStationDisplayLabel(station);
  innerWrap.appendChild(labelEl);

  const applyVisualState = (selected, hovered) => {
    rootEl.style.zIndex = selected
      ? MARKER_Z_INDEX.STATION_SELECTED
      : hovered
        ? MARKER_Z_INDEX.STATION_HOVER
        : isTurn
          ? MARKER_Z_INDEX.STATION_TURN
          : MARKER_Z_INDEX.STATION;
    rootEl.setAttribute('aria-pressed', selected ? 'true' : 'false');
    haloEl.style.display = selected ? 'block' : 'none';
    labelEl.dataset.selected = selected ? 'true' : 'false';
    labelEl.dataset.turn = isTurn ? 'true' : 'false';

    if (selected) {
      dotEl.style.width = '18px';
      dotEl.style.height = '18px';
      dotEl.style.backgroundColor = '#0f172a';
      dotEl.style.border = '3px solid #ffffff';
      dotEl.style.boxShadow = `0 0 0 3px ${routeColor}, 0 4px 10px rgba(15, 23, 42, 0.35)`;
      dotEl.style.transform = 'scale(1.05)';
      innerCenterEl.textContent = isTurn ? '회' : '';
      innerCenterEl.style.width = isTurn ? 'auto' : '5px';
      innerCenterEl.style.height = isTurn ? 'auto' : '5px';
      innerCenterEl.style.backgroundColor = isTurn ? 'transparent' : '#ffffff';
      innerCenterEl.style.color = '#ffffff';
      innerCenterEl.style.fontSize = '9px';
      innerCenterEl.style.fontWeight = '800';

      labelEl.style.display = 'inline-block';
    } else if (isTurn) {
      dotEl.style.width = '16px';
      dotEl.style.height = '16px';
      dotEl.style.backgroundColor = '#eef2ff';
      dotEl.style.border = '2.5px solid #4f46e5';
      dotEl.style.boxShadow = '0 2px 6px rgba(79, 70, 229, 0.32)';
      dotEl.style.transform = hovered ? 'scale(1.18)' : 'scale(1)';
      innerCenterEl.textContent = '회';
      innerCenterEl.style.width = 'auto';
      innerCenterEl.style.height = 'auto';
      innerCenterEl.style.backgroundColor = 'transparent';
      innerCenterEl.style.color = '#4338ca';
      innerCenterEl.style.fontSize = '9px';
      innerCenterEl.style.fontWeight = '800';

      labelEl.style.display = hovered || isYatap3DownboundException(station) ? 'inline-block' : 'none';
    } else {
      dotEl.style.width = '11px';
      dotEl.style.height = '11px';
      dotEl.style.backgroundColor = '#ffffff';
      dotEl.style.border = `2.5px solid ${routeColor}`;
      dotEl.style.boxShadow = '0 1px 4px rgba(15, 23, 42, 0.28)';
      dotEl.style.transform = hovered ? 'scale(1.3)' : 'scale(1)';
      innerCenterEl.textContent = '';
      innerCenterEl.style.width = '0px';
      innerCenterEl.style.height = '0px';

      labelEl.style.display = hovered || isYatap3DownboundException(station) ? 'inline-block' : 'none';
    }
  };

  applyVisualState(isSelected, false);

  rootEl.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick?.();
  });

  return { rootEl, applyVisualState };
}

export function createUserLocationMarkerDom() {
  const rootEl = document.createElement('div');
  rootEl.style.width = '36px';
  rootEl.style.height = '36px';
  rootEl.style.display = 'flex';
  rootEl.style.alignItems = 'center';
  rootEl.style.justifyContent = 'center';
  rootEl.style.pointerEvents = 'none';
  rootEl.style.zIndex = MARKER_Z_INDEX.USER_LOCATION;
  rootEl.setAttribute('aria-label', '내 현재 위치');
  rootEl.setAttribute('role', 'img');

  const innerWrap = document.createElement('span');
  innerWrap.style.position = 'relative';
  innerWrap.style.display = 'flex';
  innerWrap.style.alignItems = 'center';
  innerWrap.style.justifyContent = 'center';
  innerWrap.style.width = '100%';
  innerWrap.style.height = '100%';
  rootEl.appendChild(innerWrap);

  const ringEl = document.createElement('span');
  ringEl.style.position = 'absolute';
  ringEl.style.width = '34px';
  ringEl.style.height = '34px';
  ringEl.style.borderRadius = '9999px';
  ringEl.style.backgroundColor = 'rgba(37, 99, 235, 0.16)';
  ringEl.style.border = '1px solid rgba(37, 99, 235, 0.34)';
  innerWrap.appendChild(ringEl);

  const pulseEl = document.createElement('span');
  pulseEl.className = 'animate-ping';
  pulseEl.style.position = 'absolute';
  pulseEl.style.width = '24px';
  pulseEl.style.height = '24px';
  pulseEl.style.borderRadius = '9999px';
  pulseEl.style.backgroundColor = 'rgba(37, 99, 235, 0.36)';
  innerWrap.appendChild(pulseEl);

  const dotEl = document.createElement('span');
  dotEl.style.position = 'relative';
  dotEl.className = 'bundang-map-user-dot';
  dotEl.style.width = '14px';
  dotEl.style.height = '14px';
  dotEl.style.borderRadius = '9999px';
  dotEl.style.backgroundColor = '#2563EB';
  dotEl.style.border = '2.5px solid #ffffff';
  dotEl.style.boxShadow = '0 2px 8px rgba(37, 99, 235, 0.55)';
  innerWrap.appendChild(dotEl);

  return rootEl;
}
