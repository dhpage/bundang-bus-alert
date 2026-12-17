import { isAirportStation, isAirportQuery, isBlockedRoute } from '../../../src/services/transitPolicy.js';
// Server-only fallback to the public route and stop data on 경기버스정보.
// Never forward the data.go.kr service key or cache the live bus positions.

const GBIS_PUBLIC_URL = 'https://www.gbis.go.kr/gbis2014/schBusAPI.action';

async function query(params, { signal, fetchImpl = fetch, timeoutMs = 3500 } = {}) {
  const effectiveFetch = fetchImpl || globalThis.fetch;
  if (typeof effectiveFetch !== 'function') {
    throw new Error('Fetch API unavailable for GBIS public query');
  }
  const response = await effectiveFetch(GBIS_PUBLIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'application/json',
    },
    body: new URLSearchParams(params).toString(),
    signal: signal || AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('GBIS public HTTP error');
  const data = await response.json();
  if (!data?.success || !data.result) throw new Error('GBIS public result unavailable');
  return data.result;
}

function station(row) {
  // The GBIS web map uses EPSG:3857 metres, while the OpenAPI returns degrees.
  const radians = 180 / Math.PI;
  const lonNum = Number(row.lon);
  const latNum = Number(row.lat);
  return {
    stationId: row.stationId != null ? String(row.stationId).trim() : '',
    stationName: row.stationNm || row.stationName || '',
    mobileNo: row.stationNo || row.mobileNo || '',
    regionName: row.gnm || row.districtGnm || row.regionName || '',
    centerYn: row.centerYn || 'N',
    x:
      row.lon && Number.isFinite(lonNum) && lonNum !== 0
        ? Math.abs(lonNum) <= 180
          ? lonNum
          : (lonNum / 6378137) * radians
        : null,
    y:
      row.lat && Number.isFinite(latNum) && latNum !== 0
        ? Math.abs(latNum) <= 90
          ? latNum
          : Math.atan(Math.sinh(latNum / 6378137)) * radians
        : null,
  };
}

export async function getPublicRouteBundle(routeId, { signal, fetchImpl, timeoutMs } = {}) {
  const cleanRouteId = String(routeId || '').trim();
  if (isBlockedRoute(cleanRouteId)) throw new Error('Unsupported route');
  if (!/^\d{1,12}$/.test(cleanRouteId)) throw new Error('Invalid GBIS route id');
  const { gg, estimateTime } = await query(
    { cmd: 'searchRouteJson', routeId: cleanRouteId },
    { signal, fetchImpl, timeoutMs }
  );
  const route = gg?.route;
  if (!route || String(route.routeId) !== cleanRouteId) throw new Error('GBIS route mismatch');
  const rawInfo = {
    provider: 'GBIS_PUBLIC',
    routeId: cleanRouteId,
    routeName: route.routeNm ?? route.routeName ?? '',
    routeTypeCd: gg.routeTypeCd ?? route.routeTypeCd ?? '',
    routeTypeName: gg.routeTypeNm ?? route.routeTypeNm ?? '',
    companyName: route.companyNm ?? route.companyName ?? '',
    regionName: route.region ?? route.regionName ?? '',
    turnSeq: route.turnSeq ?? '',
    startStationId: route.stStaId ?? '',
    endStationId: route.edStaId ?? '',
    startStationName: route.stStaNm ?? '',
    endStationName: route.edStaNm ?? '',
    upFirstTime: route.upFirstTime ?? '',
    upLastTime: route.upLastTime ?? '',
    downFirstTime: route.downFirstTime ?? '',
    downLastTime: route.downLastTime ?? '',
    peekAlloc: route.peekAlloc ?? '',
    nPeekAlloc: route.nPeekAlloc ?? route.npeekAlloc ?? '',
  };
  if (isBlockedRoute(rawInfo)) return { rawInfo, rawStations: [] };
  const stops = [...(gg.up?.list || []), ...(gg.down?.list || [])];
  const indexed = new Map(
    stops.map((s) => [`${s.estiSeq ?? s.staOrder ?? s.stationSeq}/${s.stationId}`, s])
  );
  // stationSeq in the web map is a shape index. staOrder includes non-stop
  // visits and distinguishes repeated visits to the same stop in a loop.
  const visits = Array.isArray(estimateTime) && estimateTime.length ? estimateTime : stops;
  const rawStations = visits
    .filter(
      (s) =>
        (!s.routeId || String(s.routeId) === cleanRouteId) &&
        s.stationId &&
        Number(s.staOrder ?? s.estiSeq ?? s.stationSeq) > 0
    )
    .map((s) => {
      const stationSeq = s.staOrder ?? s.estiSeq ?? s.stationSeq;
      const detail = indexed.get(`${stationSeq}/${s.stationId}`);
      return {
        ...station(detail || s),
        stationName: s.stationNm || detail?.stationNm || '',
        stationSeq,
        staOrder: stationSeq,
        turnYn: Number(stationSeq) === Number(route.turnSeq) ? 'Y' : 'N',
      };
    });
  return { rawInfo, rawStations };
}

