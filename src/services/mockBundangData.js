import { BUNDANG_INTERSECTIONS } from './intersectionData.js';
import {
  formatDirectionLabel,
  isInvalidDirectionOrStopName,
  pickSanitized,
  representativeDirectionLabel,
  sanitizeNextStationName,
} from './directionLabels.js';
/**
 * High-fidelity Bundang / Seongnam mock fallback data (Dev Stage 2).
 * Includes:
 *  - 27 real Bundang/Seongnam stations for IDLE/STATION map discovery
 *  - 4 bus type samples (VILLAGE yellow, REGULAR green, WIDE red, AIRPORT brown)
 *  - Closest bus position enrichment on NormalizedArrival.firstBus
 *  - 114 Bundang/Pangyo/Seongnam intersection signals with deterministic cycle-based phases
 */

import {
  getStationGuidance,
  LINKED_ROUTE_8_BADGE_KO,
  LINKED_ROUTE_8_NOTICE_KO,
  YATAP_HIGH_SCHOOL_STATION_ID,
  MOKRYEON_SK_STATION_ID,
} from './stationGuidance.js';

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

export const MOCK_SEONGNAM_STATIONS = [
  { stationId: '206000373', stationName: '야탑3치안센터 (미정차)', mobileNo: '07378', regionName: '성남시', isNonStop: true, isNonStopException: true, directionText: '테크노파크·아파트동 방면', position: { lat: 37.4051333, lng: 127.1491333 }, stationGuidance: getStationGuidance({ stationId: '206000373' }) },
  { stationId: '206000273', stationName: '목련마을SK아파트.성남시차량등록사업소', mobileNo: '07309', regionName: '성남시', position: { lat: 37.4058667, lng: 127.1553833 }, stationGuidance: getStationGuidance({ stationId: '206000273' }) },
  { stationId: '206000121', stationName: '야탑고교.예비군훈련장', mobileNo: '07294', regionName: '성남시', position: { lat: 37.4053167, lng: 127.1548833 }, stationGuidance: getStationGuidance({ stationId: '206000121' }) },
  { stationId: '206000155', stationName: '서현역.AK플라자', mobileNo: '07-155', regionName: '성남시', position: { lat: 37.3851, lng: 127.1235 } },
  { stationId: '206000156', stationName: '서현역.AK플라자(도촌방면)', mobileNo: '07-156', regionName: '성남시', position: { lat: 37.3854, lng: 127.124 } },
  { stationId: '206000154', stationName: '서현중학교', mobileNo: '07-154', regionName: '성남시', position: { lat: 37.388, lng: 127.1246 } },
  { stationId: '206000153', stationName: '이매촌한신.서현역입구', mobileNo: '07-153', regionName: '성남시', position: { lat: 37.3911, lng: 127.1257 } },
  { stationId: '206000162', stationName: '분당구청.서현역', mobileNo: '07-162', regionName: '성남시', position: { lat: 37.3827, lng: 127.1194 } },
  { stationId: '206000166', stationName: '효자촌', mobileNo: '07-166', regionName: '성남시', position: { lat: 37.3765, lng: 127.1338 } },
  { stationId: '206000161', stationName: '수내역.롯데백화점', mobileNo: '07-161', regionName: '성남시', position: { lat: 37.3784, lng: 127.1143 } },
  { stationId: '206000168', stationName: '수내동.푸른마을', mobileNo: '07-168', regionName: '성남시', position: { lat: 37.3728, lng: 127.1211 } },
  { stationId: '206000172', stationName: '정자역', mobileNo: '07-172', regionName: '성남시', position: { lat: 37.3671, lng: 127.1082 } },
  { stationId: '206000176', stationName: '정자동.느티마을', mobileNo: '07-176', regionName: '성남시', position: { lat: 37.3635, lng: 127.1126 } },
  { stationId: '206000188', stationName: '미금역.청솔마을', mobileNo: '07-188', regionName: '성남시', position: { lat: 37.3502, lng: 127.1088 } },
  { stationId: '206000196', stationName: '오리역', mobileNo: '07-196', regionName: '성남시', position: { lat: 37.3396, lng: 127.1089 } },
  { stationId: '206000203', stationName: '구미동.무지개마을', mobileNo: '07-203', regionName: '성남시', position: { lat: 37.3358, lng: 127.1165 } },
  { stationId: '206000215', stationName: '백현마을4단지', mobileNo: '07-215', regionName: '성남시', position: { lat: 37.3867, lng: 127.1142 } },
  { stationId: '206000224', stationName: '판교역남편', mobileNo: '07-224', regionName: '성남시', position: { lat: 37.3947, lng: 127.1112 } },
  { stationId: '206000225', stationName: '판교역북편', mobileNo: '07-225', regionName: '성남시', position: { lat: 37.3961, lng: 127.1116 } },
  { stationId: '206000511', stationName: '판교원마을9단지', mobileNo: '07-511', regionName: '성남시', position: { lat: 37.3924, lng: 127.0942 } },
  { stationId: '206000520', stationName: '서판교.운중동주민센터', mobileNo: '07-520', regionName: '성남시', position: { lat: 37.3929, lng: 127.0792 } },
  { stationId: '206000148', stationName: '매화마을1단지', mobileNo: '07-148', regionName: '성남시', position: { lat: 37.4024, lng: 127.1281 } },
  { stationId: '206000149', stationName: '이매역', mobileNo: '07-149', regionName: '성남시', position: { lat: 37.3962, lng: 127.1284 } },
  { stationId: '206000112', stationName: '야탑역.종합버스터미널', mobileNo: '07-112', regionName: '성남시', position: { lat: 37.4114, lng: 127.1287 } },
  { stationId: '206000113', stationName: '야탑역.종합버스터미널(도촌방면)', mobileNo: '07-113', regionName: '성남시', position: { lat: 37.4117, lng: 127.1292 } },
  { stationId: '206000310', stationName: '성남시청', mobileNo: '07-310', regionName: '성남시', position: { lat: 37.4198, lng: 127.1266 } },
  { stationId: '206000401', stationName: '도촌동9단지', mobileNo: '07-401', regionName: '성남시', position: { lat: 37.4134, lng: 127.1516 } },
  { stationId: '206000601', stationName: '모란역', mobileNo: '06-001', regionName: '성남시', position: { lat: 37.4321, lng: 127.129 } },
  { stationId: '206000614', stationName: '태평역', mobileNo: '06-014', regionName: '성남시', position: { lat: 37.4402, lng: 127.1277 } },
  { stationId: '206000631', stationName: '가천대역', mobileNo: '06-031', regionName: '성남시', position: { lat: 37.4488, lng: 127.1268 } },
];

