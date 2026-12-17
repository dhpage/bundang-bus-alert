// A hidden tab has no viewport. Ignore zero-size reports and resize once on
// the next visible frame, after the grid and safe-area insets have settled.
export function observeMapSize(map, container) {
  if (typeof ResizeObserver === 'undefined') return () => {};
  let frame;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (container.clientWidth && container.clientHeight) map.resize();
    });
  });
  observer.observe(container);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}

// Scroll does not bubble, so listen in capture phase for the right column
// and mobile document alike. One listener set serves every current marker.
export function bindMapDismissal(map, { menu, signals, closeMenu, closeDetails }) {
  const hideHints = () => {
    for (const entry of signals.current) entry.hideTooltip();
  };
  const dismiss = () => {
    hideHints();
    closeMenu(false);
  };
  const pointerDown = (event) => {
    if (!menu.current?.contains(event.target)) dismiss();
    if (!event.target.closest?.('.bundang-map-detail-card, [data-bus-badge], [data-signal-id]')) closeDetails();
  };
  const keyDown = (event) => {
    if (event.key !== 'Escape') return;
    dismiss();
    closeDetails();
  };
  document.addEventListener('pointerdown', pointerDown, true);
  document.addEventListener('scroll', dismiss, true);
  document.addEventListener('keydown', keyDown);
  map.on('movestart', dismiss);
  map.on('zoomstart', closeDetails);
  return () => {
    document.removeEventListener('pointerdown', pointerDown, true);
    document.removeEventListener('scroll', dismiss, true);
    document.removeEventListener('keydown', keyDown);
    map.off('movestart', dismiss);
    map.off('zoomstart', closeDetails);
    hideHints();
  };
}