export async function getPublicStationBundle(stationId, { signal, fetchImpl, timeoutMs } = {}) {
  const cleanStationId = String(stationId || '').trim();
  if (isAirportStation({stationId: cleanStationId})) throw new Error('Unsupported station');
  if (!/^\d{1,12}$/.test(cleanStationId)) throw new Error('Invalid GBIS station id');
  const result = await query(
    { cmd: 'searchBusStationJson', stationId: cleanStationId },
    { signal, fetchImpl, timeoutMs }
  );
  const stationName = String(result.stationNm || '').trim();
  const busStationInfo = Array.isArray(result.busStationInfo) ? result.busStationInfo : [];
  const busArrivalInfo = Array.isArray(result.busArrivalInfo) ? result.busArrivalInfo : [];

  const viaItems = (busStationInfo.length ? busStationInfo : busArrivalInfo)
    .filter((row) => row && row.routeId)
    .map((row) => ({
      provider: 'GBIS_PUBLIC',
      stationId: cleanStationId,
      stationName,
      routeId: String(row.routeId).trim(),
      routeName: String(row.routeName || row.routeNm || '').trim(),
      companyName: row.companyName || row.companyNm || '',
      licenseRegionName: row.licenseRegionName || row.licenseRegion || '',
      routeTypeCd: row.routeTypeCd != null ? String(row.routeTypeCd).trim() : '',
      routeTypeName: row.routeTypeName ?? '',
      regionName: row.regionName ?? '',
      districtCd: row.districtCd ?? '',
      staOrder: row.staOrder ?? row.stationSeq ?? '',
      routeDestId: row.routeDestId ?? '',
      routeDestName: row.routeDestName ?? '',
    }));

  const arrivalItems = busArrivalInfo
    .filter((row) => row && row.routeId)
    .map((row) => ({
      ...row,
      provider: 'GBIS_PUBLIC',
      stationId: String(row.stationId || cleanStationId).trim(),
      stationName: row.stationName || row.stationNm || stationName,
      routeId: String(row.routeId).trim(),
      routeName: row.routeName != null ? String(row.routeName).trim() : '',
      staOrder: row.staOrder ?? row.stationSeq ?? '',
    }));

  return {
    stationId: cleanStationId,
    stationName,
    viaItems,
    arrivalItems,
  };
}

export async function searchPublicStations(keyword, { signal, fetchImpl, timeoutMs } = {}) {
  if (isAirportQuery(keyword)) return [];
  const result = await query(
    {
      cmd: 'searchAllJson',
      searchKeyword: keyword,
      pageOfRoute: 1,
      pageOfBus: 1,
      pageOfSubway: 1,
      pageOfPOI: 1,
      searchGubun: 'all',
      routeNameType: 0,
    },
    { signal, fetchImpl, timeoutMs }
  );
  const list = Array.isArray(result?.busStation?.list) ? result.busStation.list : [];
  return list.map(station);
}
