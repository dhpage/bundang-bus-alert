// Only server-verified route plans may be used as evidence.
export const LOCAL_SMART_MODE_NOTICE_KO = '실제 버스 경로 확인 결과';
export function parseAssistantRouteIntent(query = '', context = {}) {
  const q = String(query).trim();
  const match = q.match(/([가-힣A-Za-z0-9.\-]+)\s*(?:->|→|=>)\s*([가-힣A-Za-z0-9.\-]+)/) ||
    q.match(/([가-힣A-Za-z0-9.\-]+?)(?:에서|부터)\s*([가-힣A-Za-z0-9.\-]+?)(?:까지|으로|로|에|\s|$)/);
  const selected = context.selectedStation;
  const location = context.userLocation;
  const origin = match?.[1] && !/^(여기|현위치|내위치|현재위치)$/.test(match[1]) ? { stationName: match[1] } :
    selected?.stationId ? { stationId: String(selected.stationId) } :
    Number.isFinite(Number(location?.lat)) && Number.isFinite(Number(location?.lng)) ? { lat: Number(location.lat), lng: Number(location.lng) } : null;
  const destination = match?.[2] ? { stationName: match[2] } : null;
  return { origin, destination };
}
export function buildAiGroundingBundle({ query = '', plan = null } = {}) {
  const candidates = Array.isArray(plan?.candidates) ? plan.candidates : [];
  const recommendedRoute = candidates[0] || null;
  const legs = recommendedRoute?.legs?.filter(leg => leg.mode === 'BUS') || [];
  const highlights = recommendedRoute ? [`추천 경로: ${legs.map(leg => leg.routeName + '번').join(' → ')}`] : [];
  const actions = legs.map(leg => ({ type: 'SELECT_ROUTE', label: `${leg.routeName}번 노선 보기`, routeId: leg.routeId, routeName: leg.routeName }));
  if (plan?.origin && plan?.destination) actions.unshift({ type: 'PLAN_ROUTE',
    label: `${plan.origin.name} → ${plan.destination.name} 경로 찾기`,
    originQuery: plan.origin.name, destinationQuery: plan.destination.name,
    originStation: plan.origin, destinationStation: plan.destination });
  const taxi = recommendedRoute?.taxiComparison;
  const comparison = taxi ? { busFareKrw: recommendedRoute.busFareKrw?.adult ?? taxi.busFareAdultKrw,
    taxiFareKrw: taxi.estimatedTaxiFareKrw, savingsKrw: taxi.savingsAdultKrw,
    busMin: recommendedRoute.totalDurationMin, taxiMin: taxi.estimatedTaxiDurationMin } : null;
  return { query, routeCandidates: candidates, recommendedRoute, highlights, actions, comparison };
}
export function buildLocalSmartAnswerKo(bundle) {
  const route = bundle?.recommendedRoute;
  if (!route) return '실제 버스 경로를 확인할 수 없습니다. 출발지와 도착지를 확인해 주세요.';
  const legs = route.legs.filter(leg => leg.mode === 'BUS');
  const text = legs.map(leg => `${leg.routeName}번 (${leg.boardStation?.stationName} → ${leg.alightStation?.stationName})`).join(' → ');
  const taxi = bundle.comparison;
  return `확인된 경로: ${text}. 예상 소요 시간은 약 ${route.totalDurationMin}분입니다.` +
    (taxi ? ` 버스 요금은 ${taxi.busFareKrw}원, 택시 예상 요금은 약 ${taxi.taxiFareKrw}원입니다.` : '');
}
export function buildLocalAiAssistantPayload() {
  return { mode: 'LOCAL_SMART', isFallbackMode: true, modeNoticeKo: LOCAL_SMART_MODE_NOTICE_KO,
    answerKo: buildLocalSmartAnswerKo(null), highlights: [], comparison: null, recommendedRoute: null, actions: [] };
}
