import { supportedRoutes, excludedRoutes, airportRoutes } from './transitCatalog.js';

export const AIRPORT_NOTICE = 'API 최적화 및 성남시 버스 집중 지원을 위해 공항버스 안내는 v5.0부터 종료되었습니다';
export const RESTRICTED_NOTICE = '성남시 소재 운수사 또는 성남시 인가 노선만 안내합니다.';

const clean = value => String(value ?? '').normalize('NFKC').trim();
const compact = value => clean(value).replace(/\s+/g, '').toUpperCase();
const numberOf = value => compact(value).replace(/(?:번)?(?:노선|버스)?$/, '');
const supportedNumbers = new Set([...supportedRoutes.values()].map(row => row.routeName));
const excludedNumbers = new Set([...excludedRoutes.values()].filter(n => !supportedNumbers.has(n)));
const airportNumbers = new Set([...airportRoutes.values(), '5200', '5300-1']);
const airportStops = new Set(['205000280', '206000782', '206000250']);
const airportMobile = new Set(['06001', '07629', '07808']);
const cityLicense = /^(?:경기도)?성남(?:시)?$/;
const sharedCarriers = new Set(['경기고속', '대원고속']);
const localCarriers = new Set([...supportedRoutes.values()].map(row => row.companyName)
  .filter(name => !sharedCarriers.has(name)));
localCarriers.add('성남시민버스');
localCarriers.add('성남여객');

export function normalizeCarrierName(value) {
  return compact(value)
    .replace(/\((?:주|합|유)\)|주식회사|합자회사|유한회사|합명회사/g, '')
    .replace(/^(?:성남시?|서울시?|시외|경기)[-:]/, '')
    .replace(/[·._-]/g, '');
}

export function isSeongnamCarrier(companyName) {
  return clean(companyName).split(/[,/·]/).some(part => localCarriers.has(normalizeCarrierName(part)));
}

function isAirportNumber(value) {
  const number = numberOf(value).replace(/^A/, '');
  return airportNumbers.has(number) || airportRoutes.has(number) || /^5[0-5]00-\d+$/.test(number);
}

export function isAirportQuery(value) {
  const query = clean(value);
  return /공항|리무진|AIRPORT/.test(compact(query)) ||
    isAirportNumber(query) || isAirportStation({ stationId: query }) ||
    airportMobile.has(query.replace(/[\s-]/g, '')) ||
    [...query.matchAll(/(?:^|[^0-9a-z-])([an]?\d{4}(?:-\d+)?)(?![\da-z-])/gi)]
      .some(match => isAirportNumber(match[1]));
}

export function isAirportStation(station) {
  if (!station) return false;
  const id = clean(station.stationId ?? station.id);
  const mobile = clean(station.mobileNo).replace(/-/g, '');
  const name = compact(typeof station === 'string' ? station :
    station.stationName || station.stationNm || station.name || station.query);
  return airportStops.has(id) || (!id && airportMobile.has(mobile)) ||
    /공항(?:버스|리무진)|[([]공항[)\]]|(?:김포|인천)(?:국제)?공항|AIRPORTBUS/.test(name);
}

function records(route) {
  if (!route || typeof route !== 'object') return [{ routeId: route }];
  return [route, route.route, route.routeInfo, route.viaItem, route.arrivalItem].filter(Boolean);
}

export function isAirportRoute(route) {
  const rows = records(route);
  // GBIS-verified Seongnam IDs are never airport buses, even if a number collides.
  if (supportedRoutes.has(clean(rows.find(r => clean(r.routeId))?.routeId))) return false;
  return rows.some(row => {
    const id = clean(row.routeId);
    const name = row.routeName || row.routeNm || row.routeNo;
    return [row.routeTypeCd, row.routeTypeCode, row.routeType].some(type => /^(?:5[123]|AIRPORT)$/.test(compact(type))) ||
      airportRoutes.has(id) || isAirportNumber(id) || isAirportNumber(name) ||
      [name, row.routeTypeName, row.routeTypeLabel, row.companyName, row.companyNm]
        .some(text => /공항|리무진|AIRPORT/.test(compact(text))) ||
      [row.startStationName, row.endStationName, row.stStaNm, row.edStaNm, row.routeDestName].some(isAirportStation);
  });
}

export function isExcludedRouteQuery(value) {
  const key = numberOf(value);
  return excludedRoutes.has(key) || excludedNumbers.has(key);
}

// regionName lists areas served by a route. A stop in Seongnam does not establish its licence.
export function routeDecision(route) {
  if (isAirportRoute(route)) return 'airport';
  const rows = records(route);
  const id = clean(rows.find(r => clean(r.routeId))?.routeId);
  const registered = supportedRoutes.get(id);
  const licenses = rows.flatMap(r => [r.licenseRegionName, r.licenseRegion, r.licenseCity,
    r.licenseAuthority, r.authorizingAgency, r.permitRegionName, r.adminName, r.adminNm]).map(compact).filter(Boolean);
  const companies = rows.map(r => clean(r.companyName || r.companyNm || r.carrierName)).filter(Boolean);
  // 1) A Seongnam carrier is served everywhere it runs (Seoul / Yongin / Gwangju segments included).
  if (companies.some(isSeongnamCarrier)) return 'allowed';
  // 2) GBIS-verified catalogue ID, as long as live data does not name a different carrier.
  //    Shared carriers (경기고속 / 대원고속) are only allowed through this branch.
  if (registered && (!companies.length || companies.every(c => normalizeCarrierName(c) === registered.companyName))) return 'allowed';
  // Seoul joint operations may be listed under the partner carrier only.
  if (registered?.companyName === '동성교통' && companies.length &&
    companies.every(c => normalizeCarrierName(c) === '남성버스')) return 'allowed';
  // 3) Licence authority (when GBIS supplies it): only Seongnam City counts.
  if (licenses.length) return licenses.every(l => cityLicense.test(l) || l === '성남시청') ? 'allowed' : 'excluded';
  // 4) Catalogued other-region routes, or any other named carrier.
  if (excludedRoutes.has(id) || companies.length) return 'excluded';
  // 5) No evidence at all: callers treat this as not supported until GBIS routeInfo names the carrier.
  return 'unknown';
}

export const isSupportedRoute = route => routeDecision(route) === 'allowed';
export const isBlockedRoute = route => ['airport', 'excluded'].includes(routeDecision(route));

export function isBlockedTrip(trip) {
  return isAirportStation(trip?.transferStation) || trip?.legs?.some(leg =>
    isBlockedRoute(leg) || [leg.from, leg.to, leg.boardStation, leg.alightStation].some(isAirportStation) ||
    leg.passStations?.some(isAirportStation));
}

export function transitRestriction(input) {
  if (!input) return '';
  if (isAirportQuery(input.keyword) || isAirportStation(input) || isAirportRoute(input)) return AIRPORT_NOTICE;
  return isExcludedRouteQuery(input.keyword) || isBlockedRoute(input) ? RESTRICTED_NOTICE : '';
}
