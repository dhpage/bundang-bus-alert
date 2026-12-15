/**
 * src/services/stationGuidance.js
 * 프론트엔드용 정류장별 특별 안내 메타데이터 및 8번 버스 가상 도착 연동 상수/헬퍼
 */

export const YATAP3_NONSTOP_STATION_ID = '206000373';
export const MOKRYEON_SK_STATION_ID = '206000273';
export const YATAP_HIGH_SCHOOL_STATION_ID = '206000121';
export const LINKED_ROUTE_8_ID = '241221002';

export const LINKED_ROUTE_8_BADGE_KO = '목련마을SK아파트.성남시차량등록사업소 정차 기준 (도달 시간 거의 동일)';
export const LINKED_ROUTE_8_NOTICE_KO = '8번 버스는 목련마을SK아파트.성남시차량등록사업소에 정차하며 두 정거장 도달 시간이 거의 같아 참고용으로 연동 표시됩니다.';

/**
 * 야탑고교.예비군훈련장 정류장 판정
 */
export function isYatapHighSchoolStation(stationOrHints) {
  if (!stationOrHints) return false;
  const sId = String(stationOrHints.stationId || stationOrHints.id || '');
  const sName = String(stationOrHints.stationName || stationOrHints.name || '');
  const mNo = String(stationOrHints.mobileNo || stationOrHints.mobileNumber || '');

  if (sId === YATAP_HIGH_SCHOOL_STATION_ID || mNo === '07294') return true;
  return /야탑고교.*예비군훈련장/i.test(sName);
}

/**
 * 목련마을SK아파트.성남시차량등록사업소 정류장 판정
 */
export function isMokryeonSkStation(stationOrHints) {
  if (!stationOrHints) return false;
  const sId = String(stationOrHints.stationId || stationOrHints.id || '');
  const sName = String(stationOrHints.stationName || stationOrHints.name || '');
  const mNo = String(stationOrHints.mobileNo || stationOrHints.mobileNumber || '');

  if (sId === MOKRYEON_SK_STATION_ID || mNo === '07309') return true;
  return /목련마을\s*SK\s*아파트.*성남시\s*차량등록사업소/i.test(sName);
}

/**
 * 야탑3치안센터 하행 (테크노파크·아파트동 방면) 판정
 */
export function isYatap3DownboundStation(stationOrHints) {
  if (!stationOrHints) return false;
  const sId = String(stationOrHints.stationId || stationOrHints.id || '');
  const mNo = String(stationOrHints.mobileNo || stationOrHints.mobileNumber || '');
  const sName = String(stationOrHints.stationName || stationOrHints.name || '');
  const dir = String(stationOrHints.directionText || stationOrHints.direction || '');

  if (sId === YATAP3_NONSTOP_STATION_ID || mNo === '07378') return true;
  if (/야탑3치안센터/i.test(sName) && (/테크노파크/i.test(dir) || /아파트동/i.test(dir))) return true;
  return false;
}

/**
 * 정류장별 특별 안내 메타데이터 반환
 */
export function getStationGuidance(stationOrHints) {
  if (!stationOrHints) return null;

  if (isYatap3DownboundStation(stationOrHints)) {
    return {
      type: 'NON_STOP_WARNING',
      severity: 'warning',
      stationKey: 'YATAP3_DOWNBOUND',
      titleKo: '무정차 통과 주의',
      messageKo: '이 정류장은 버스가 무정차 통과합니다.',
      detailKo: '테크노파크·아파트동 방면 하행 정류장은 버스가 정차하지 않고 통과하므로 인접 정류장을 이용해 주세요.',
    };
  }

  if (isMokryeonSkStation(stationOrHints)) {
    return {
      type: 'ALIGHT_RECOMMENDATION',
      severity: 'info',
      stationKey: 'MOKRYEON_SK',
      recommendedStationId: YATAP_HIGH_SCHOOL_STATION_ID,
      recommendedStationName: '야탑고교.예비군훈련장',
      titleKo: '하차 정류장 권장 안내',
      messageKo: '하차 시 야탑고교.예비군훈련장 정류장에서 하차하시는 것을 권장합니다.',
      detailKo: '인접한 야탑고교.예비군훈련장 정류장과 이동 동선이 가까워 하차 시 더욱 편리합니다.',
    };
  }

  if (isYatapHighSchoolStation(stationOrHints)) {
    return {
      type: 'LINKED_BUS_INFO',
      severity: 'linked',
      stationKey: 'YATAP_HIGH_SCHOOL',
      linkedSourceStationId: MOKRYEON_SK_STATION_ID,
      linkedSourceStationName: '목련마을SK아파트.성남시차량등록사업소',
      linkedRouteName: '8',
      titleKo: '8번 버스 인접 정류장 연동 안내',
      messageKo: '8번 버스는 인접한 목련마을SK아파트.성남시차량등록사업소 정류장 도착 정보를 함께 연동해 안내합니다.',
      detailKo: '두 정거장 간 도달 시간이 거의 동일하여 참고용으로 실시간·시간표 도착 정보를 함께 표시합니다.',
    };
  }

  return null;
}