const ROUTE_380_STATIONS = [
  { stationId: '206000401', stationName: '도촌동9단지', stationSeq: 1, mobileNo: '07-401', position: { lat: 37.4134, lng: 127.1516 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '야탑역·서현역 방면' },
  { stationId: '206000310', stationName: '성남시청', stationSeq: 2, mobileNo: '07-310', position: { lat: 37.4198, lng: 127.1266 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '야탑역·서현역 방면' },
  { stationId: '206000112', stationName: '야탑역.종합버스터미널', stationSeq: 3, mobileNo: '07-112', position: { lat: 37.4114, lng: 127.1287 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·수내역 방면' },
  { stationId: '206000148', stationName: '매화마을1단지', stationSeq: 4, mobileNo: '07-148', position: { lat: 37.4024, lng: 127.1281 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·수내역 방면' },
  { stationId: '206000153', stationName: '이매촌한신.서현역입구', stationSeq: 5, mobileNo: '07-153', position: { lat: 37.3911, lng: 127.1257 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·정자역 방면' },
  { stationId: '206000154', stationName: '서현중학교', stationSeq: 6, mobileNo: '07-154', position: { lat: 37.388, lng: 127.1246 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·수내역 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 7, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '수내역·정자역·판교 방면' },
  { stationId: '206000161', stationName: '수내역.롯데백화점', stationSeq: 8, mobileNo: '07-161', position: { lat: 37.3784, lng: 127.1143 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '정자역·판교역 방면' },
  { stationId: '206000172', stationName: '정자역', stationSeq: 9, mobileNo: '07-172', position: { lat: 37.3671, lng: 127.1082 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '백현마을·판교역 방면' },
  { stationId: '206000215', stationName: '백현마을4단지', stationSeq: 10, mobileNo: '07-215', position: { lat: 37.3867, lng: 127.1142 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '판교역 방면' },
  { stationId: '206000224', stationName: '판교역남편', stationSeq: 11, mobileNo: '07-224', position: { lat: 37.3947, lng: 127.1112 }, regionName: '성남시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (도촌동 방면)' },
  { stationId: '206000225', stationName: '판교역북편', stationSeq: 12, mobileNo: '07-225', position: { lat: 37.3961, lng: 127.1116 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·야탑역·도촌동 방면' },
  { stationId: '206000156', stationName: '서현역.AK플라자(도촌방면)', stationSeq: 13, mobileNo: '07-156', position: { lat: 37.3854, lng: 127.124 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '야탑역·도촌동 방면' },
  { stationId: '206000113', stationName: '야탑역.종합버스터미널(도촌방면)', stationSeq: 14, mobileNo: '07-113', position: { lat: 37.4117, lng: 127.1292 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '성남시청·도촌동 방면' },
];

const ROUTE_33_STATIONS = [
  { stationId: '206000511', stationName: '판교원마을9단지', stationSeq: 1, mobileNo: '07-511', position: { lat: 37.3924, lng: 127.0942 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '판교역·서현역 방면' },
  { stationId: '206000224', stationName: '판교역남편', stationSeq: 2, mobileNo: '07-224', position: { lat: 37.3947, lng: 127.1112 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·야탑역 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 3, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '야탑역·모란역 방면' },
  { stationId: '206000112', stationName: '야탑역.종합버스터미널', stationSeq: 4, mobileNo: '07-112', position: { lat: 37.4114, lng: 127.1287 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '모란역 방면' },
  { stationId: '206000601', stationName: '모란역', stationSeq: 5, mobileNo: '06-001', position: { lat: 37.4321, lng: 127.129 }, regionName: '성남시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (서현역·판교원마을 방면)' },
];

const ROUTE_55_1_STATIONS = [
  { stationId: '206000153', stationName: '이매촌한신.서현역입구', stationSeq: 1, mobileNo: '07-153', position: { lat: 37.3911, lng: 127.1257 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·수내역 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 2, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '수내역·정자역·미금역 방면' },
  { stationId: '206000161', stationName: '수내역.롯데백화점', stationSeq: 3, mobileNo: '07-161', position: { lat: 37.3784, lng: 127.1143 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '정자역·미금역 방면' },
  { stationId: '206000172', stationName: '정자역', stationSeq: 4, mobileNo: '07-172', position: { lat: 37.3671, lng: 127.1082 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '미금역 방면' },
  { stationId: '206000188', stationName: '미금역.청솔마을', stationSeq: 5, mobileNo: '07-188', position: { lat: 37.3502, lng: 127.1088 }, regionName: '성남시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (서현역 방면)' },
];

const ROUTE_602_1_STATIONS = [
  { stationId: '206000166', stationName: '효자촌', stationSeq: 1, mobileNo: '07-166', position: { lat: 37.3765, lng: 127.1338 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·분당구청 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 2, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '분당구청·수내역 방면' },
  { stationId: '206000162', stationName: '분당구청.서현역', stationSeq: 3, mobileNo: '07-162', position: { lat: 37.3827, lng: 127.1194 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '수내역 방면' },
  { stationId: '206000161', stationName: '수내역.롯데백화점', stationSeq: 4, mobileNo: '07-161', position: { lat: 37.3784, lng: 127.1143 }, regionName: '성남시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (효자촌 방면)' },
];

const ROUTE_1500_2_STATIONS = [
  { stationId: '206000172', stationName: '정자역', stationSeq: 1, mobileNo: '07-172', position: { lat: 37.3671, lng: 127.1082 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·사당역 방면' },
  { stationId: '206000161', stationName: '수내역.롯데백화점', stationSeq: 2, mobileNo: '07-161', position: { lat: 37.3784, lng: 127.1143 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '서현역·사당역 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 3, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '판교IC·사당역 방면' },
  { stationId: '206000225', stationName: '판교역북편', stationSeq: 4, mobileNo: '07-225', position: { lat: 37.3961, lng: 127.1116 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '사당역 방면 (경부고속도로)' },
  { stationId: '120000105', stationName: '사당역(남태령방면)', stationSeq: 5, mobileNo: '22-105', position: { lat: 37.4765, lng: 126.9816 }, regionName: '서울시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (분당 방면)' },
];

const ROUTE_5300_STATIONS = [
  { stationId: '206000196', stationName: '오리역', stationSeq: 1, mobileNo: '07-196', position: { lat: 37.3396, lng: 127.1089 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '인천공항 방면' },
  { stationId: '206000172', stationName: '정자역', stationSeq: 2, mobileNo: '07-172', position: { lat: 37.3671, lng: 127.1082 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '인천공항 방면' },
  { stationId: '206000161', stationName: '수내역.롯데백화점', stationSeq: 3, mobileNo: '07-161', position: { lat: 37.3784, lng: 127.1143 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '인천공항 방면' },
  { stationId: '206000155', stationName: '서현역.AK플라자', stationSeq: 4, mobileNo: '07-155', position: { lat: 37.3851, lng: 127.1235 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '야탑역·인천공항 방면' },
  { stationId: '206000112', stationName: '야탑역.종합버스터미널', stationSeq: 5, mobileNo: '07-112', position: { lat: 37.4114, lng: 127.1287 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '인천공항 T1·T2 방면' },
];

const ROUTE_8_STATIONS = [
  { stationId: '206000112', stationName: '야탑역.종합버스터미널', stationSeq: 1, mobileNo: '07-112', position: { lat: 37.4114, lng: 127.1287 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '목련마을 방면' },
  { stationId: '206000273', stationName: '목련마을SK아파트.성남시차량등록사업소', stationSeq: 2, mobileNo: '07309', position: { lat: 37.4058667, lng: 127.1553833 }, regionName: '성남시', centerYn: 'N', turnYn: 'N', directionText: '도촌동 방면' },
  { stationId: '206000401', stationName: '도촌동9단지', stationSeq: 3, mobileNo: '07-401', position: { lat: 37.4134, lng: 127.1516 }, regionName: '성남시', centerYn: 'N', turnYn: 'Y', directionText: '회차 (야탑역 방면)' },
];

export const MOCK_ROUTE_CATALOG = {
  '241221002': {
    route: {
      routeId: '241221002',
      routeName: '8',
      routeType: 'VILLAGE',
      routeTypeLabel: '마을버스',
      regionName: '성남시',
      districtCd: '3',
      startStationId: '206000112',
      startStationName: '야탑역.종합버스터미널',
      endStationId: '206000401',
      endStationName: '도촌동9단지',
      upFirstTime: '06:00',
      upLastTime: '23:30',
      downFirstTime: '06:20',
      downLastTime: '23:50',
      peekAlloc: 10,
      nPeekAlloc: 15,
      companyName: '신도양',
    },
    stations: ROUTE_8_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_8_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기81사1002',
        provider: 'GBIS',
        routeId: '241221002',
        routeName: '8',
        routeType: 'VILLAGE',
        currentStationId: '206000112',
        currentStationName: '야탑역.종합버스터미널',
        currentStationSeq: 1,
        remainSeats: 20,
        isLowFloor: false,
        isLastBus: false,
        crowding: 'LOW',
        vehicleNo: '경기81사1002',
        position: { lat: 37.4058667, lng: 127.1553833 },
      },
    ],
  },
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
      companyName: '성남시내버스㈜',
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
      companyName: '㈜대명운수',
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
      companyName: '㈜대명운수',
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
  '204000602': {
    route: {
      routeId: '204000602',
      routeName: '602-1',
      routeType: 'VILLAGE',
      routeTypeLabel: '마을버스',
      regionName: '성남시',
      districtCd: '2',
      startStationId: '206000166',
      startStationName: '효자촌',
      endStationId: '206000161',
      endStationName: '수내역.롯데백화점',
      upFirstTime: '05:40',
      upLastTime: '23:30',
      downFirstTime: '06:00',
      downLastTime: '23:45',
      peekAlloc: 7,
      nPeekAlloc: 10,
      companyName: '분당마을버스',
    },
    stations: ROUTE_602_1_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_602_1_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기70아6021',
        provider: 'GBIS',
        routeId: '204000602',
        routeName: '602-1',
        routeType: 'VILLAGE',
        vehicleNo: '경기70아6021',
        position: { lat: 37.3765, lng: 127.1338, bearing: 305, speedKmh: 19 },
        currentStationSeq: 1,
        currentStationId: '206000166',
        currentStationName: '효자촌',
        crowding: 'LOW',
        remainSeats: null,
        isLowFloor: false,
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
      companyName: '㈜대원버스',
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
  '204005300': {
    route: {
      routeId: '204005300',
      routeName: '5300',
      routeType: 'AIRPORT',
      routeTypeLabel: '공항리무진',
      regionName: '성남시',
      districtCd: '2',
      startStationId: '206000196',
      startStationName: '오리역',
      endStationId: '206000112',
      endStationName: '야탑역·인천공항',
      upFirstTime: '04:30',
      upLastTime: '20:30',
      downFirstTime: '06:20',
      downLastTime: '22:40',
      peekAlloc: 25,
      nPeekAlloc: 35,
      companyName: '㈜경기고속',
    },
    stations: ROUTE_5300_STATIONS,
    polyline: buildPolylineFromStations(ROUTE_5300_STATIONS),
    buses: [
      {
        busId: 'GBIS-경기77아5301',
        provider: 'GBIS',
        routeId: '204005300',
        routeName: '5300',
        routeType: 'AIRPORT',
        vehicleNo: '경기77아5301',
        position: { lat: 37.3671, lng: 127.1082, bearing: 15, speedKmh: 42 },
        currentStationSeq: 2,
        currentStationId: '206000172',
        currentStationName: '정자역',
        crowding: 'LOW',
        remainSeats: 22,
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
    routeId: '204000602',
    verifiedLiveId: false,
    routeName: '602-1',
    routeType: 'VILLAGE',
    routeTypeLabel: '마을버스',
    label: '602-1번',
    corridor: '효자촌↔서현↔수내',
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
  {
    routeId: '204005300',
    verifiedLiveId: false,
    routeName: '5300',
    routeType: 'AIRPORT',
    routeTypeLabel: '공항버스',
    label: '5300번',
    corridor: '오리↔서현↔인천공항',
  },
];

export const MOCK_INTERSECTION_SIGNALS = BUNDANG_INTERSECTIONS.map((item) => ({
  signalId: item.mock?.signalId || `KLID-${item.id}`,
  intersectionId: item.id, intersectionName: item.name,
  position: { lat: item.lat, lng: item.lng },
  movementDirection: item.mock?.movementDirection || item.direction,
  cycleSec: item.mock?.cycleSec || item.cycleSec, offsetSec: item.mock?.offsetSec ?? item.offsetSec,
}));

export function getMockTrafficSignals({ bounds = null, now = new Date() } = {}) {
  const updatedAt = getKstIsoString(now);
  const epochSec = Math.floor(now.getTime() / 1000);

  return MOCK_INTERSECTION_SIGNALS.filter((item) => {
    if (!bounds) return true;
    const { minLat, maxLat, minLng, maxLng } = bounds;
    if (
      [minLat, maxLat, minLng, maxLng].every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      return (
        item.position.lat >= minLat &&
        item.position.lat <= maxLat &&
        item.position.lng >= minLng &&
        item.position.lng <= maxLng
      );
    }
    return true;
  }).map((item) => {
    const cycle = item.cycleSec;
    const posInCycle = (epochSec + item.offsetSec) % cycle;
    const greenLen = Math.round(cycle * 0.44);
    const yellowLen = 4;

    let phaseState = 'RED';
    let remainSec = cycle - posInCycle;

    if (posInCycle < greenLen) {
      phaseState = 'GREEN';
      remainSec = greenLen - posInCycle;
    } else if (posInCycle < greenLen + yellowLen) {
      phaseState = 'YELLOW';
      remainSec = greenLen + yellowLen - posInCycle;
    }

    return {
      signalId: item.signalId,
      provider: 'KLID',
      intersectionId: item.intersectionId,
      intersectionName: item.intersectionName,
      position: { ...item.position },
      movementDirection: item.movementDirection,
      phaseState,
      remainSec,
      cycleSec: cycle,
      isSimulated: true,
      updatedAt,
    };
  });
}

function mockStationDirection(station) {
  const visits = Object.values(MOCK_ROUTE_CATALOG).flatMap((entry) =>
    normalizeMockStations(entry.stations).filter((stop) => stop.stationId === station.stationId));
  const names = [...new Set(visits.map((stop) => sanitizeNextStationName(stop.nextStationName)).filter(Boolean))];
  const nextStationName = names.length === 1 && visits.every((stop) => sanitizeNextStationName(stop.nextStationName))
    ? names[0]
    : '';
  const directionLabel = pickSanitized(
    [station.directionLabel, station.directionText],
    formatDirectionLabel
  ) || representativeDirectionLabel(visits.map((stop) => stop.nextStationName));
  return { ...station, nextStationName, directionLabel };
}

export function getMockNearbyStations({ lat = 37.3852, lng = 127.1232, bounds = null } = {}) {
  const hasBounds =
    bounds &&
    [bounds.minLat, bounds.maxLat, bounds.minLng, bounds.maxLng].every(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );

  return MOCK_SEONGNAM_STATIONS.filter((st) => {
    if (!hasBounds) return true;
    const padLat = 0.008;
    const padLng = 0.01;
    return (
      st.position.lat >= bounds.minLat - padLat &&
      st.position.lat <= bounds.maxLat + padLat &&
      st.position.lng >= bounds.minLng - padLng &&
      st.position.lng <= bounds.maxLng + padLng
    );
  })
    .map((st) => ({
      ...mockStationDirection(st),
      position: { ...st.position },
      _dist: Math.hypot(st.position.lat - lat, st.position.lng - lng),
    }))
    .sort((a, b) => a._dist - b._dist)
    .map(({ _dist, ...rest }) => rest);
}

export function searchMockStations(keyword = '') {
  const q = String(keyword || '').trim().toLowerCase();
  if (!q) return MOCK_SEONGNAM_STATIONS.map((s) => ({ ...mockStationDirection(s), position: { ...s.position } }));
  return MOCK_SEONGNAM_STATIONS.filter((st) => {
    const target = `${st.stationName} ${st.mobileNo} ${st.regionName}`.toLowerCase();
    return target.includes(q);
  }).map((st) => ({ ...mockStationDirection(st), position: { ...st.position } }));
}

export function searchMockRoutes(keyword = '') {
  const q = String(keyword || '').trim().toLowerCase();
  const entries = Object.values(MOCK_ROUTE_CATALOG).map((entry) => ({
    routeId: entry.route.routeId,
    routeName: entry.route.routeName,
    routeType: entry.route.routeType,
    routeTypeLabel: entry.route.routeTypeLabel,
    regionName: entry.route.regionName,
    districtCd: entry.route.districtCd,
    startStationName: entry.route.startStationName,
    endStationName: entry.route.endStationName,
    companyName: entry.route.companyName,
  }));

  if (!q) return entries;

  return entries
    .filter((item) => {
      const target = `${item.routeName} ${item.regionName} ${item.startStationName} ${item.endStationName} ${item.companyName}`.toLowerCase();
      return target.includes(q);
    })
    .sort((a, b) => {
      const aExact = a.routeName.toLowerCase() === q ? 0 : 1;
      const bExact = b.routeName.toLowerCase() === q ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return a.routeName.localeCompare(b.routeName, 'ko');
    });
}

function normalizeMockStations(stations) {
  const sequence = stations.map((station) => Number(station.stationSeq)).filter(Number.isFinite);
  const first = sequence.length ? Math.min(...sequence) : null;
  const last = sequence.length ? Math.max(...sequence) : null;
  const reliable = stations.length >= 2 && sequence.length === stations.length &&
    sequence.every((n) => Number.isSafeInteger(n) && n > 0) && new Set(sequence).size === stations.length;
  const sorted = reliable ? [...stations].sort((a, b) => a.stationSeq - b.stationSeq) : [];
  const isVirtualOrWaypoint = (stop) =>
    /가상\s*(?:정류[소장]|경유)|\(\s*경유\s*\)|\[\s*경유\s*\]/i.test(String(stop?.stationName || ''));
  const isPassThrough = (stop) =>
    !isVirtualOrWaypoint(stop) &&
    (stop?.isNonStopException === true || stop?.isNonStop === true || /미정차/i.test(String(stop?.stationName || '')));
  const isStopValidForOriginOrNext = (stop) =>
    Boolean(stop) &&
    !stop.isNonStop &&
    !stop.isNonStopException &&
    !isVirtualOrWaypoint(stop) &&
    !isInvalidDirectionOrStopName(stop.stationName);

  let origin = null;
  if (reliable) {
    let index = 0;
    while (index < sorted.length && isPassThrough(sorted[index])) index += 1;
    if (index > 0) {
      origin = isStopValidForOriginOrNext(sorted[index]) ? sorted[index].stationSeq : null;
    } else if (isStopValidForOriginOrNext(sorted[0])) {
      origin = first;
    }
  }

  return stations.map((station) => {
    const sortedIndex = reliable ? sorted.indexOf(station) : -1;
    const nextStop = sortedIndex >= 0
      ? sorted.slice(sortedIndex + 1).find((stop) => isStopValidForOriginOrNext(stop))
      : null;
    const nextStationName = sanitizeNextStationName(nextStop?.stationName) ||
      sanitizeNextStationName(station.nextStationName);
    const directionLabel = pickSanitized(
      [station.directionLabel, station.directionText],
      formatDirectionLabel
    ) || (nextStationName ? `${nextStationName} 방면` : '');
    return {
      ...station,
      position: station.position ? { ...station.position } : null,
      nextStationName,
      directionLabel,
      isOrigin: reliable && origin !== null && Number(station.stationSeq) === origin,
      isTerminal: reliable && last !== null && Number(station.stationSeq) === last,
    };
  });
}

export function getMockRouteOverview(routeId = DEFAULT_ROUTE_ID) {
  const entry = MOCK_ROUTE_CATALOG[routeId] || MOCK_ROUTE_CATALOG[DEFAULT_ROUTE_ID];
  return {
    route: { ...entry.route },
    stations: normalizeMockStations(entry.stations),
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
    currentStationSeq: bus.currentStationSeq ?? null,
    currentStationId: bus.currentStationId ?? null,
    currentStationName: bus.currentStationName,
    vehicleNo: bus.vehicleNo,
    position: bus.position ? { ...bus.position } : null,
    crowding: bus.crowding,
    remainSeats: bus.remainSeats,
    isLowFloor: bus.isLowFloor,
    isLastBus: bus.isLastBus,
  };
}

export function getMockStationArrivals({
  stationId,
  routeId = null,
  stationSeq = null,
  stationName = '',
  mobileNo = '',
} = {}) {
  const fetchedAt = getKstIsoString();
  const candidates = [];

  for (const entry of Object.values(MOCK_ROUTE_CATALOG)) {
    if (routeId && entry.route.routeId !== routeId) continue;
    const totalStops = entry.stations.length;
    const normalizedStations = normalizeMockStations(entry.stations);
    const targetStation = normalizedStations.find((s) => s.stationId === stationId &&
      (stationSeq == null || String(s.stationSeq) === String(stationSeq)));
    if (!targetStation) continue;
    const promotedOrigin = normalizedStations.find((s) => s.isOrigin) || null;
    const terminalStop = normalizedStations.find((s) => s.isTerminal) || null;

    const sortedLegs = entry.buses
      .map((bus) => {
        const diff = targetStation.stationSeq - bus.currentStationSeq;
        const stopsAway = diff > 0 ? diff : totalStops + diff;
        return { bus, stopsAway };
      })
      .sort((a, b) => a.stopsAway - b.stopsAway);

    const secPerStop =
      entry.route.routeType === 'WIDE' || entry.route.routeType === 'AIRPORT' ? 120 : 90;
    const firstBus = sortedLegs[0] ? buildArrivalLeg(sortedLegs[0].bus, sortedLegs[0].stopsAway, secPerStop) : null;
    const secondBus = sortedLegs[1] ? buildArrivalLeg(sortedLegs[1].bus, sortedLegs[1].stopsAway, secPerStop) : null;

    const turnStation = entry.stations.find((s) => s.turnYn === 'Y') || null;
    const turnSeq = turnStation?.stationSeq ?? null;
    const isInbound = turnSeq !== null && targetStation.stationSeq > turnSeq;
    const isOrigin = targetStation.isOrigin === true;
    const isTerminal = targetStation.isTerminal === true;

    candidates.push({
      arrivalId: `GBIS-${targetStation.stationId}-${entry.route.routeId}`,
      provider: 'GBIS',
      stationId: targetStation.stationId,
      stationName: targetStation.stationName,
      mobileNo: targetStation.mobileNo,
      routeId: entry.route.routeId,
      routeName: entry.route.routeName,
      routeType: entry.route.routeType,
      companyName: entry.route.companyName,
      directionText: targetStation.directionText,
      nextStationName: targetStation.nextStationName,
      directionLabel: targetStation.directionLabel,
      isOrigin,
      isTerminal,
      status: firstBus ? 'RUNNING' : isOrigin ? 'WAITING_AT_GARAGE' : 'NO_INFO',
      firstBus,
      secondBus,
      schedule: {
        upFirstTime: entry.route.upFirstTime || '',
        upLastTime: entry.route.upLastTime || '',
        downFirstTime: entry.route.downFirstTime || '',
        downLastTime: entry.route.downLastTime || '',
        firstTime: isInbound
          ? entry.route.downFirstTime || entry.route.upFirstTime || ''
          : entry.route.upFirstTime || entry.route.downFirstTime || '',
        lastTime: isInbound
          ? entry.route.downLastTime || entry.route.upLastTime || ''
          : entry.route.upLastTime || entry.route.downLastTime || '',
        peekAlloc: entry.route.peekAlloc ?? null,
        nPeekAlloc: entry.route.nPeekAlloc ?? null,
        staOrder: targetStation.stationSeq,
        turnSeq,
        firstStationSeq: promotedOrigin?.stationSeq ?? null,
        lastStationSeq: terminalStop?.stationSeq ?? null,
        isOrigin,
        isTerminal,
        originStationName: isInbound
          ? entry.route.endStationName || turnStation?.stationName || entry.route.startStationName
          : promotedOrigin?.stationName || entry.route.startStationName || entry.stations[0]?.stationName || '',
      },
      fetchedAt,
    });
  }

  if (stationId === YATAP_HIGH_SCHOOL_STATION_ID && (!routeId || routeId === '241221002')) {
      const mokryeonArrivals = getMockStationArrivals({
        stationId: MOKRYEON_SK_STATION_ID,
        stationName: '목련마을SK아파트.성남시차량등록사업소',
        mobileNo: '07309',
        routeId: '241221002',
        fetchedAt,
      });
      const route8Arrival = mokryeonArrivals.find((a) => a.routeId === '241221002' || a.routeName === '8');
      if (route8Arrival) {
        const linkedItem = {
          ...route8Arrival,
          arrivalId: `GBIS-${stationId}-241221002-LINKED`,
          stationId,
          stationName: '야탑고교.예비군훈련장',
          mobileNo: '07294',
          isLinkedArrival: true,
          linkedStation: {
            sourceStationId: MOKRYEON_SK_STATION_ID,
            sourceStationName: '목련마을SK아파트.성남시차량등록사업소',
            sourceMobileNo: route8Arrival.mobileNo || '07309',
            sourceStaOrder: route8Arrival.schedule?.staOrder || 2,
            badgeKo: LINKED_ROUTE_8_BADGE_KO,
            noticeKo: LINKED_ROUTE_8_NOTICE_KO,
          },
        };
        const exists = candidates.some((a) => a.routeId === '241221002' || a.routeName === '8');
        if (!exists) {
          candidates.push(linkedItem);
        }
      }
  }
  if (candidates.length > 0) return candidates;

  // Fallback synthesis when a LIVE route station timed out or a Bundang stop outside the 6 demo routes is clicked
  if (stationId) {
    const matchedStop = MOCK_SEONGNAM_STATIONS.find((s) => s.stationId === stationId);
    const resolvedName = stationName || matchedStop?.stationName || '성남 정류소';
    const resolvedMobile = mobileNo || matchedStop?.mobileNo || '';
    const fallbackRoute = MOCK_ROUTE_CATALOG[routeId || DEFAULT_ROUTE_ID]?.route || MOCK_ROUTE_CATALOG[DEFAULT_ROUTE_ID].route;
    const fallbackPos = matchedStop?.position
      ? { lat: matchedStop.position.lat + 0.004, lng: matchedStop.position.lng + 0.002, bearing: 185, speedKmh: 26 }
      : { lat: 37.388, lng: 127.1246, bearing: 185, speedKmh: 26 };

    return [
      {
        arrivalId: `GBIS-${stationId}-${fallbackRoute.routeId}`,
        provider: 'GBIS',
        stationId,
        stationName: resolvedName,
        mobileNo: resolvedMobile,
        routeId: fallbackRoute.routeId,
        routeName: fallbackRoute.routeName,
        routeType: fallbackRoute.routeType,
        companyName: fallbackRoute.companyName,
        directionText: formatDirectionLabel(fallbackRoute.endStationName),
        nextStationName: '',
        directionLabel: '',
        status: 'RUNNING',
        firstBus: {
          rawEtaSec: 180,
          stopsAway: 2,
          currentStationSeq: 5,
          currentStationId: '206000153',
          currentStationName: '이전 정류소 인근',
          vehicleNo: '경기70바1234',
          position: fallbackPos,
          crowding: 'LOW',
          remainSeats: fallbackRoute.routeType === 'WIDE' || fallbackRoute.routeType === 'AIRPORT' ? 16 : null,
          isLowFloor: true,
          isLastBus: false,
        },
        secondBus: {
          rawEtaSec: 720,
          stopsAway: 6,
          currentStationSeq: 2,
          currentStationId: '206000310',
          currentStationName: '기점 방면 구간',
          vehicleNo: '경기70바5678',
          position: null,
          crowding: 'MEDIUM',
          remainSeats: fallbackRoute.routeType === 'WIDE' || fallbackRoute.routeType === 'AIRPORT' ? 9 : null,
          isLowFloor: false,
          isLastBus: false,
        },
        schedule: {
          upFirstTime: fallbackRoute.upFirstTime || '',
          upLastTime: fallbackRoute.upLastTime || '',
          downFirstTime: fallbackRoute.downFirstTime || '',
          downLastTime: fallbackRoute.downLastTime || '',
          firstTime: fallbackRoute.upFirstTime || '',
          lastTime: fallbackRoute.upLastTime || '',
          peekAlloc: fallbackRoute.peekAlloc ?? null,
          nPeekAlloc: fallbackRoute.nPeekAlloc ?? null,
          staOrder: 7,
          turnSeq: null,
          isOrigin: false,
          originStationName: fallbackRoute.startStationName || '',
        },
        fetchedAt,
      },
    ];
  }

  return [];
}
