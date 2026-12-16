# API Inventory & Environment Variable Specification

본 문서는 **분당 버스 알리미** 프로젝트에서 연동하는 **12개 승인 API + 1개 신청 예정 API**와 지도 렌더링 엔진, 그리고 서버리스 환경변수 규칙을 정의합니다. 여러 에이전트 및 팀원이 협업할 때 반드시 본 문서의 환경변수명과 역할 구분을 기준으로 작업합니다.

---

## 1. 환경변수(Environment Variables) 총괄표

> **보안 절대 원칙**
> 1. 모든 외부 API 키에는 **`VITE_` 접두사를 절대 붙이지 않습니다.** (`VITE_*` 변수는 프론트엔드 번들에 평문 노출됨)
> 2. 모든 API 키는 로컬의 `.env`(Git 추적 제외) 및 **Netlify Environment Variables**에만 등록하며, 오직 **`netlify/functions/` 서버리스 함수 내부(`process.env.*`)** 에서만 읽습니다.
> 3. 공공데이터포털(`data.go.kr`)에서 발급받은 11개 API는 단일 인증키 **`DATA_GO_KR_API_KEY`** 를 공통으로 사용합니다. (Decoding 원본 키 기준 저장 후 `URLSearchParams`로 안전하게 인코딩하거나, 키 형식에 맞춰 공통 헬퍼에서 처리)

| 환경변수명 | 제공 플랫폼 | 적용 API 수 | 상태 | 비고 |
| --- | --- | :---: | :---: | --- |
| `DATA_GO_KR_API_KEY` | 공공데이터포털 (data.go.kr) | **11개** | 승인 완료 | GBIS(5) · TOPIS(3) · TAGO(2) · 행안부/KLID(1) 공통 키 |
| `ADMIN_PASSWORD` | 자체 관리자 인증 (`/admin`) | **내부 2개** | 운영 중 | 피드백 관리자 로그인 SHA-256 비교 및 HMAC 세션 토큰 서명용 (서버 전용) |
| `SEOUL_TDATA_API_KEY` | 서울 T-Data (교통빅데이터플랫폼) | **1개** | 승인 완료 | V2X 실시간 신호 상태·잔여시간 |
| `GYEONGGI_TRAFFIC_API_KEY` | 경기도 교통정보 (신청 예정) | **1개** | 신청 예정 | 경기도 도로 소통·돌발정보 |
| `GEMINI_API_KEY` | Google Gemini REST API (`gemini-2.5-flash`) | **내부 1개** | **Wave 2 연동 (선택)** | `netlify/functions/ai-assistant.js` 서버 전용 (미설정 시 스마트 로컬 규칙 기반 AI 분석으로 자동 폴백) |
| `VITE_API_BASE_URL` *(공개 도메인 전용)* | Capacitor 네이티브 앱 전환 대비 | **클라이언트 공통** | **Wave 2 도입 (선택)** | 비밀 키가 아닌 공개 서버 도메인(예: `https://bundang-bus-alert.netlify.app`). 웹 기본값은 빈 문자열(`""`, 상대 경로 사용) |

---

## 2. 외부 API 상세 목록 (승인 12개 + 예정 1개)

### A. 공공데이터포털 (`DATA_GO_KR_API_KEY` 공통 — 11개)

#### 1) 경기도 버스정보시스템 (GBIS) — 5개 (분당·성남 핵심 데이터)
| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 01 | **GBIS 노선** | 경기도 버스노선 조회 | 노선 ID, 노선번호(예: 380), 노선유형(일반/광역/마을), 기종점, 배차간격, 경유 정류소 순서 | 노선 메타 / 경로 |
| 02 | **GBIS 위치** | 경기도 버스위치정보 조회 | 노선별 운행 중 차량 목록, 현재 정류소 순번, 차량번호, 저상버스 여부, 잔여좌석/혼잡도 | `NormalizedBus` |
| 03 | **GBIS 도착** | 경기도 버스도착정보 조회 | 정류소별 1·2번째 버스 도착예정시간(분/초), 남은 정류장 수, 현재 위치, 혼잡도, 빈자리 | `NormalizedArrival` |
| 04 | **GBIS 정류소** | 경기도 버스정류소 조회 | 정류소명·모바일번호(예: `07-155`) 검색, WGS84 좌표(`lat`, `lng`), 경유 노선 목록 | 정류소 메타 |
| 05 | **GBIS 기반정보** | 경기도 버스 기반정보 조회 | 지역·운수사·기반 마스터 데이터 및 코드 매핑 정보 | 캐시 / 마스터 |

**v4.1 Dev 정류장·노선 응답**

