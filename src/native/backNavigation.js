// The native listener is installed once. The caller supplies the latest React state.
export function handleAppBack(view, document, lastPress, now) {
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (open) {
    if (open.dispatchEvent(new Event('cancel', { cancelable: true }))) open.close();
    return 'handled';
  }
  const visible = selector => [...document.querySelectorAll(selector)]
    .find(el => el.getClientRects().length > 0 && !el.disabled);
  if (visible('[aria-label="노선 및 정류장 검색 결과"]')) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return 'handled';
  }
  const dismiss = visible('[role="dialog"] button[aria-label$="닫기"]') ||
    visible('[data-back-dismiss="popup"]') || visible('[data-back-dismiss="detail"]');
  if (dismiss) dismiss.click();
  else if (view.navigation) {
    if (view.navigation.exitPreview) view.navigation.cancelFinish();
    else view.navigation.finish();
  } else if (view.activeTab !== 'home') view.home();
  else if (view.suggestedStation) view.dismissSuggestion();
  else if (view.isFavoritesOpen) view.closeFavorites();
  else if (view.isRouteFinderOpen) view.closeFinder();
  else if (view.isAgentExpanded) view.closeAgent();
  else if (view.viewMode === 'ROUTE' && view.originStation) view.backToStation();
  else if (view.viewMode !== 'IDLE') view.clearSelection();
  else return lastPress != null && now - lastPress < 2000 ? 'exit' : 'prompt';
  return 'handled';
}
