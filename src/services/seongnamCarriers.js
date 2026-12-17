import { isSupportedRoute } from './transitPolicy.js';
export { isSeongnamCarrier, normalizeCarrierName } from './transitPolicy.js';

export const SEONGNAM_CARRIERS = [
  { id: 'seongnam-city-bus', label: '성남시내버스㈜', normalized: '성남시내버스' },
  { id: 'daewon-bus', label: '㈜대원버스', normalized: '대원버스' },
  { id: 'daemyung-transport', label: '㈜대명운수', normalized: '대명운수' },
  { id: 'kyunggi-express', label: '경기고속(성남 인가)', normalized: '경기고속' },
  { id: 'gwangseong-transport', label: '광성운수', normalized: '광성운수' },
  { id: 'daeil-traffic', label: '대일교통', normalized: '대일교통' },
  { id: 'migeum-village', label: '미금마을버스', normalized: '미금마을버스' },
  { id: 'bundang-village', label: '분당마을버스', normalized: '분당마을버스' },
  { id: 'seongnam-traffic', label: '성남교통', normalized: '성남교통' },
  { id: 'seongnam-village', label: '성남마을버스', normalized: '성남마을버스' },
  { id: 'seongnam-citizen', label: '성남시민버스', normalized: '성남시민버스' },
  { id: 'seongnam-passenger', label: '성남여객', normalized: '성남여객' },
  { id: 'seongnam-passenger-bus', label: '성남여객버스', normalized: '성남여객버스' },
  { id: 'sindoyang', label: '신도양', normalized: '신도양' },
  { id: 'youngsang-traffic', label: '영상교통', normalized: '영상교통' },
  { id: 'eunhaeng-village', label: '은행마을버스', normalized: '은행마을버스' },
  { id: 'jina-traffic', label: '진아교통', normalized: '진아교통' },
  { id: 'daewon-express', label: '대원고속(성남 인가)', normalized: '대원고속' },
  { id: 'dongsung', label: '동성교통', normalized: '동성교통' },
  { id: 'seongnam-auto', label: '성남여객자동차', normalized: '성남여객자동차' },
];

export function isSeongnamStation(station) {
  if (!station || typeof station !== 'object') return false;
  const region = String(station.regionName || '');
  if (region) return region.includes('성남') || region.includes('분당');

  const mobile = String(station.mobileNo || '').trim();
  if (/^(05|06|07)-?\d{3}/.test(mobile)) return true;

  const lat = Number(station.position?.lat);
  const lng = Number(station.position?.lng);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 37.33 &&
    lat <= 37.475 &&
    lng >= 127.03 &&
    lng <= 127.205
  );
}

export function filterSeongnamCarrierRoutes(routes = []) {
  if (!Array.isArray(routes)) return [];
  return routes.filter(isSupportedRoute);
}