| Functions 경로 | 요청과 반환값 |
| --- | --- |
| `gbis-station` | `keyword` 검색 또는 `lat`·`lng` 주변 조회. `data.stations[]`의 ID·이름·번호·위치에 `nextStationName`, `directionLabel`을 포함합니다. |
| `gbis-route` | 노선 상세의 경유 정류장마다 원본 순번, 다음 실제 정차장, 방면, `isOrigin`과 `isTerminal`을 제공합니다. |
| `gbis-arrival` | `stationId`와 선택적인 `routeId`, `stationSeq`로 조회합니다. `data[]`의 다음 정차장과 방면은 해당 노선의 방문 기준입니다. 시간표에도 유효한 첫 정차 순번과 시점 여부를 반영합니다. |
| `route-plan` *(v4.2 Wave 2)* | 출발지·도착지(정류장 ID·이름·좌표)와 정렬 기준(`FASTEST` / `MIN_TRANSFER` / `LOWEST_FARE`)을 받아 GBIS 실시간 도착 보강 및 성남·분당 핵심 노선 그래프 폴백으로 **직통 및 1회 환승 경로(`candidates[]`)**와 성남시 중형택시 요금 비교(`taxiComparison`)를 `StandardEnvelope`로 반환합니다. |
| `ai-assistant` *(v4.4 보강)* | 자연어 교통 질문(`query`)과 앱 컨텍스트(`selectedStation`, `selectedRoute`, `arrivals`, `routeCandidates`, `activeRoutePlan`, `userLocation`, `mapCenter`, `departAt`)를 받아 `netlify/functions/_lib/` 서버 직접 호출 및 상·하행 다중 후보 정류장 탐색으로 4대 질문 의도(빠른 경로·택시 vs 버스 비교·곧 도착 버스 추천·직통/환승 안내)를 검증합니다. `answerKo`, `highlights`, `intentType`, `basisLabelKo`, `summaryBadges`, `comparison`, `recommendedRoute`, `fastestArrivals`, `suggestedPrompts`, `actions`를 반환하며 `GEMINI_API_KEY` 미설정·호출 실패 시 `LOCAL_SMART`로 자동 폴백합니다. |

GBIS 검색·주변 원본에는 방향 필드가 없을 수 있습니다. 원본 필드가 있으면 `'차고지대기(미정차)'`, `'배차대기'`, `'가상정류소(경유)'` 등 비정상·미정차 문구를 공용 정제 헬퍼(`directionLabels.js`)로 제거한 뒤 우선 사용하고, 없으면 정류장별 경유 노선의 행선지 빈도로 대표 방면을 두 곳까지 표시합니다. 경유 노선이 3개 이하이고 신뢰할 수 있는 모든 방문이 같은 다음 정류장을 가리킬 때만 경유 목록에서 `nextStationName`을 보완합니다. 도착 응답(`gbis-arrival`)과 노선 경유 목록(`gbis-route`)에도 동일한 비정상 방면 정제가 적용됩니다. 미확인 필드는 빈 문자열입니다. 방면은 노선별 다음 정차장과 다를 수 있습니다.

한 요청에서 최대 12개 정류장의 경유 노선을 조회하고 이 중 최대 4개 정류장의 경유 순서를 상세 확인합니다. 보완 작업은 최대 1.8초만 기다립니다. 일부 외부 요청이 실패해도 기본 검색 목록은 반환합니다. 검색어 해석과 자모 비교는 브라우저에서 실행되며 별도 AI API 키가 필요하지 않습니다.

#### 2) 서울특별시 교통정보과 (TOPIS / 서울 버스) — 3개 (분당↔서울 광역·간선 환승 연계)
| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 06 | **TOPIS 노선** | 서울 버스노선정보 조회 | 서울 면허 노선 기본정보 및 경유 정류소 목록 | 노선 메타 / 경로 |
| 07 | **TOPIS 위치** | 서울 버스위치정보 조회 | 실시간 GPS 좌표, 구간 속도, 차량번호, 혼잡도, 저상 여부 | `NormalizedBus` |
| 08 | **TOPIS 도착** | 서울 버스도착정보 조회 | 정류소·노선별 1·2번째 도착 메시지 및 예정 시간(초), 혼잡도 | `NormalizedArrival` |

#### 3) 국토교통부 전국 대중교통 (TAGO) — 2개 (타 권역 확장 및 폴백)
| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 09 | **TAGO 노선** | 전국 버스노선정보 조회 | 도시코드 기반 노선 기본정보 및 경유 정류소 목록 (GBIS/TOPIS 외 권역 호환) | 노선 메타 / 경로 |
| 10 | **TAGO 위치** | 전국 버스위치정보 조회 | 도시코드·노선 ID 기반 실시간 버스 위치 및 차량 정보 | `NormalizedBus` |

