# API Inventory & Environment Variable Specification

본 문서는 **분당 버스 알리미 v4.10 Beta (4.10.0-beta.1)** 프로젝트에서 연동하는 **12개 승인 API + 1개 신청 예정 API**와 지도 렌더링 엔진, 그리고 서버리스 환경변수 규칙을 정의합니다. 여러 에이전트 및 팀원이 협업할 때 반드시 본 문서의 환경변수명과 역할 구분을 기준으로 작업합니다.

---

## 1. 환경변수(Environment Variables) 총괄표

> **보안 절대 원칙**
> 1. 모든 외부 API 키에는 **`VITE_` 접두사를 절대 붙이지 않습니다.** (`VITE_*` 변수는 프론트엔드 번들에 평문 노출됨)
> 2. 모든 API 키는 로컬의 `.env`(Git 추적 제외) 및 **Netlify Environment Variables**에만 등록하며, 오직 **`netlify/functions/` 서버리스 함수 내부(`process.env.*`)** 에서만 읽습니다.
> 3. 공공데이터포털(`data.go.kr`)에서 발급받은 11개 API는 단일 인증키 **`DATA_GO_KR_API_KEY`** 를 공통으로 사용합니다. (Decoding 원본 키 기준 저장 후 `URLSearchParams`로 안전하게 인코딩하거나, 키 형식에 맞춰 공통 헬퍼에서 처리)

| 환경변수명 | 제공 플랫폼 | 적용 API 수 | 상태 | 비고 |
| --- | --- | :---: | :---: | --- |
| `DATA_GO_KR_API_KEY` | 공공데이터포털 (data.go.kr) | **11개** | 승인 완료 | GBIS(5) · TOPIS(3) · TAGO(2) · 행안부/KLID(1) 공통 키 |
| `SUPABASE_URL` | Supabase | 서버 설정·채팅 공개 | Wave 4-B | 프로젝트 URL |
| `SUPABASE_ANON_KEY` | Supabase | 서버 설정·채팅 공개 | Wave 4-B | publishable 또는 기존 anon 키 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase | 서버 전용 | Wave 4-A | secret 또는 기존 service_role 키. 관리자·계정 삭제와 제한된 계정 확인 |
| `ADMIN_PASSWORD` | 자체 관리자 인증 (`/admin`) | **내부 관리 기능** | 운영 중 | 피드백 관리자 로그인 SHA-256 비교 및 HMAC 세션 토큰 서명용 (서버 전용) |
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
| `gbis-route-shape` | 같은 노선 조회 서비스의 `getBusRouteLineListv2`로 도로 좌표를 제공합니다. |
| `gbis-arrival` | `stationId`와 선택적인 `routeId`, `stationSeq`로 조회합니다. `data[]`의 다음 정차장과 방면은 해당 노선의 방문 기준입니다. 시간표에도 유효한 첫 정차 순번과 시점 여부를 반영합니다. |
| `route-plan` *(v4.2 Wave 2)* | 출발지·도착지(정류장 ID·이름·좌표)와 정렬 기준(`FASTEST` / `MIN_TRANSFER` / `LOWEST_FARE`)을 받아 GBIS 실시간 도착 보강 및 성남·분당 핵심 노선 그래프 폴백으로 **직통 및 1회 환승 경로(`candidates[]`)**와 성남시 중형택시 요금 비교(`taxiComparison`)를 `StandardEnvelope`로 반환합니다. |
| `ai-assistant` *(v4.4 보강)* | 자연어 교통 질문(`query`)과 앱 컨텍스트(`selectedStation`, `selectedRoute`, `arrivals`, `routeCandidates`, `activeRoutePlan`, `userLocation`, `mapCenter`, `departAt`)를 받아 `netlify/functions/_lib/` 서버 직접 호출 및 상·하행 다중 후보 정류장 탐색으로 4대 질문 의도(빠른 경로·택시 vs 버스 비교·곧 도착 버스 추천·직통/환승 안내)를 검증합니다. `answerKo`, `highlights`, `intentType`, `basisLabelKo`, `summaryBadges`, `comparison`, `recommendedRoute`, `fastestArrivals`, `suggestedPrompts`, `actions`를 반환하며 `GEMINI_API_KEY` 미설정·호출 실패 시 `LOCAL_SMART`로 자동 폴백합니다. |

GBIS 응답에 방향이 없으면 신뢰할 수 있는 경유 순서와 좌표로 직진 우선 대표 방면 한 곳을 계산합니다. 근거가 없으면 확인하지 못한 방향으로 표시합니다.

방향 조회의 동시성 제한과 캐싱은 아래 v4.7 규격을 따릅니다. 검색어 해석과 자모 비교는 브라우저에서 실행됩니다.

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

