/**
 * High-fidelity Bundang / Seongnam mock fallback data.
 * Matches docs/ARCHITECTURE.md canonical schemas (NormalizedBus, NormalizedArrival, RouteDetail).
 * Used ONLY when serverless endpoints are unavailable or return an error (FALLBACK state).
 */

export const DEFAULT_ROUTE_ID = '204000079';
export const DEFAULT_STATION_ID = '206000155';

export function getKstIsoString(date = new Date()) {
  const kstOffsetMs = 9 * 60 * 60 * 1000;
  const kstDate = new Date(date.getTime() + kstOffsetMs);
  return `${kstDate.toISOString().slice(0, 19)}+09:00`;
}

function buildPolylineFromStations(stations) {
  if (!Array.isArray(stations) || stations.length === 0) return [];
  const points = [];
  for (let i = 0; i < stations.length; i += 1) {
    const curr = stations[i]?.position;
    if (!curr || typeof curr.lng !== 'number' || typeof curr.lat !== 'number') continue;
    points.push([curr.lng, curr.lat]);

    const next = stations[i + 1]?.position;
    if (next && typeof next.lng === 'number' && typeof next.lat === 'number') {
      const midLng = Number(((curr.lng + next.lng) / 2).toFixed(6));
      const midLat = Number(((curr.lat + next.lat) / 2).toFixed(6));
      points.push([midLng, midLat]);
    }
  }
  return points;
}