#### 4) 행정안전부 · 한국지역정보개발원 (KLID) — 1개
| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 11 | **행안부·KLID 신호등** | 실시간 신호등 정보 조회 | 교차로 위치·신호등 식별자, 신호 주기 및 실시간 신호 현시 정보 | `NormalizedSignal` |

---

### B. 서울 T-Data (`SEOUL_TDATA_API_KEY` — 1개)

| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 12 | **서울 T-Data V2X** | V2X 실시간 신호 상태·잔여시간 | C-ITS 교차로 방향별 현재 신호 상태(적/황/녹/화살표) 및 **잔여시간(초)** | `NormalizedSignal` |

---

### C. 신청 예정 API (`GYEONGGI_TRAFFIC_API_KEY` — 1개)

| No. | 구분 | API 역할 | 주요 활용 데이터 | 정규화 타깃 규격 |
| :-: | --- | --- | --- | --- |
| 13 | **경기도 교통정보** *(예정)* | 경기도 도로 소통·돌발정보 | 분당·판교 주요 간선도로 사고·공사·통제 돌발 이벤트 및 구간 소통 정체 정보 | `NormalizedIncident` |

> **설계 참고**: 13번 API 키 발급 전까지는 `NormalizedIncident` 빈 배열(`[]`) 또는 개발용 Mock 어댑터를 반환하도록 설계하여, `src/engine/`의 도착 예측 함수 시그니처 변경 없이 즉시 연동될 수 있게 유지합니다.

---

## 3. 지도 렌더링 엔진 (Map Engine)

| 구분 | 기술 스택 | 역할 및 레이어 구성 |
| --- | --- | --- |
| **지도 엔진** | **MapLibre GL JS** | 오픈소스 WebGL 벡터 지도 렌더링 (`src/components/map/`). 별도 유료 지도 SDK 종속 없이 오픈 벡터 타일 스타일 위에 **① 정류소 레이어, ② 노선 폴리라인 레이어, ③ 실시간 버스(`NormalizedBus`) 마커 레이어, ④ 실시간 신호등(`NormalizedSignal`) 및 돌발정보(`NormalizedIncident`) 오버레이**를 렌더링합니다. |

---

### v4.1 Dev 교차로 좌표 기준