`.env.capacitor`의 공개 주소는 `https://bundang-bus-alert.vercel.app`입니다. Netlify로 변경하려면 주석의 주소를 적용하고 앱을 다시 빌드·동기화합니다. 웹은 상대 경로를 사용합니다.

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

## v4.7 Dev · 4.7.0

### 경로와 정류장

| 호출 | v4.7 계약 |
| --- | --- |
| `route-plan` GET·POST | `departAt`은 선택적 ISO 날짜·시각입니다. 시간대 생략 시 KST, 값 생략 시 현재 시각을 사용합니다. 잘못된 날짜는 400입니다. |
| `route-plan` 결과 | `serviceStatus`는 AVAILABLE, OUT_OF_SERVICE, SCHEDULE_UNAVAILABLE, NO_ROUTE 중 하나입니다. 후보마다 `estimatedArrivalAt`, 버스 구간마다 `boardingAt`, `waitSec`, `waitSource`(REALTIME 또는 TIMETABLE)를 반환합니다. 종료 후에는 가능한 경우 `firstDeparture`와 `taxiAlternative`를 제공합니다. |
| `ai-assistant` | 경로 의도에 대한 기준 시각을 해석해 같은 검증 도구에 전달합니다. 실시간 조회는 출발 후보 4곳과 환승 후보 4곳까지이며, 같은 정류장 반복 방문은 순번으로 구분합니다. |
| `gbis-station` GET | 자동완성은 `directions=none`, 제출 검색은 `directions=results`입니다. 제출 결과를 12개 단위로 나눠 경유 목록은 최대 4곳, 노선 상세는 최대 3개씩 동시에 조회합니다. 기본 조회는 4곳만 보완합니다. 1.8초 한도 안에서 검증된 경유 목록과 원본 필드를 사용합니다. |
| GBIS 공식 보완 | 공공 API가 일시적으로 제한되면 기존 GBIS 공식 검색·경유·운행 정보로 보완합니다. 공개 조회에 인증키를 보내지 않으며 방향 보완 캐시에는 노선 ID와 정적 정류장 정보만 둡니다. |

### 공지사항

`/.netlify/functions/notices`는 웹과 Capacitor에서 `buildFunctionUrl`로 호출합니다. 모든 응답에 공통 CORS와 `Cache-Control: no-store`를 적용합니다. 성공 데이터는 `data.notices[]`입니다.

| 메서드 | 인증 및 본문 |
| --- | --- |
| GET | 공개 목록을 고정 우선, 같은 그룹은 최신 등록 순으로 반환합니다. |
| POST | 관리자가 `tag`(1~40자), `title`(1~120자), `content`(1~5000자), `pinned`(선택, 불리언)를 전송합니다. |
| PUT·PATCH | ID와 전체 내용 또는 바뀐 필드만 보냅니다. |
| DELETE | 삭제 대상 ID를 본문 또는 쿼리의 `id`로 전달합니다. |
| OPTIONS | 허용 출처에 Authorization, Content-Type 헤더와 사용 가능한 메서드를 안내합니다. |

쓰기는 `feedback-admin` 로그인으로 발급한 12시간 HMAC Bearer 토큰을 `_lib/adminAuth.js`에서 검증합니다. 인증 실패 401, 잘못된 입력 400, 없는 ID 404, 저장소 오류 503을 반환합니다. 비밀값은 Vercel 또는 Netlify 서버 환경에만 둡니다. Capacitor의 공개 `VITE_API_BASE_URL` 설정을 그대로 사용합니다.

서버가 최초 조회 시 기본 공지를 한 번 저장합니다. 빈 목록은 유지하며 revision 조건부 갱신으로 동시 변경을 보호합니다. 로컬 파일은 잠금과 파일 교체를 사용합니다.

### 교통 가계부