const ROUTE_380_STATIONS = [
  {
    stationId: '206000401',
    stationName: '도촌동9단지',
    stationSeq: 1,
    mobileNo: '07-401',
    position: { lat: 37.4134, lng: 127.1516 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '야탑역·서현역 방면',
  },
  {
    stationId: '206000310',
    stationName: '성남시청',
    stationSeq: 2,
    mobileNo: '07-310',
    position: { lat: 37.4198, lng: 127.1266 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '야탑역·서현역 방면',
  },
  {
    stationId: '206000112',
    stationName: '야탑역.종합버스터미널',
    stationSeq: 3,
    mobileNo: '07-112',
    position: { lat: 37.4114, lng: 127.1287 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·수내역 방면',
  },
  {
    stationId: '206000148',
    stationName: '매화마을1단지',
    stationSeq: 4,
    mobileNo: '07-148',
    position: { lat: 37.4024, lng: 127.1281 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·수내역 방면',
  },
  {
    stationId: '206000153',
    stationName: '이매촌한신.서현역입구',
    stationSeq: 5,
    mobileNo: '07-153',
    position: { lat: 37.3911, lng: 127.1257 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·정자역 방면',
  },
  {
    stationId: '206000154',
    stationName: '서현중학교',
    stationSeq: 6,
    mobileNo: '07-154',
    position: { lat: 37.388, lng: 127.1246 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·수내역 방면',
  },
  {
    stationId: '206000155',
    stationName: '서현역.AK플라자',
    stationSeq: 7,
    mobileNo: '07-155',
    position: { lat: 37.3851, lng: 127.1235 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '수내역·정자역·판교 방면',
  },
  {
    stationId: '206000161',
    stationName: '수내역.롯데백화점',
    stationSeq: 8,
    mobileNo: '07-161',
    position: { lat: 37.3784, lng: 127.1143 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '정자역·판교역 방면',
  },
  {
    stationId: '206000172',
    stationName: '정자역',
    stationSeq: 9,
    mobileNo: '07-172',
    position: { lat: 37.3671, lng: 127.1082 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '백현마을·판교역 방면',
  },
  {
    stationId: '206000215',
    stationName: '백현마을4단지',
    stationSeq: 10,
    mobileNo: '07-215',
    position: { lat: 37.3867, lng: 127.1142 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '판교역 방면',
  },
  {
    stationId: '206000224',
    stationName: '판교역남편',
    stationSeq: 11,
    mobileNo: '07-224',
    position: { lat: 37.3947, lng: 127.1112 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'Y',
    directionText: '회차 (도촌동 방면)',
  },
  {
    stationId: '206000225',
    stationName: '판교역북편',
    stationSeq: 12,
    mobileNo: '07-225',
    position: { lat: 37.3961, lng: 127.1116 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·야탑역·도촌동 방면',
  },
  {
    stationId: '206000156',
    stationName: '서현역.AK플라자(도촌방면)',
    stationSeq: 13,
    mobileNo: '07-156',
    position: { lat: 37.3854, lng: 127.124 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '야탑역·도촌동 방면',
  },
  {
    stationId: '206000113',
    stationName: '야탑역.종합버스터미널(도촌방면)',
    stationSeq: 14,
    mobileNo: '07-113',
    position: { lat: 37.4117, lng: 127.1292 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '성남시청·도촌동 방면',
  },
];

const ROUTE_33_STATIONS = [
  {
    stationId: '206000511',
    stationName: '판교원마을9단지',
    stationSeq: 1,
    mobileNo: '07-511',
    position: { lat: 37.3924, lng: 127.0942 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '판교역·서현역 방면',
  },
  {
    stationId: '206000224',
    stationName: '판교역남편',
    stationSeq: 2,
    mobileNo: '07-224',
    position: { lat: 37.3947, lng: 127.1112 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·야탑역 방면',
  },
  {
    stationId: '206000155',
    stationName: '서현역.AK플라자',
    stationSeq: 3,
    mobileNo: '07-155',
    position: { lat: 37.3851, lng: 127.1235 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '야탑역·모란역 방면',
  },
  {
    stationId: '206000112',
    stationName: '야탑역.종합버스터미널',
    stationSeq: 4,
    mobileNo: '07-112',
    position: { lat: 37.4114, lng: 127.1287 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '모란역 방면',
  },
  {
    stationId: '206000601',
    stationName: '모란역',
    stationSeq: 5,
    mobileNo: '06-001',
    position: { lat: 37.4321, lng: 127.129 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'Y',
    directionText: '회차 (서현역·판교원마을 방면)',
  },
];

const ROUTE_55_1_STATIONS = [
  {
    stationId: '206000153',
    stationName: '이매촌한신.서현역입구',
    stationSeq: 1,
    mobileNo: '07-153',
    position: { lat: 37.3911, lng: 127.1257 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·수내역 방면',
  },
  {
    stationId: '206000155',
    stationName: '서현역.AK플라자',
    stationSeq: 2,
    mobileNo: '07-155',
    position: { lat: 37.3851, lng: 127.1235 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '수내역·정자역·미금역 방면',
  },
  {
    stationId: '206000161',
    stationName: '수내역.롯데백화점',
    stationSeq: 3,
    mobileNo: '07-161',
    position: { lat: 37.3784, lng: 127.1143 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '정자역·미금역 방면',
  },
  {
    stationId: '206000172',
    stationName: '정자역',
    stationSeq: 4,
    mobileNo: '07-172',
    position: { lat: 37.3671, lng: 127.1082 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '미금역 방면',
  },
  {
    stationId: '206000188',
    stationName: '미금역.청솔마을',
    stationSeq: 5,
    mobileNo: '07-188',
    position: { lat: 37.3502, lng: 127.1088 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'Y',
    directionText: '회차 (서현역 방면)',
  },
];

const ROUTE_1500_2_STATIONS = [
  {
    stationId: '206000172',
    stationName: '정자역',
    stationSeq: 1,
    mobileNo: '07-172',
    position: { lat: 37.3671, lng: 127.1082 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·사당역 방면',
  },
  {
    stationId: '206000161',
    stationName: '수내역.롯데백화점',
    stationSeq: 2,
    mobileNo: '07-161',
    position: { lat: 37.3784, lng: 127.1143 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '서현역·사당역 방면',
  },
  {
    stationId: '206000155',
    stationName: '서현역.AK플라자',
    stationSeq: 3,
    mobileNo: '07-155',
    position: { lat: 37.3851, lng: 127.1235 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '판교IC·사당역 방면',
  },
  {
    stationId: '206000225',
    stationName: '판교역북편',
    stationSeq: 4,
    mobileNo: '07-225',
    position: { lat: 37.3961, lng: 127.1116 },
    regionName: '성남시',
    centerYn: 'N',
    turnYn: 'N',
    directionText: '사당역 방면 (경부고속도로)',
  },
  {
    stationId: '120000105',
    stationName: '사당역(남태령방면)',
    stationSeq: 5,
    mobileNo: '22-105',
    position: { lat: 37.4765, lng: 126.9816 },
    regionName: '서울시',
    centerYn: 'N',
    turnYn: 'Y',
    directionText: '회차 (분당 방면)',
  },
];

export const MOCK_ROUTE_CATALOG = {
  '204000079': {
    route: {
      routeId: '204000079',
      routeName: '380',
      routeType: 'REGULAR',
      routeTypeLabel: '경기 일반',
      regionName: '성남시',
      districtCd: '2',
      startStationId: '206000401',
      startStationName: '도촌동9단지',
      endStationId: '206000224',
      endStationName: '판교역남편',
      upFirstTime: '05:10',
      upLastTime: '23:10',
      downFirstTime: '05:45',
      downLastTime: '23:45',
      peekAlloc: 9,
      nPeekAlloc: 13,
      companyName: '성남시내버스',
    },
    stations: ROUTE_380_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_380_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기70바1234',
        provider: 'GBIS',
        routeId: '204000079',
        routeName: '380',
        routeType: 'REGULAR',
        vehicleNo: '경기70바1234',
        position: { lat: 37.3911, lng: 127.1257, bearing: 192, speedKmh: 28 },
        currentStationSeq: 5,
        currentStationId: '206000153',
        currentStationName: '이매촌한신.서현역입구',
        crowding: 'LOW',
        remainSeats: null,
        isLowFloor: true,
        isLastBus: false,
      },
      {
        busId: 'GBIS-경기70바5678',
        provider: 'GBIS',
        routeId: '204000079',
        routeName: '380',
        routeType: 'REGULAR',
        vehicleNo: '경기70바5678',
        position: { lat: 37.4114, lng: 127.1287, bearing: 185, speedKmh: 24 },
        currentStationSeq: 3,
        currentStationId: '206000112',
        currentStationName: '야탑역.종합버스터미널',
        crowding: 'MEDIUM',
        remainSeats: null,
        isLowFloor: false,
        isLastBus: false,
      },
      {
        busId: 'GBIS-경기70바9012',
        provider: 'GBIS',
        routeId: '204000079',
        routeName: '380',
        routeType: 'REGULAR',
        vehicleNo: '경기70바9012',
        position: { lat: 37.3671, lng: 127.1082, bearing: 22, speedKmh: 31 },
        currentStationSeq: 9,
        currentStationId: '206000172',
        currentStationName: '정자역',
        crowding: 'HIGH',
        remainSeats: null,
        isLowFloor: true,
        isLastBus: false,
      },
    ],
  },
  '204000033': {
    route: {
      routeId: '204000033',
      routeName: '33',
      routeType: 'REGULAR',
      routeTypeLabel: '경기 일반',
      regionName: '성남시',
      districtCd: '2',
      startStationId: '206000511',
      startStationName: '판교원마을9단지',
      endStationId: '206000601',
      endStationName: '모란역',
      upFirstTime: '05:00',
      upLastTime: '23:20',
      downFirstTime: '05:35',
      downLastTime: '23:55',
      peekAlloc: 10,
      nPeekAlloc: 15,
      companyName: '대원버스',
    },
    stations: ROUTE_33_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_33_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기71아3301',
        provider: 'GBIS',
        routeId: '204000033',
        routeName: '33',
        routeType: 'REGULAR',
        vehicleNo: '경기71아3301',
        position: { lat: 37.3947, lng: 127.1112, bearing: 128, speedKmh: 27 },
        currentStationSeq: 2,
        currentStationId: '206000224',
        currentStationName: '판교역남편',
        crowding: 'MEDIUM',
        remainSeats: null,
        isLowFloor: true,
        isLastBus: false,
      },
      {
        busId: 'GBIS-경기71아3308',
        provider: 'GBIS',
        routeId: '204000033',
        routeName: '33',
        routeType: 'REGULAR',
        vehicleNo: '경기71아3308',
        position: { lat: 37.4114, lng: 127.1287, bearing: 3, speedKmh: 30 },
        currentStationSeq: 4,
        currentStationId: '206000112',
        currentStationName: '야탑역.종합버스터미널',
        crowding: 'LOW',
        remainSeats: null,
        isLowFloor: false,
        isLastBus: false,
      },
    ],
  },
  '204000055': {
    route: {
      routeId: '204000055',
      routeName: '55-1',
      routeType: 'REGULAR',
      routeTypeLabel: '경기 일반',
      regionName: '성남시',
      districtCd: '2',
      startStationId: '206000153',
      startStationName: '이매촌한신.서현역입구',
      endStationId: '206000188',
      endStationName: '미금역.청솔마을',
      upFirstTime: '05:25',
      upLastTime: '23:00',
      downFirstTime: '05:55',
      downLastTime: '23:30',
      peekAlloc: 12,
      nPeekAlloc: 18,
      companyName: '성남시내버스',
    },
    stations: ROUTE_55_1_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_55_1_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기70사5512',
        provider: 'GBIS',
        routeId: '204000055',
        routeName: '55-1',
        routeType: 'REGULAR',
        vehicleNo: '경기70사5512',
        position: { lat: 37.3911, lng: 127.1257, bearing: 198, speedKmh: 22 },
        currentStationSeq: 1,
        currentStationId: '206000153',
        currentStationName: '이매촌한신.서현역입구',
        crowding: 'LOW',
        remainSeats: null,
        isLowFloor: true,
        isLastBus: false,
      },
    ],
  },
  '204000152': {
    route: {
      routeId: '204000152',
      routeName: '1500-2',
      routeType: 'WIDE',
      routeTypeLabel: '경기 직행좌석',
      regionName: '용인·성남',
      districtCd: '2',
      startStationId: '206000172',
      startStationName: '정자역',
      endStationId: '120000105',
      endStationName: '사당역(남태령방면)',
      upFirstTime: '05:00',
      upLastTime: '23:30',
      downFirstTime: '05:50',
      downLastTime: '00:20',
      peekAlloc: 8,
      nPeekAlloc: 14,
      companyName: '대원고속',
    },
    stations: ROUTE_1500_2_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_1500_2_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기77바1502',
        provider: 'GBIS',
        routeId: '204000152',
        routeName: '1500-2',
        routeType: 'WIDE',
        vehicleNo: '경기77바1502',
        position: { lat: 37.3784, lng: 127.1143, bearing: 48, speedKmh: 36 },
        currentStationSeq: 2,
        currentStationId: '206000161',
        currentStationName: '수내역.롯데백화점',
        crowding: 'LOW',
        remainSeats: 19,
        isLowFloor: false,
        isLastBus: false,
      },
      {
        busId: 'GBIS-경기77바1509',
        provider: 'GBIS',
        routeId: '204000152',
        routeName: '1500-2',
        routeType: 'WIDE',
        vehicleNo: '경기77바1509',
        position: { lat: 37.3671, lng: 127.1082, bearing: 26, speedKmh: 33 },
        currentStationSeq: 1,
        currentStationId: '206000172',
        currentStationName: '정자역',
        crowding: 'HIGH',
        remainSeats: 4,
        isLowFloor: false,
        isLastBus: false,
      },
    ],
  },
};

export const DEFAULT_QUICK_ROUTES = [
  {
    routeId: '204000079',
    verifiedLiveId: true,
    routeName: '380',
    routeType: 'REGULAR',
    routeTypeLabel: '경기 일반',
    label: '380번',
    corridor: '도촌↔서현↔판교',
  },
  {
    routeId: '204000033',
    verifiedLiveId: false,
    routeName: '33',
    routeType: 'REGULAR',
    routeTypeLabel: '경기 일반',
    label: '33번',
    corridor: '판교원↔서현↔모란',
  },
  {
    routeId: '204000055',
    verifiedLiveId: false,
    routeName: '55-1',
    routeType: 'REGULAR',
    routeTypeLabel: '경기 일반',
    label: '55-1번',
    corridor: '서현↔수내↔미금',
  },
  {
    routeId: '204000152',
    verifiedLiveId: false,
    routeName: '1500-2',
    routeType: 'WIDE',
    routeTypeLabel: '경기 직행좌석',
    label: '1500-2번',
    corridor: '정자↔서현↔사당',
  },
];

export function searchMockRoutes(keyword = '') {
  const q = String(keyword).trim().toLowerCase();
  const entries = Object.values(MOCK_ROUTE_CATALOG).map((entry) => ({
    routeId: entry.route.routeId,
    routeName: entry.route.routeName,
    routeType: entry.route.routeType,
    routeTypeLabel: entry.route.routeTypeLabel,
    regionName: entry.route.regionName,
    districtCd: entry.route.districtCd,
    startStationName: entry.route.startStationName,
    endStationName: entry.route.endStationName,
  }));

  if (!q) return entries;

  return entries
    .filter((item) => {
      const target = `${item.routeName} ${item.regionName} ${item.startStationName} ${item.endStationName}`.toLowerCase();
      return target.includes(q);
    })
    .sort((a, b) => {
      const aExact = a.routeName.toLowerCase() === q ? 0 : 1;
      const bExact = b.routeName.toLowerCase() === q ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return a.routeName.localeCompare(b.routeName, 'ko');
    });
}

export function getMockRouteOverview(routeId = DEFAULT_ROUTE_ID) {
  const entry = MOCK_ROUTE_CATALOG[routeId] || MOCK_ROUTE_CATALOG[DEFAULT_ROUTE_ID];
  return {
    route: { ...entry.route },
    stations: entry.stations.map((s) => ({ ...s, position: { ...s.position } })),
    polyline: entry.polyline.map((pt) => [...pt]),
  };
}

export function getMockRouteLocations(routeId = DEFAULT_ROUTE_ID) {
  const entry = MOCK_ROUTE_CATALOG[routeId] || MOCK_ROUTE_CATALOG[DEFAULT_ROUTE_ID];
  const updatedAt = getKstIsoString();
  return entry.buses.map((bus) => ({
    ...bus,
    position: { ...bus.position },
    updatedAt,
  }));
}

function buildArrivalLeg(bus, stopsAway, secPerStop = 90) {
  const safeStops = Math.max(1, stopsAway);
  return {
    rawEtaSec: safeStops * secPerStop,
    stopsAway: safeStops,
    currentStationName: bus.currentStationName,
    vehicleNo: bus.vehicleNo,
    crowding: bus.crowding,
    remainSeats: bus.remainSeats,
    isLowFloor: bus.isLowFloor,
    isLastBus: bus.isLastBus,
  };
}

export function getMockStationArrivals({
  stationId,
  routeId = null,
  stationName = '',
  mobileNo = '',
} = {}) {
  const fetchedAt = getKstIsoString();
  const candidates = [];

  for (const entry of Object.values(MOCK_ROUTE_CATALOG)) {
    if (routeId && entry.route.routeId !== routeId) continue;
    const totalStops = entry.stations.length;
    const targetStation = entry.stations.find((s) => s.stationId === stationId);
    if (!targetStation) continue;

    const sortedLegs = entry.buses
      .map((bus) => {
        const diff = targetStation.stationSeq - bus.currentStationSeq;
        const stopsAway = diff > 0 ? diff : totalStops + diff;
        return { bus, stopsAway };
      })
      .sort((a, b) => a.stopsAway - b.stopsAway);

    const secPerStop = entry.route.routeType === 'WIDE' ? 120 : 90;
    const firstBus = sortedLegs[0] ? buildArrivalLeg(sortedLegs[0].bus, sortedLegs[0].stopsAway, secPerStop) : null;
    const secondBus = sortedLegs[1] ? buildArrivalLeg(sortedLegs[1].bus, sortedLegs[1].stopsAway, secPerStop) : null;

    candidates.push({
      arrivalId: `GBIS-${targetStation.stationId}-${entry.route.routeId}`,
      provider: 'GBIS',
      stationId: targetStation.stationId,
      stationName: targetStation.stationName,
      mobileNo: targetStation.mobileNo,
      routeId: entry.route.routeId,
      routeName: entry.route.routeName,
      routeType: entry.route.routeType,
      directionText: targetStation.directionText,
      status: firstBus ? 'RUNNING' : 'NO_INFO',
      firstBus,
      secondBus,
      fetchedAt,
    });
  }

  if (candidates.length > 0) {
    return candidates;
  }

  // Fallback synthesis when a LIVE route station timed out during arrival fetch
  if (stationId && routeId) {
    const knownRoute = MOCK_ROUTE_CATALOG[routeId]?.route;
    return [
      {
        arrivalId: `GBIS-${stationId}-${routeId}`,
        provider: 'GBIS',
        stationId,
        stationName: stationName || '선택 정류소',
        mobileNo: mobileNo || '',
        routeId,
        routeName: knownRoute?.routeName || '380',
        routeType: knownRoute?.routeType || 'REGULAR',
        directionText: knownRoute ? `${knownRoute.endStationName} 방면` : '분당 방면',
        status: 'RUNNING',
        firstBus: {
          rawEtaSec: 210,
          stopsAway: 2,
          currentStationName: '이전 정류소 인근',
          vehicleNo: '경기70바1234',
          crowding: 'LOW',
          remainSeats: knownRoute?.routeType === 'WIDE' ? 16 : null,
          isLowFloor: true,
          isLastBus: false,
        },
        secondBus: {
          rawEtaSec: 720,
          stopsAway: 6,
          currentStationName: '기점 방면 구간',
          vehicleNo: '경기70바5678',
          crowding: 'MEDIUM',
          remainSeats: knownRoute?.routeType === 'WIDE' ? 9 : null,
          isLowFloor: false,
          isLastBus: false,
        },
        fetchedAt,
      },
    ];
  }

  return [];
}