`src/services/intersectionData.js`의 교차로 114곳은 [OpenFreeMap](https://openfreemap.org/) 벡터 타일(`20261122_124456_pt`, 줌 14)에서 얻은 도로 중심선 교점을 바탕으로 정리했습니다. 분리 차로의 인접 교점은 같은 도로 쌍을 기준으로 묶어 대표점을 구했습니다. 좌표 데이터의 원천은 [© OpenStreetMap 기여자, ODbL](https://www.openstreetmap.org/copyright)입니다. 경위도는 WGS84이며 MapLibre에는 경도, 위도 순으로 전달합니다.

- 서버와 브라우저의 모의 신호가 이 목록을 공유합니다. 예를 들어 야탑역사거리(성남대로·야탑로)는 북위 37.4098718°, 동경 127.1287492°입니다. 좌표는 교차로 중심의 추정치입니다. 신호기 설치 지점이나 실제 현시를 보증하지 않습니다.
- 실시간 응답은 동일한 교차로 ID가 있거나 ID 없이 고유한 이름이 일치할 때 기준점과의 거리를 확인합니다. 40m 이내만 보정하고 나머지는 공급자 좌표를 유지합니다. 향후 V2X 어댑터도 같은 함수 `correctIntersectionPosition`을 사용할 수 있습니다.
- 모의 신호는 `isSimulated: true`입니다. 지도에는 주기 추정으로 표시하며 실시간 예측 입력에서 제외합니다.

좌표 점검 시에는 같은 버전의 줌 14 타일 24개에서 `transportation_name` 레이어를 읽고, 각 기준점에서 해당 도로명의 선분까지 수직으로 투영해 거리를 계산했습니다. 114곳 모두 두 도로의 중심선에서 각각 14m 이내였습니다. 분리 차로에서는 양방향 차로 사이에 대표점이 놓일 수 있습니다. 이 수치는 기준점과 도로 선분 사이의 거리이며 현장 측량 오차를 나타내지 않습니다. 브라우저 검사는 별도로 두 줌 수준에서 신호 마커 중앙과 지도 투영점의 차이가 각 축 1.5 CSS 픽셀 미만인지 확인합니다.

## 4. 로컬 `.env.example` 기준 템플릿 (참고용)

실제 `.env` 작성 시 아래 키 이름을 표준으로 사용합니다. (실제 키 값은 절대 문서나 Git에 기록하지 않음)

```dotenv
# 공공데이터포털 11개 API 공통 인증키 (GBIS 5 + TOPIS 3 + TAGO 2 + 행안부·KLID 1)
DATA_GO_KR_API_KEY=

# 관리자 전용 피드백 대시보드(/admin) 비밀번호 (서버 전용 검증 · 프론트 노출 금지)
ADMIN_PASSWORD=

# 서울 T-Data V2X 실시간 신호 상태·잔여시간 API 키
SEOUL_TDATA_API_KEY=

# [신청 예정] 경기도 도로 소통·돌발정보 API 키
GYEONGGI_TRAFFIC_API_KEY=

# [선택 - 4단계 AI 교통 비서] Google Gemini API 키 (netlify/functions/ai-assistant.js 서버 전용 · 미설정 시 스마트 로컬 분석 자동 폴백)
GEMINI_API_KEY=

# [선택 - Capacitor 앱 전환 대비 공개 서버 도메인] 비밀 키가 아닌 공개 도메인만 허용 (웹 기본값: 빈 문자열 "")
VITE_API_BASE_URL=
```

## v4.5 Dev · Android와 웹 통신

`.env.capacitor`에는 `VITE_API_BASE_URL=https://bundang-bus-alert.netlify.app` 한 줄만 둡니다. 웹 빌드는 기본 상대 경로를 사용합니다. 서버 인증 정보는 Netlify Functions 환경에만 설정합니다. 앱을 설치하기 전에 변경한 Functions를 해당 사이트에 배포해야 합니다.

| 항목 | 동작 |
| --- | --- |
| 공통 CORS | `_lib/cors.js`에서 HTTPS·HTTP localhost, capacitor://localhost, 위 Netlify 사이트와 포트가 있는 로컬 루프백 개발 출처를 검사합니다. 허용 출처에만 일치하는 Origin을 반환합니다. |
| 적용 범위 | gbis-arrival, gbis-location, gbis-route, gbis-station, traffic-signals, route-plan, ai-assistant, feedback-room, feedback-typing, feedback-admin |
| 사전 요청 | OPTIONS는 204로 응답하며 Authorization과 Content-Type을 허용합니다. 실제 요청의 관리자 인증과 서버 입력 검증은 유지됩니다. |
| 탑승 후보와 ETA | 기존 gbis-station, gbis-arrival, gbis-route를 사용합니다. 재추천에 동의하면 route-plan에 현재 위치와 목적지를 보냅니다. |
| 센서 | Capacitor Geolocation 및 Local Notifications, 웹 Geolocation·DeviceMotion·Notification을 사용합니다. 마이크 주파수 분석과 확정 탑승 로그는 기기 내부에서 처리합니다. |

## v4.6 Dev · 시간표 정규화·공식 보완 및 캐싱 규격

| 항목 | 동작 |
| --- | --- |
| 필드 정규화 | 정류장 순번(`stationSeq`, `staOrder`, `order`, `staSeq`, `estiSeq`), 첫차·막차(`upFirstTime`/`downFirstTime`/`firstBusTime` 등, `'00:00'` 결측 플레이스홀더 제거 및 반대 방향 폴백 `directionFallback`), 배차간격(`peekAlloc`/`nPeekAlloc` 및 `'10~15'`·`'12분'` 문자열)을 표준화합니다. |
| 공식 보완 (`_lib/gbisPublic.js`) | 공공데이터포털 노선·정류장 API가 일일 한도 초과(`code 22`) 또는 오류를 반환할 때 서버 전용으로 경기버스정보 공식 엔드포인트(`schBusAPI.action`)를 조회해 노선 시간표·경유 정류장을 보완합니다. `DATA_GO_KR_API_KEY`는 외부로 전달하지 않습니다. |
| 장기 캐싱 및 중복 제거 | 노선 메타데이터(`ROUTE_META_CACHE_TTL_MS`)를 3시간 인메모리 캐시하고 동시 요청 중복 제거(`pendingRouteBundles`)로 한도 재소진을 방지합니다. 일시 조회 실패 번들은 캐시하지 않습니다. |
| 시간표 상태 스키마 | `arrival.schedule.status`는 `available`(`source`: `fixed` / `interval_estimated` / `official_fallback`), `quota_or_fetch_failed`(재시도 가능 조회 지연), `unavailable_upstream`(원본 운행 정보 미등록) 3가지로 구분하며 모든 응답에 `_lib/cors.js` 헤더를 유지합니다. |