외부 결제 API를 호출하지 않습니다. [경기도 G-Bus 요금표](https://web1.gg.go.kr/contents/contents.do?ciIdx=629&menuId=2344)와 [성남시 마을버스 요금 안내](https://www.newsis.com/view/NISX20251014_0003361522)를 기준으로 `src/engine/fareLedger.js`에 성인·청소년·어린이 카드 요금을 분리했습니다. [수도권 통합요금제 안내](https://web1.gg.go.kr/contents/contents.do?ciIdx=1226&menuId=2989)에 따라 같은 노선 재승차를 제외하고 30분 이내, 야간 21시~다음 날 7시에는 60분 이내 최대 4회 환승을 계산합니다. 높은 기본요금의 차액과 10km 또는 30km를 초과한 누적 거리 5km당 할증을 반영합니다. 시내 단독 승차는 거리비례로 추정하며 노선별 단일요금, 조조 할인이나 별도 할인에 따른 차이는 개별 금액으로 수정합니다.

## v4.8 Dev · 4.8.0

### GBIS 노선 도로 형상

`GET /.netlify/functions/gbis-route-shape?routeId=204000079`는 숫자 1~20자리의 노선 ID를 받습니다. 공용 `_lib/cors.js`가 웹과 Capacitor의 `https://localhost` 요청 및 OPTIONS를 처리합니다. 서버에서만 `DATA_GO_KR_API_KEY`를 사용해 기존 승인 서비스의 `busrouteservice/v2/getBusRouteLineListv2`를 호출합니다. XML과 JSON의 `busRouteLineList`를 `lineSeq` 순으로 정렬하고 중복점과 유효하지 않은 좌표를 제외합니다.

| 표준 응답의 data 필드 | 의미 |
| --- | --- |
| `routeId` | 조회한 노선의 문자열 ID |
| `coordinates` | 경도, 위도 순서의 숫자 쌍 배열. 형상이 없으면 빈 배열이며 클라이언트가 기존 정류장 좌표를 유지합니다. |
| `geometrySource` | `gbis_road`는 외부 조회, `cache`는 저장된 형상, `station_fallback`은 정류장 연결선 사용을 나타냅니다. |
| `expiresAt` | 성공한 형상의 만료 시각을 Unix 밀리초로 표시합니다. |

- 잘못된 ID는 400, 지원하지 않는 메서드는 405입니다. 한도 초과·장애·형상 미제공은 200으로 폴백을 반환합니다. 일반 실패는 1분, 한도 초과 시 미저장 노선은 서버 인스턴스별로 5분간 재호출을 억제합니다.
- 성공한 형상은 14일 동안 서버 메모리(최대 128개)와 Supabase에 캐시합니다. 로컬에서는 임시 파일도 지원합니다. 서버 인스턴스와 브라우저 각각에서 동시 요청을 합칩니다.
- 브라우저 메모리는 64개, localStorage의 `bundang-route-shapes-v1`은 최근 사용한 12개와 직렬화 기준 512,000자 이내로 제한합니다. 저장소가 가득 차거나 차단되면 메모리만으로 동작합니다.

### 안내 중 통신

기존 `gbis-arrival`에서 현재 승차 또는 하차 정류장과 순번에 맞는 도착 정보를 조회합니다. 재탐색 시 `route-plan`에 현재 GPS 출발 좌표와 원래 목적지를 보냅니다. 위치 이탈 계산과 소리 감지, 가계부 저장은 기기에서 처리합니다. 새로운 키 또는 추가 승인 서비스는 필요하지 않습니다.

## v4.9 Beta · 4.9.0-beta.1

세 환경변수는 로컬 .env와 Vercel 또는 Netlify 서버 환경에만 설정합니다. Supabase SQL Editor에서 supabase/schema.sql을 실행한 뒤 이용합니다. 가입 이메일 확인을 사용하는 경우 Supabase Auth의 Site URL과 이메일 인증 설정을 실제 배포 도메인에 맞춥니다. 브라우저에는 chat-config로 검증한 공개 설정만 전달합니다.

| 함수 | 요청 | 권한과 응답 |
| --- | --- | --- |
| auth | POST signup, login, refresh, logout · GET 본인 · PATCH profile, password · DELETE 탈퇴 | 로그인과 갱신은 세션과 사용자 정보를 반환합니다. 비밀번호 변경과 탈퇴는 기존 비밀번호를 다시 확인합니다. |
| community | GET 목록 또는 id 상세 · POST post, comment, report, block, unblock · PATCH post, comment | 공개 조회, 로그인 후 작성과 본인 수정. DELETE는 403입니다. 목록은 offset으로 200건씩 조회합니다. |
| community-admin | GET 목록·상세 또는 action=reports · POST post · PATCH post, report, ban · DELETE post, comment | 기존 관리자 HMAC Bearer가 없으면 401입니다. 타인 글·댓글 수정은 403입니다. |
| gbis-station, gbis-route, gbis-route-shape | 가계부 정류장과 순방향 거리 조회 | 기존 directions=results와 도로 캐시를 재사용합니다. 좌표 추정은 기기에서 계산합니다. |

계정·커뮤니티 요청은 공통 CORS의 Authorization과 Content-Type을 사용합니다. 운영자 인증과 사용자 세션은 별도입니다. 실시간 주행 GPS 궤적을 커뮤니티 DB에 저장하지 않습니다.

## Vercel · Netlify 공통 배포

웹에서는 현재 사이트의 `/.netlify/functions/<name>` 또는 `/api/<name>`으로 요청합니다. Netlify는 `netlify.toml`로 후자를 전자에 연결합니다. Vercel은 두 경로를 `api/[...path].js` 하나로 모읍니다. `server/vercelAdapter.js`가 요청과 응답을 변환하며 실제 핸들러는 모두 `netlify/functions/`에 있습니다. `feedback`과 `feedback-room`은 같은 방 API입니다.

두 호스트 모두 Node.js 24, 빌드 명령 `npm run build`, 출력 폴더 `dist`를 사용합니다. 정적 파일과 API가 SPA보다 우선합니다. `/admin`과 하위 경로는 관리자 앱으로, `/privacy`와 나머지 화면은 사용자 앱으로 연결됩니다. 두 서비스 워커는 API를 캐시하지 않습니다. 빌드 시 두 웹 매니페스트에 동일한 내용의 JSON 사본도 생성합니다.

1. Supabase SQL Editor에서 `supabase/schema.sql` 전체를 실행합니다. 기존 운영 피드백과 공지가 있다면 이전 저장소를 백업하고 별도로 내보내 새 테이블로 옮긴 뒤 전환합니다. 스키마 실행만으로 이전 데이터가 복사되지는 않습니다.
2. 두 사이트의 서버 환경에 동일한 프로젝트의 `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`와 관리자·교통·AI 설정을 등록합니다. 새 publishable/secret 키와 기존 JWT 키를 지원합니다. 서버 키에는 VITE 접두사를 붙이지 않습니다. 신뢰하지 않는 프리뷰에는 운영 키를 제공하지 않습니다.
3. 두 사이트에서 각각 두 API 경로의 공지 조회와 관리자 인증을 확인합니다. 한쪽에서 작성한 테스트 공지를 다른 쪽에서 조회하고 삭제합니다. 브라우저의 로그인 세션과 기기별 식별자는 도메인마다 별개입니다.

| Supabase 테이블 | 저장 단위 | 접근 권한 |
| --- | --- | --- |
| `feedback_rooms` | 기기별 대화방과 revision | 서버 서비스 역할만 읽기·쓰기 |
| `notice_boards` | main 공지 목록과 revision | 공개 읽기, 서버 전용 쓰기 |
| `gbis_route_shapes` | 노선별 좌표와 만료 시각 | 공개 읽기, 서버 전용 쓰기 |

로컬 개발에서 DB 연결이나 테이블이 없으면 임시 파일을 사용합니다. 배포 환경의 피드백·공지 저장에 실패하면 오류를 반환합니다. 형상 캐시가 없어도 원본 조회와 기존 경로 복구는 계속됩니다.


## Wave 4-B · v4.10 Beta (4.10.0-beta.1)

Netlify의 `chat.js`, `chat-config.js`를 Vercel의 단일 라우터에도 등록한다. 두 호스트에서 `/api/`와 `/.netlify/functions/` 경로를 모두 지원한다. 별도 클라이언트 환경변수는 필요 없다.

| 요청 | 입력과 응답 |
| --- | --- |
| GET `/api/chat-config` | 공개 Supabase URL과 anon 또는 publishable 키만 반환한다. 설정을 검증하지 못하면 빈 객체를 반환한다. |
| POST `/api/chat` | 사용자 Bearer 토큰과 JSON의 `action`을 요구한다. 성공 응답은 `{ok:true,data}` 형식이다. |
| `identity`, `register` | 본인 공개키와 암호화 백업을 읽고 쓴다. 등록은 `previous_key`로 동시 변경을 검사한다. |
| `search`, `rooms` | 닉네임 일부로 차단·정지 계정을 제외하고 검색한다. 참여 중인 방과 멤버 역할, 미확인 수, 본인의 차단 목록을 조회한다. |
| `create`, `invite` | 방 유형, 그룹 제목과 수신자별 래핑 키를 사용한다. 최대 50명이다. 1:1은 정렬한 두 ID로 중복을 방지한다. |
| `role`, `rename` | 방장이 권한을 위임하거나 부방장을 임명·해제하고 제목을 변경한다. |
| `kick`, `leave`, `rekey` | 다음 버전과 수신자별 키, 암호화된 시스템 메시지를 전달한다. 부방장은 일반 멤버만 강퇴할 수 있다. |
| `send`, `messages`, `read` | 방 ID와 암호문·IV·키 버전으로 전송한다. 메시지 ID인 `before`로 50건씩 조회하고 본인의 읽음 시각을 갱신한다. |
| `report` | 방 ID, 대상 사용자 ID, 사유만 신고한다. 차단과 해제는 기존 community API를 사용한다. |

서버는 검증된 사용자 ID로만 `bundang_chat_action`을 호출한다. 직접 쓰기는 차단하고 Realtime용 SELECT에는 멤버십과 정지 여부를 검사한다. 래핑 키는 본인 행만 읽을 수 있다. Realtime 구독은 사용자 토큰으로 인증하며 메시지·멤버·키 변경 이벤트가 오면 API로 다시 확인한다. 소켓 미연결 시 2초마다 조회하고 연결 중에도 20초 간격으로 누락을 보완한다. 비회원·권한 부족은 401·403, 버전 충돌은 409로 응답한다.
