# System Architecture & Multi-Agent Collaboration Spec

본 문서는 **분당 버스 알리미 v4.10 Beta (4.10.0-beta.1)**의 계층별 책임, **4대 공통 표준 JSON 규격**, 순수 함수 기반 **정밀 계산 엔진(`src/engine/`)**, 그리고 추후 탑재할 **Function Calling 기반 앱 내장 AI 교통 비서(`netlify/functions/agent.js`)** 의 연동 원칙을 명세합니다.

---

## 1. 핵심 아키텍처 3대 원칙

### 원칙 1. 서버리스 프록시 & 공통 표준 JSON 정규화 (`netlify/functions/`)
- 모든 외부 공공 API(GBIS, TOPIS, TAGO, KLID, 서울 T-Data, 경기도 소통·돌발정보) 호출은 **API 키 은닉**과 **CORS 해결**을 위해 반드시 `netlify/functions/` 서버리스 함수를 거칩니다.
- 공공기관마다 상이한 응답 포맷(XML / 중첩 JSON)과 필드명(`predictTime1`, `arrmsg1`, `vehId`, `plateNo` 등)은 **서버리스 함수 내부에서 즉시 정규화**하여 우리 앱의 공통 표준 JSON 규격(**`NormalizedBus`**, **`NormalizedArrival`**, **`NormalizedSignal`**, **`NormalizedIncident`**)으로만 반환합니다.
- 프론트엔드(`src/services/`, `src/components/`)와 계산 엔진(`src/engine/`)은 원본 API가 GBIS인지 TOPIS인지 몰라도 동일하게 동작해야 합니다.

### 원칙 2. UI와 완전히 분리된 순수 함수 계산 엔진 (`src/engine/`)
- 신호 대기 보정 도착 예측(Signal-Adjusted ETA), 혼잡도 점수화, 환승 성공 확률 및 추천 점수 등 모든 정밀 수치 계산은 **`src/engine/` 하위 모듈에 순수 함수(Pure Functions)** 로 구현합니다.
- `src/engine/` 내부에서는 React Hook(`useState`, `useEffect`), 브라우저 전용 전역 객체(`window`, `document`, `localStorage`), 네트워크 호출(`fetch`)을 **절대 사용하지 않습니다.**
- 동일한 입력 JSON을 넣으면 브라우저(클라이언트)와 Node.js(Vercel 또는 Netlify 서버리스 런타임) 어디서 실행하든 100% 동일한 결과 객체를 반환해야 합니다.

### 원칙 3. 앱 내장 AI 에이전트(`netlify/functions/agent.js`) 도구(Tool) 직결 구조
- 추후 `netlify/functions/agent.js`에 Function Calling 기반 AI 교통 비서를 추가할 때, LLM이 도착 시간이나 환승 가능 여부를 임의로 추측(Hallucination)하지 않도록 합니다.
- `agent.js`는 **① 정규화 데이터 조회 함수**와 **② `src/engine/`의 순수 계산 함수**를 그대로 AI의 **도구(Tool / Function Declaration)** 로 래핑하여 호출합니다.
- 이를 위해 모든 정규화 모델과 엔진 함수의 입출력은 **단순하고 명확한 JSON 직렬화 가능 객체(Plain JSON Object)** 로 유지하며, 날짜·시간은 ISO-8601 문자열, 시간 단위는 **초(`sec`)**, 좌표는 **`[lng, lat]` 또는 `{ lat, lng }` WGS84 실수**로 통일합니다.

---

## 2. 전체 데이터 흐름도

```text
[외부 API 12+1]
  ├─ 공공데이터포털 (DATA_GO_KR_API_KEY): GBIS(5), TOPIS(3), TAGO(2), KLID 신호(1)
  ├─ 서울 T-Data (SEOUL_TDATA_API_KEY): V2X 실시간 신호·잔여시간(1)
  └─ 경기도 교통정보 (GYEONGGI_TRAFFIC_API_KEY): 소통·돌발정보(1, 예정)
          │
          ▼  (XML / 기관별 JSON 수신 → 서버리스 정규화)
┌──────────────────────────────────────────────────────────────┐
│ netlify/functions/                                           │
│  ├─ 버스·정류소·신호·돌발 정규화 중계 함수들                 │
│  │    └─ 출력: NormalizedBus / Arrival / Signal / Incident   │
│  ├─ feedback-room / feedback-typing / feedback-admin         │
│  │    └─ Supabase 기반 양방향 피드백 + 서버 비밀번호 인증│
│  └─ agent.js (추후 내장 AI 교통 비서 - Function Calling)     │
│       └─ 정규화 함수 + src/engine 순수 함수를 Tool로 직접 호출│
└──────────────────────┬───────────────────────┬───────────────┘
                       │ (/api/*)              │ (서버 내부 import)
                       ▼                       ▼
             ┌──────────────────┐     ┌──────────────────┐
             │  src/services/   │────▶│   src/engine/    │
             │ 프론트 통신 계층 │     │ 순수 계산 엔진   │
             └────────┬─────────┘     └────────┬─────────┘
                      └───────────┬────────────┘
                                  ▼
         ┌────────────────────────────────────────────────┐
         │ src/components/ & src/admin/                   │
         │  ├─ map/      (MapLibre GL JS · 마커 겹침 분산) │
         │  ├─ bus/      (도착 카드·정류장 맞춤 안내·8번연동)│
         │  ├─ menu/     (반응형 5탭 메뉴·공지·준비중 화면)│
         │  ├─ feedback/ (카카오톡형 실시간 피드백 대화방) │
         │  ├─ admin/    (/admin 독립 관리자 전용 웹·PWA) │
         │  └─ agent/    (추후 AI 교통 비서 브리핑·채팅 UI)│
         └────────────────────────────────────────────────┘
```

---

## 3. 공통 표준 JSON 규격 (Canonical Schemas)

### 3.1 표준 응답 봉투 (`StandardEnvelope<T>`)
모든 `netlify/functions/*` 엔드포인트는 일관된 에러 처리와 출처 추적을 위해 아래 봉투 규격으로 응답합니다.

```json
{
  "ok": true,
  "provider": "GBIS",
  "fetchedAt": "2026-12-14T10:08:00+09:00",
  "data": [],
  "error": null
}
```
- 실패 시: `"ok": false`, `"data": null`, `"error": { "code": "UPSTREAM_ERROR", "message": "설명", "retryable": true }`

---

### 3.2 `NormalizedBus` (실시간 버스 위치 및 차량 상태)
GBIS 위치, TOPIS 위치, TAGO 위치 API를 단일 규격으로 통합합니다.

```json
{
  "busId": "GBIS-경기70바1234",
  "provider": "GBIS",
  "routeId": "204000046",
  "routeName": "380",
  "routeType": "REGULAR",
  "vehicleNo": "경기70바1234",
  "position": {
    "lat": 37.3829,
    "lng": 127.1214,
    "bearing": 165,
    "speedKmh": 28
  },
  "currentStationSeq": 24,
  "currentStationId": "206000153",
  "currentStationName": "이매촌한신.서현역입구",
  "crowding": "LOW",
  "remainSeats": null,
  "isLowFloor": true,
  "isLastBus": false,
  "updatedAt": "2026-12-14T10:07:52+09:00"
}
```
- `routeType`: `"REGULAR" | "EXPRESS" | "WIDE" | "VILLAGE" | "AIRPORT" | "NIGHT" | "OTHER"`
- `crowding`: `"LOW" | "MEDIUM" | "HIGH" | "FULL" | "UNKNOWN"`
- `remainSeats`: 광역버스 좌석제인 경우 정수(예: `18`), 입석형 시내버스는 `null`

---

### 3.3 `NormalizedArrival` (정류소별 버스 도착 예정 정보)
GBIS 도착, TOPIS 도착 API를 단일 규격으로 통합합니다.

```json
{
  "arrivalId": "GBIS-206000155-204000046",
  "provider": "GBIS",
  "stationId": "206000155",
  "stationName": "서현역.AK플라자",
  "mobileNo": "07-155",
  "routeId": "204000046",
  "routeName": "380",
  "routeType": "REGULAR",
  "directionText": "수내역·정자역 방면",
  "status": "RUNNING",
  "firstBus": {
    "rawEtaSec": 180,
    "stopsAway": 2,
    "currentStationName": "이매촌한신.서현역입구",
    "vehicleNo": "경기70바1234",
    "crowding": "LOW",
    "remainSeats": null,
    "isLowFloor": true,
    "isLastBus": false
  },
  "secondBus": {
    "rawEtaSec": 840,
    "stopsAway": 7,
    "currentStationName": "야탑역.종합버스터미널",
    "vehicleNo": "경기70바5678",
    "crowding": "MEDIUM",
    "remainSeats": null,
    "isLowFloor": false,
    "isLastBus": false
  },
  "fetchedAt": "2026-12-14T10:08:00+09:00"
}
```
- `routeType`: §3.2와 동일 (`"REGULAR" | "EXPRESS" | "WIDE" | "VILLAGE" | "AIRPORT" | "NIGHT" | "OTHER"`)
- `status`: `"RUNNING" | "WAITING_AT_GARAGE" | "ENDED" | "NO_INFO"`
- `firstBus` / `secondBus`: 운행 차량이 없으면 `null` (`firstBus`에는 정류소 뷰 최근접 버스 지도 표시용 선택 필드 `position: { lat, lng, bearing, speedKmh }`, `currentStationSeq`, `currentStationId` 포함 가능)
- 노선에서 특정 정류장을 선택하면 도착 조회에 `stationId`, `routeId`와 함께 선택한 `stationSeq`를 전달합니다. 같은 정류장을 두 번 지나는 노선에서도 어느 방문인지 구분할 수 있습니다.
- `isOrigin`과 `isTerminal`은 서버가 경유 순서에서 확인한 시점과 종점을 뜻합니다. 실시간 정보가 없거나 회차 지점을 지났다는 이유로 시점을 추정하지 않습니다. 순서를 확정할 수 없으면 두 값 모두 `false`입니다.
- v4.1부터 시작 구간에 연속된 미정차가 있으면 첫 실제 승차 지점을 시점으로 사용합니다. 원본 순번은 유지합니다. 예를 들어 1·2번이 미정차면 3번의 `isOrigin`과 `schedule.isOrigin`이 참이고 `schedule.firstStationSeq`가 3입니다. 단순 가상 경유지나 누락·중복 순번은 승격 근거에서 제외합니다. 순환 노선은 정류장 ID와 방문 순번을 함께 대조합니다.
- `nextStationName`은 확인된 다음 정차장, `directionLabel`은 대표 방면입니다. 검색에서 대표 방면만 받았더라도 해당 정류장의 도착 목록에 공통된 다음 정차장이 있으면 지도와 도착 패널에 우선 표시합니다. 노선 화면에서는 방문 순번까지 대조합니다. 목련마을에서 가져온 8번 참고 카드는 야탑고교의 방면 계산과 자연어 경유 노선 검색에서 제외합니다.
- 실시간 도착 정보가 없을 때 시점은 시간표를 켠 채 유지합니다. 나머지 정류장은 처음에 ‘도착 예정 없음’을 표시하고 사용자가 시간표를 켤 수 있습니다.
- 야탑3 치안센터 하행(테크노파크·아파트동 방면, `206000373` / `07378`)은 `isNonStopException: true`와 이름의 `(미정차)` 표시를 검색 결과, 노선, 지도에 유지하며, 선택 시 **"이 정류장은 버스가 무정차 통과합니다."** 경고 배너(`NON_STOP_WARNING`)를 제공합니다. 다른 미정차 정류장은 표시 목록에서 제외합니다.
- `목련마을SK아파트.성남시차량등록사업소`(`206000273` / `07309`) 선택 시 **"하차 시 야탑고교.예비군훈련장 정류장에서 하차하시는 것을 권장합니다."** 안내 배너(`ALIGHT_RECOMMENDATION`)를 표시합니다.
- `야탑고교.예비군훈련장`(`206000121` / `07294`) 조회 시에는 인접 정류장인 `목련마을SK아파트.성남시차량등록사업소`에 정차하는 **8번 마을버스(`241221002`)**의 실시간·시간표 도착 데이터를 병렬/캐시 연동(`isLinkedArrival: true`, `linkedStation`)하여 중복 없이 함께 표시합니다.

---

### 3.4 `NormalizedSignal` (실시간 교차로 신호 상태 및 잔여시간)
행안부·KLID 실시간 신호등 API와 서울 T-Data V2X 신호 API를 단일 규격으로 통합합니다.

```json
{
  "signalId": "KLID-41135-SEOHYEON-01",
  "provider": "KLID",
  "intersectionId": "41135-001",
  "intersectionName": "서현역사거리",
  "position": {
    "lat": 37.3851,
    "lng": 127.1235
  },
  "movementDirection": "N_TO_S",
  "phaseState": "RED",
  "remainSec": 22,
  "cycleSec": 140,
  "updatedAt": "2026-12-14T10:07:59+09:00"
}
```
- `provider`: `"KLID" | "SEOUL_TDATA"`
- `phaseState`: `"GREEN" | "ARROW" | "YELLOW" | "RED" | "FLASHING" | "UNKNOWN"`
- `remainSec`: 잔여시간(초)을 제공하는 경우 실수/정수, 미제공 교차로는 `null`
- `isSimulated` *(선택)*: 실시간 API 미제공 교차로에 대한 주기 동기화 추정 현시인 경우 `true`

---

### 3.5 `NormalizedIncident` (도로 소통 및 돌발정보)
신청 예정인 경기도 도로 소통·돌발정보 API(및 미연동 시 기본 폴백) 표준 규격입니다.

```json
{
  "incidentId": "GG-INC-20261214-003",
  "provider": "GYEONGGI_TRAFFIC",
  "category": "CONSTRUCTION",
  "severity": "MODERATE",
  "title": "서현로 수내사거리 방향 차로 부분 통제",
  "description": "우측 1개 차로 도로 정비로 서행",
  "position": {
    "lat": 37.3812,
    "lng": 127.1221
  },
  "radiusMeters": 300,
  "estimatedDelaySec": 75,
  "startedAt": "2026-12-14T09:00:00+09:00",
  "endsAt": "2026-12-14T17:00:00+09:00"
}
```
- `category`: `"ACCIDENT" | "CONSTRUCTION" | "CONTROL" | "WEATHER" | "CONGESTION" | "OTHER"`
- `severity`: `"LOW" | "MODERATE" | "HIGH" | "CRITICAL"`

---

## 4. 정밀 계산 엔진 명세 (`src/engine/`)

`src/engine/`의 모든 함수는 **정규화 객체(`Normalized*`)를 입력받아 계산 결과 JSON을 반환하는 순수 함수**입니다.

| 모듈 | 핵심 순수 함수 | 입력 (Plain JSON) | 출력 (Plain JSON) |
| --- | --- | --- | --- |
| `eta.js` | `calculateAdjustedEta` | 도착 정보, 경로, 정류장 좌표, 신호·소통·교차로·도로 조건 및 모델 예측 | `rawEtaSec`, `adjustedEtaSec`, `predictedSpeedKmh`, `deltaSec`, `factors[]` 등 |
| `speed.js` | `estimateBusSpeeds` | 차량 목록과 이전 위치 스냅샷, 관측 시각, 선택적 구간 거리 | 속도 및 출처가 담긴 `buses`, 다음 관측에 쓸 `nextSnapshots` |
| `crowding.js` | `evaluateCrowdingScore({ crowding, remainSeats, routeType })` | 혼잡도 등급, 잔여좌석, 노선유형 | `{ comfortScore, level, labelKo, recommendationKo }` |
| `transfer.js` | `evaluateTransferOption({ legA, legB, walkSec })` | 하차 노선 보정 ETA, 환승 노선 보정 ETA, 도보 이동 시간(초) | `{ transferScore, bufferSec, feasibility: "SAFE" \| "TIGHT" \| "RISKY", summaryKo }` |
| `taxiFare.js` *(v4.2)* | `estimateTaxiFare`, `calculateBusTripFare`, `compareTaxiAndBus` | 직선/도로 거리, 주간·심야(`23:00~04:00`) 시각, 버스 구간(`legs`) 및 소요 시간 | 성남시(경기도) 중형택시 예상 요금(`4,800원` 기본·`1.6km`·`131m/30초` 병산·우회계수 `1.32`·심야 `30%`), 수도권 통합환승 할인 반영 성인/청소년 버스비 및 절약액 |
| `routeFinder.js` *(v4.2)* | `findTransitRoutes`, `sortRouteCandidates` | 출발·도착지, 노선·정류장 카탈로그, 실시간 도착 맵, 정렬 조건 | 직통(`DIRECT`) 및 1회 환승(`TRANSFER`) 경로 후보, 도보·대기·탑승 시간, 구간 좌표, 택시비 비교 객체 |

### 4.1 경로와 예측값의 해석

- `routeGeometry`는 순서가 있는 `[lng, lat][]`, `stationPosition`은 선택한 정류장의 좌표입니다. 엔진은 버스에서 정류장까지의 경로에 해당하는 신호와 돌발정보를 선별합니다. 모의 신호는 실시간 보정에서 제외합니다.
- `traffic`에 구간 거리와 현재·기준 속도, `intersections`에 교차로 지체 시간, `roadContext`에 제한속도 등 도로 조건을 전달할 수 있습니다. `modelEstimate`는 근거가 확인된 모델 예측을 받을 때만 사용합니다. 외부 소통·V2X·AI 서비스가 연결되지 않은 경우에는 해당 입력을 생략합니다.
- `predictedSpeedKmh`는 남은 경로 거리와 보정된 소요 시간에서 구한 예상 평균 속도입니다. 현재 차량의 속도와 구분합니다. 실시간 도착 정보가 없을 때는 엔진이 도착 시각을 만들어 내지 않습니다.

### 4.2 위치 기반 즐겨찾기

정류장과 노선은 각각 ID로 구분해 브라우저의 `localStorage`에 저장합니다. GPS 정확도가 50m 이내이고 정류장 반경 40m 안에서 12초 이상 체류한 경우, 저장하지 않은 가장 가까운 한 곳을 추천합니다. 거절한 정류장은 24시간 동안 다시 제안하지 않습니다. 거절 시각만 기록하며 사용자의 위치 이력은 즐겨찾기에 저장하지 않습니다.

---

## 5. 앱 내장 AI 교통 비서 연동 규격 (`netlify/functions/agent.js` & `src/components/agent/`)

추후 `netlify/functions/agent.js`를 구현할 때 AI 모델의 **Function Calling(Tools)** 에 아래 도구들을 등록하여 정규화 데이터와 `src/engine/`을 그대로 재사용합니다.

| Tool Name | 연결 대상 | 역할 |
| --- | --- | --- |
| `get_station_arrivals` | 정규화 도착 조회 + `src/engine/eta.js` | 특정 정류소의 실시간 도착 정보와 신호·돌발 보정 ETA를 함께 반환 |
| `get_active_buses_on_route` | 정규화 위치 조회 + `src/engine/crowding.js` | 특정 노선의 실시간 버스 위치와 혼잡도 쾌적 점수를 반환 |
| `get_nearby_signals_and_incidents` | 정규화 신호·돌발 조회 | 정류소/경로 주변의 실시간 신호 잔여시간(`NormalizedSignal`) 및 돌발 지연(`NormalizedIncident`) 반환 |
| `analyze_transfer_plan` | `src/engine/transfer.js` | 두 노선 간 환승 여유 시간과 성공 확률 점수를 정밀 계산하여 브리핑 근거 제공 |

---

## 6. 폴더 구조 및 멀티 에이전트 작업 경계

여러 에이전트가 병렬로 개발할 때 파일 충돌을 방지하기 위해 아래 디렉터리 경계를 엄격히 유지합니다.

```text
동아리 최종 프로젝트/
├── public/
│   ├── icons/                  # 메인 앱 & 관리자 앱 전용 SVG/PNG(192·512) 아이콘
│   ├── manifest.webmanifest    # 메인 앱 PWA 매니페스트 (start_url: "/", scope: "/")
│   ├── admin-manifest.webmanifest # 관리자 전용 PWA 매니페스트 (start_url: "/admin", scope: "/admin")
│   ├── sw.js                   # 메인 앱 Service Worker (정적 캐싱 + /api/* 네트워크 전용)
│   └── admin-sw.js             # 관리자 전용 Service Worker (/admin 범위 독립 캐싱)
├── docs/
│   ├── API_INVENTORY.md        # 외부 API 및 ADMIN_PASSWORD 환경변수 명세 (단일 진실 공급원)
│   └── ARCHITECTURE.md         # 공통 표준 JSON 규격 · 엔진 · 피드백 · 이중 PWA 아키텍처 명세
├── netlify/
│   └── functions/              # [백엔드/프록시 에이전트] GBIS/신호 정규화 + Supabase 피드백·관리자 인증
├── src/
│   ├── engine/                 # [알고리즘 엔진 에이전트] 순수 함수 ETA·속도·혼잡도·환승·시간표 모듈
│   ├── services/               # [통신 계층] /api/* 호출, 정류장 맞춤 안내, 피드백/관리자 API 클라이언트
│   ├── hooks/                  # 즐겨찾기, 40m 근접 추천, 이중 PWA 설치/등록 상태 관리
│   ├── components/
│   │   ├── map/                # [지도 UI 에이전트] MapLibre GL JS 지도·버스 마커 스마트 분산 배치·신호등
│   │   ├── bus/                # [버스 UI 에이전트] 도착 카드·정류장 특화 배너·8번 연동 배지·검색 UI
│   │   ├── menu/               # [메뉴 UI 에이전트] 반응형 5탭 메뉴바(홈·공지사항·피드백·커뮤니티·설정)
│   │   ├── feedback/           # [피드백 UI 에이전트] 카카오톡형 대화방(읽음 1·작성 중·연속 전송·차단 안내)
│   │   └── agent/              # [AI UI 예약석] 추후 앱 내장 AI 교통 비서 브리핑·채팅 패널
│   ├── admin/                  # [관리자 독립 앱] /admin 전용 비밀번호 잠금 & 실시간 피드백 관리 대시보드
│   ├── App.jsx
│   ├── main.jsx
│   └── index.css
├── index.html                  # 메인 사용자 앱 엔트리 (/)
├── admin.html                  # 관리자 전용 독립 웹앱 엔트리 (/admin)
├── vite.config.js              # 멀티 페이지 빌드 (index.html + admin.html) 및 /admin 라우팅
└── netlify.toml                # Functions · /admin 리다이렉트 · SW/Manifest 캐시 헤더 설정
```

## 7. v4.0 신규 아키텍처 (피드백 대화방 · 관리자 인증 · 이중 PWA · 마커 분산)

### 7.1 실시간 대화형 피드백 & 관리자 보안 (`Supabase` + `ADMIN_PASSWORD`)
- **대화방 저장** — Supabase의 기기별 대화방을 읽고 revision이 일치할 때 갱신합니다. 동시 수정이 발생하면 다시 읽고 병합합니다. 로컬 개발은 임시 파일을 사용할 수 있으며 운영 오류는 사용자에게 알립니다.
- **사용자 식별** — 기기 브라우저에서 만든 무작위 UUID를 로컬에 저장합니다. 이름은 첫 전송에서만 정하며 익명을 체크하면 '익명'으로 기록합니다. 이름이 같아도 방을 합치지 않습니다. 해당 브라우저의 사이트 데이터를 지우거나 다른 기기에서 사용자 앱을 열면 새 방으로 시작합니다.
- **읽음과 입력** — 상대방의 마지막 읽음 시각(`userLastReadAt`, `adminLastReadAt`)보다 나중에 보낸 메시지에만 1을 표시합니다. 공개된 대화방 화면에서 읽음 상태를 갱신하며 홈의 알림 조회(`markRead=false`)와 관리자 목록 조회는 읽음 처리하지 않습니다. `feedback-typing`의 입력 신호는 5초 후 만료됩니다. 피드백 응답은 `Cache-Control: no-store`를 사용합니다.
- **관리자 비밀번호 무노출 원칙**: 관리자 비밀번호는 프론트엔드 번들이나 HTML/설정 파일에 절대 하드코딩하지 않으며, 오직 서버리스 함수(`netlify/functions/_lib/adminAuth.js`)에서 `process.env.ADMIN_PASSWORD`와 SHA-256 상수 시간 비교(`timingSafeEqual`)로 검증한 뒤 HMAC-SHA256 서명 세션 토큰(`Bearer`)을 발급합니다.
- **차단 보호**: 차단된 `clientId`의 메시지 전송 및 타이핑 요청은 서버에서 즉시 `HTTP 403 (USER_BLOCKED)`으로 거부하며, 프론트엔드에서는 입력창을 비활성화하고 제한 안내를 표시합니다(차단 해제 시 폴링을 통해 자동 복구).

### 7.2 버스 마커 스마트 분산 배치 (`computeDeclutteredBusLayout`)
- 현재 줌의 지도 좌표를 화면 픽셀로 투영하고 차량 키 순으로 배지를 배치합니다. 공간 격자에서 이웃 배지의 사각형과 충돌하는 경우에만 주변 빈 위치를 탐색합니다.
- 실제 좌표는 유지하고 배지만 `dx`, `dy`만큼 옮깁니다. 이동한 배지는 도로상의 점과 SVG 선으로 연결합니다. 갱신 때 기존 마커와 버튼을 재사용하고 선택 패널에도 같은 차량 키를 전달합니다.

### 7.3 이중 PWA (Dual Progressive Web App)
- **메인 앱 (`/`)**: `manifest.webmanifest` + `/sw.js` (`scope: "/"`), 에메랄드 테마 아이콘으로 일반 사용자용 독립 앱 설치를 지원합니다.
- **관리자 앱 (`/admin`)**: `admin.html` 멀티 페이지 빌드 + `admin-manifest.webmanifest` + `/admin-sw.js` (`start_url: "/admin"`, `scope: "/admin"`), 다크 슬레이트 전용 아이콘으로 스마트폰에서 메인 앱과 **완전히 분리된 별도 관리자 앱**으로 설치할 수 있습니다.
- 두 Service Worker 모두 `/api/*` 및 `/.netlify/functions/*` 요청은 캐시하지 않고 항상 네트워크 직접 호출(Network-Only)하여 실시간 버스 도착·위치 및 피드백 메시지의 캐시 오염을 원천 차단합니다.
- Vite 빌드에서 각 HTML이 참조하는 JS·CSS와 지도 워커 경로를 해당 서비스 워커에 주입합니다. 각 앱은 자체 캐시만 교체하고 네트워크가 끊기면 해당 앱의 진입 HTML을 엽니다. 실시간 조회와 외부 지도 타일은 연결이 필요합니다. 개발 서버는 오래된 캐시가 수정을 가리지 않도록 서비스 워커를 등록하지 않습니다.

## 8. Wave 1 · v4.1 Dev

`package.json`과 잠금 파일의 버전은 `4.1.0`입니다. 앱과 관리자 화면, 두 HTML 제목 및 매니페스트 설명에는 `v4.1 Dev`를 사용합니다. 기존 설치를 유지하기 위해 각 앱의 ID, 시작 주소, 범위와 아이콘은 그대로 둡니다.

### 8.1 화면 설정과 지도

- 두 HTML이 첫 화면을 그리기 전에 `bundang-theme`을 읽고 `html[data-theme]`을 설정합니다. 저장값은 `system`(기본), `light`, `dark` 중 하나입니다. 두 앱이 `useTheme`으로 OS 색상 변경과 같은 출처의 다른 창에서 변경한 설정을 감지합니다. 저장소 사용이 제한되어도 현재 화면에서 전환할 수 있습니다.
- `SettingsView`의 화면 테마 섹션은 `mode`, `theme`, `onModeChange`를 받으며 향후 Wave 3 주행 표시 옵션 확장을 위한 섹션 구조를 갖춥니다. `/admin` 관리자 앱(`AdminApp`)도 동일한 CSS 변수(`--surface`, `--surface-muted`, `--text-primary`, `--text-muted`, `--border-color`)와 헤더 테마 스위처를 공유해 라이트·다크·시스템 모드를 일관되게 지원합니다. `App`은 실제 표시 색상만 `BundangMap`에 전달합니다. 다크 모드는 지도 캔버스에 필터를 적용하고 별도 DOM으로 그리는 버튼·범례·마커는 각자의 명암을 유지합니다. 테마 변경 시 지도 인스턴스와 카메라를 유지합니다.
- 768~1280px에서는 터치 영역과 카드 여백을 늘립니다. 1024px 미만에서는 검색·지도·도착 정보를 세로로 배치하고 1024px부터는 지도와 패널을 나란히 배치합니다. 하단 메뉴와 안전 영역을 고려해 문서 끝에 여백을 둡니다.
- 줌 15부터 신호 마커의 중앙을 교차로 좌표에 고정합니다. 위치 기준과 모의 신호 주기의 차이는 [API 목록](API_INVENTORY.md#v41-dev-교차로-좌표-기준)에 설명합니다.

### 8.2 검색 해석과 데이터 조회

`src/engine/search.js`는 네트워크나 UI에 의존하지 않습니다. `parseSearchQuery`는 원문, 장소, 노선번호, 유형, 주변 여부와 자연어 여부를 반환합니다. `suggestSearchCorrections`는 한글 자모를 분해하고 공백·약칭을 정규화해 편집 거리가 가까운 후보를 제시합니다. 추천을 선택해야 검색어가 바뀝니다. 이 인터페이스는 이후 교통 비서도 사용할 수 있습니다.

| 입력 | RouteSearchBar 동작 |
| --- | --- |
| 야탑역 가는 버스 | 일치 정류장 중 최대 8곳의 경유 노선을 중복 없이 제시합니다. 탑승 방향은 노선 상세에서 확인합니다. |
| 미금역 380번 | 경유 결과에서 380번만 찾습니다. 확인할 수 없으면 정류장과 노선을 각각 조회할 수 있는 버튼을 표시합니다. 조회 범위가 제한되므로 실제 미경유로 단정하지 않습니다. |
| 서현역 근처 정류장 | 좌표가 있는 첫 일치 정류장을 기준으로 주변 조회 결과를 직선거리 1km 이내로 제한해 가까운 순서로 보여줍니다. |
| 판교 가는 광역버스 | 경유 결과를 광역·직행 유형으로 좁힙니다. |
| 야탑여, 미금여, 서현고교 | 정류장명, 노선과 검색 기록을 이용해 추천합니다. 정상 접두어 입력은 유지합니다. |

## 9. 로컬 실행과 검증

1. Node.js 24 이상 환경에서 `npm ci`로 의존성을 설치합니다. 기존 `.env`를 유지하고 누락된 항목만 `.env.example`에서 가져옵니다. `DATA_GO_KR_API_KEY`와 충분히 긴 무작위 `ADMIN_PASSWORD`는 Netlify에서도 Functions 환경변수로 지정하고 다시 배포합니다. 값은 Git에 추가하지 않습니다.
2. `npx netlify dev`로 Functions와 Vite를 함께 실행하고 `http://localhost:8888/`와 `http://localhost:8888/admin`을 엽니다. 사용자 피드백을 보내고 다른 브라우저에서 관리자로 로그인해 답장, 읽음, 작성 중 표시, 차단과 해제를 확인합니다.
3. `npm test`로 기존 버스 회귀·저장소 검사와 Wave 1 단위 검사를 실행합니다. `npm run build` 후 `npm run test:e2e`로 두 진입점과 390·820·1024·1180·1366px 화면, 테마, 검색, 시점 시간표와 신호 마커의 줌별 투영을 검증합니다. Windows에서는 Edge, 그 외 환경에서는 Chrome을 사용하며 `BROWSER_CHANNEL`로 변경할 수 있습니다. 별도 브라우저 프로필과 임시 비밀번호를 사용하고 외부 지도와 버스 API 요청은 테스트 데이터로 대체합니다.
4. 설치와 오프라인 진입은 프로덕션 빌드로 검사합니다. 로컬에서는 `npm run preview`로 정적 파일을 확인하고, 스마트폰에서는 HTTPS 배포 주소의 `/`와 `/admin`을 각각 브라우저에서 열어 설치합니다. 두 아이콘의 이름과 시작 화면이 구분되는지 확인합니다.

## 10. Wave 2 · v4.2 Dev (경로 찾기 · 택시비 비교 · 경로 즐겨찾기 · 4단계 AI 비서 · Capacitor 준비)

- **버전 및 이중 PWA 유지**: `package.json` 및 `package-lock.json` 버전은 `4.2.0`이며, 앱·관리자 화면·두 HTML 제목·두 매니페스트 설명은 `v4.2 Dev`로 통일합니다.
- **Capacitor 앱 전환 대비 API Base URL (`src/services/apiBase.js`)**: 모든 `src/services/*` 서버리스 호출이 `buildFunctionUrl(path, queryParams)`를 거치도록 단일화했습니다. 웹 배포 기본값(`VITE_API_BASE_URL=""`)은 기존과 동일한 상대 경로(`/.netlify/functions/*`)를 사용하며, 추후 Capacitor 하이브리드 앱 빌드 시 공개 도메인(`VITE_API_BASE_URL=https://...`)만 주입하면 코드 수정 없이 원격 Functions와 연결됩니다. 비밀 API 키는 여전히 `VITE_` 접두사 노출 0건을 유지합니다.
- **경로 찾기 엔진·서버·지도 시각화 (`routeFinder.js`, `route-plan.js`, `RouteFinderPanel.jsx`, `routeOverlay.js`)**:
  - 직통 및 1회 환승(동일 정류장·350m 이내 도보 환승) 후보를 계산하고 최단 시간·최소 환승·최저 요금 순 정렬과 출발↔도착 스왑, 내 위치 출발 설정, 오탈자·방면 검색을 지원합니다.
  - 추천 경로 선택 시 `BundangMap` 위의 `routeOverlay.js`가 출발지(초록)·승하차·환승(주황)·도착지(빨강) 마커와 도보 점선 / 노선 색상 실선을 렌더링하고 `fitBounds`로 전체 경로를 맞추며, 닫기 시 기존 실시간 버스 지도로 즉시 복원합니다.
- **성남시(경기도) 택시비 vs 버스비 비교 (`taxiFare.js`)**: 기본요금 4,800원(1.6km), 거리·시간 병산, 도로 우회 계수(1.32), 심야 할증(23:00~04:00, 30%) 기준 예상 택시비와 수도권 통합환승 할인이 적용된 버스 요금(성인/청소년) 절약 금액 및 시간 차이를 경로 카드마다 직관적으로 안내합니다.
- **경로 즐겨찾기 (`useRouteFavorites.js` & `FavoritesPanel.jsx`)**: 자주 찾는 출발지→도착지 쌍을 `localStorage`(`bundang-bus:favorites:route-plans:v1`)에 영구 저장·삭제하고, 경로 찾기 화면과 기존 즐겨찾기 화면 양쪽에서 원클릭으로 재탐색합니다.
- **4단계 대화형 AI 교통 비서 활성화 (`netlify/functions/ai-assistant.js` & `src/components/agent/AiAssistantPanel.jsx`)**:
  - 기존 4단계 예정 플레이스홀더를 실제 대화형 AI 교통 비서로 전환했습니다.
  - 서버 `process.env.GEMINI_API_KEY`가 설정되면 Gemini 공식 REST API(`gemini-2.5-flash`)로 근거 기반 브리핑을 생성하고, 키 미설정 또는 호출 실패 시에는 실제 도착·경로·택시비 데이터에 근거한 스마트 로컬 분석 모드(`LOCAL_SMART`)로 자동 폴백합니다. 응답 카드의 액션 버튼 클릭으로 경로 찾기 실행, 정류장/노선 열기, 지도 이동이 즉시 수행됩니다.

## 11. Hotfix · v4.3 Dev (긴급 수정 업데이트)

- **버전 및 공지 통일 (`4.3.0` · `v4.3 Dev`)**: `package.json`, `package-lock.json`, 사용자 앱 및 `/admin` UI, 두 HTML 제목(`index.html`, `admin.html`), 두 PWA 매니페스트, `NoticesView` 최상단 `v4.3 Dev` 카드(새 소식 리본)와 하위 버전(`이전 소식`)을 모두 `4.3.0` / `v4.3 Dev`로 통일했습니다.
- **지도 정류장 이름 전용 표기 및 분산 버스 연결선 고정 (`BundangMap.jsx`, `busMarkerLayout.js`)**:
  - 지도 정류장 마커·핀에는 방향 문구 없이 정류장 이름만 표시하며, `야탑3치안센터` 미정차 예외 표시는 유지합니다.
  - 분산 배치된 버스 마커는 연결 점선 끝점이 버스 배지 중심에 오차 없이 맞물리도록 좌표·SVG 앵커를 고정해 줌 변경 및 실시간 위치 갱신 시에도 이탈하지 않습니다.
- **자연어·오탈자 검색 추천 색상 구분 (`src/engine/search.js`, `RouteSearchBar.jsx`, `RouteFinderPanel.jsx`)**:
  - `getSearchSuggestionChips`가 문장을 제외한 정류장/후보 이름만 반환하며, 오타·띄어쓰기·약칭 보정 추천(`correction`)은 초록색(`data-suggestion-tone="correction"`), 오타 없이 후보와 글자 그대로 일치하는 입력(`exact`)은 회색(`data-suggestion-tone="exact"`)으로 라이트·다크 모드 모두 높은 대비로 구분합니다.
- **피드백 저장소 복구 (`netlify/functions/_lib/feedbackStore.js`)**:
  - 피드백 전송, 조회, 답장, 차단 및 해제 동작을 복구했습니다.
- **GBIS 경유 순번 기반 경로·AI 비서 검증 강제 (`route-plan.js`, `ai-assistant.js`, `AiAssistantPanel.jsx`, `aiAssistantLocal.js`)**:
  - 실제 GBIS 경유 순번(`originSeq < destSeq`)이 확인된 직통·1회 환승 노선만 후보로 제시하고, AI 비서는 클라이언트 임의 추측 폴백 없이 서버에서 검증된 경로·도착 응답만 안내합니다.
- **택시비 비교 단일 표시 & 첫 화면 중복 진입점 정리 (`RouteFinderPanel.jsx`, `App.jsx`)**:
  - 예상 택시비 vs 버스비 비교 카드를 경로 찾기 결과 상단에 1회만 표시하고, 첫 화면 검색창 하단의 중복 경로 안내 버튼을 제거해 단일 진입점을 유지합니다.
- **직진 우선 다음 정차장 방면 · 미정차 시점 승격 · 독립 펼침 카드 (`directionLabels.js`, `gbis-station.js`, `gbis-arrival.js`, `StationArrivalsPanel.jsx`)**:
  - `직진 → 우회전 → 좌회전 → 유턴` 우선순위로 `(미정차)`를 제외한 단일 다음 정차 정류장 1개만 방면으로 산출합니다.
  - 50·60번처럼 시작 구간이 미정차(`차고지대기(미정차)`)인 노선은 실제 첫 정차 정류장(`선경아파트`)을 `시점`으로 승격하고 시간표 자동 ON·해제 잠금을 적용합니다.
  - 정류장 도착 카드는 핵심 정보만 먼저 간결하게 표시하고, 카드별로 상세 정보(차량번호·속도·혼잡도·저상·두 번째 버스·시간표·알림·노선 보기)를 독립적으로 펼치고 접을 수 있습니다.
- **설정 화면 좌우폭 고정 (`SettingsView.jsx`)**:
  - 루트 컨테이너에 `w-full`을 추가해 섹션을 펼치거나 접어도 카드 및 부모 컨테이너의 가로폭 변화(`0px`)가 발생하지 않도록 고정했습니다.

## 12. Hotfix · v4.4 Dev (AI 교통 비서 다중 정류장 탐색·컨텍스트 강화)

- **버전 및 공지 통일 (`4.4.0` · `v4.4 Dev`)**: `package.json`, `package-lock.json`, 사용자 앱(`App.jsx`, `SettingsView.jsx`), 두 HTML 제목(`index.html`, `admin.html`), 두 PWA 매니페스트, `NoticesView` 최상단 `v4.4 Dev` 카드(새 소식 리본)를 모두 `4.4.0` / `v4.4 Dev`로 통일했습니다.
- **`_lib` 서버 직접 호출 구조 (`ai-assistant.js`, `route-plan.js`)**:
  - 서버리스 함수 내부에서 추가 HTTP 루프백 없이 `netlify/functions/_lib/` GBIS 정규화·조회 헬퍼를 직접 호출하고, 테스트용 `deps` 주입을 일관되게 유지합니다.
- **다중 후보 정류장 탐색 및 컨텍스트 전달 (`App.jsx`, `AiAssistantPanel.jsx`, `ai-assistant.js`)**:
  - `App.jsx`가 `userLocation`과 함께 20m 이동 임계치 기반 `mapCenter`를 상태로 관리하여 `AiAssistantPanel` 요청 컨텍스트(`selectedStation`, `selectedRoute`, `route`, `arrivals`, `routeCandidates`, `activeRoutePlan`, `userLocation`, `mapCenter`, `departAt`)에 빠짐없이 전달합니다.
  - 서버는 역·정류장 질의 시 단일 정류장만 보지 않고 상·하행 다중 후보 정류장을 탐색해 실제 경유 직통·환승 경로를 복구합니다.
  - 4대 핵심 질문 의도(① 현재 위치·출발지→도착지 빠른 경로, ② 택시 vs 버스 요금 비교, ③ 가장 빨리 오는 버스 추천 `fastestArrivals`, ④ 직통·환승 버스 안내)를 처리하고 `intentType`, `basisLabelKo`, `summaryBadges`, `fastestArrivals`, `suggestedPrompts`를 응답 카드·요약 배지·원클릭 후속 질문 칩으로 시각화합니다.
  - `PLAN_ROUTE` 액션은 `stationId`·좌표가 없어도 정류장명(`originQuery`/`destinationQuery`) 기반 엔드포인트를 유지해 `RouteFinderPanel` 자동 입력·탐색으로 매끄럽게 연결됩니다.

## 13. Wave 3-A · v4.5 Dev

### 웹과 Android

웹은 `npm run build`로 두 HTML, 매니페스트, 정적 자산과 서비스 워커를 생성합니다. 두 진입점 모두 네이티브 실행 중에는 서비스 워커 등록을 건너뜁니다. 웹의 API 기본값은 같은 출처입니다. Android는 `npm run build:capacitor`로 공개 Netlify 주소를 넣은 뒤 `npx cap sync android`로 dist를 복사합니다. 두 명령을 묶은 `npm run cap:sync`를 사용하면 다른 모드의 dist를 잘못 복사하지 않습니다.

Windows에서는 프로젝트 루트에서 `npm.cmd ci`, `npm.cmd run cap:sync`, `npm.cmd run cap:open:android` 순으로 실행합니다. Android Studio에서 Gradle JDK 21과 SDK 37을 설정한 뒤 동기화합니다. android 디렉터리에서 `.\gradlew.bat assembleDebug`로 빌드한 APK는 `app/build/outputs/apk/debug/app-debug.apk`에 생성됩니다. 이 프로젝트는 앱 ID `com.bundang.busalert`, 버전 `4.8.0`을 사용합니다. 설치 후 위치·알림 권한, 화면을 숨길 때의 마이크 해제와 실제 이동 중 감지 품질은 기기에서 확인합니다.

### 주행 세션

- `mobilityBridge.js`가 위치와 정확도, GPS 속도(km/h), 방향, 활동 상태를 전달합니다. ActivityRecognition 플러그인이 없으면 DeviceMotion과 GPS를 사용합니다. 위치 서비스 및 백그라운드 권한은 매니페스트에 선언했습니다. 이 버전의 감지는 화면을 열고 사용하는 상황을 기준으로 하며 상시 실행 서비스는 시작하지 않습니다.
- `useRideData.js`는 GPS 주변의 가까운 정류장에서 실제 도착 목록을 읽고 최대 8개 노선의 경유 순서와 선형을 조회합니다. 화면에서 연 노선과 안내 중인 버스 구간을 함께 사용합니다. 선택한 하차 정류장의 도착 정보는 노선 ID와 방문 순번으로 20초마다 조회합니다. 테스트용 대체 데이터는 실시간 ETA에서 제외합니다.
- `mobilityTracker.js`는 속도 지속 시간, 최근 이동 궤적, 정류장 감속과 보행 접근을 평가합니다. `useMobilitySession.js`가 센서 구독, 확인, 알림과 설정을 처리합니다. 경로 찾기에서 안내를 시작하면 승차·환승·하차 지점 접근과 계획선 이탈을 확인합니다. 250m 초과 이탈이 30초간 이어지면 재추천을 제안합니다. 수락하면 현재 좌표와 원래 목적지로 기존 경로 검색을 실행하고 새 결과를 지도에 표시합니다.
- 실험실 소리 감지는 기본 OFF입니다. 사용자가 켜고 마이크를 허용하면 `audioCardDetector.js`가 기기 안에서만 AnalyserNode 주파수 피크를 검사합니다. 녹음 파일을 저장하거나 업로드하지 않습니다. 비프음은 주변 소음에 영향을 받으므로 사용자 확인 없이 승차를 기록하지 않습니다.

### Wave 3-B 연결 지점

`bundang-mobility-confirmed-events`는 기기별 localStorage에 최근 200건을 보관하는 JSON 배열입니다. `recordConfirmation`이 반환하는 탑승 기록은 `{ id, timestamp, routeNo, boardStop, alightStop, isTransfer }` 형태이며 시각은 Unix 밀리초입니다. 승차를 확인하면 한 건을 만들고 하차나 환승 확인 시 같은 id의 하차 정류장을 갱신합니다. 환승 후 새로 탄 버스에는 `isTransfer: true`를 표시합니다. 시뮬레이션 기록은 저장하지 않습니다. 가계부에서는 같은 id를 한 번만 집계하고, 계획 정류장과 실제 승하차 시점이 다를 수 있음을 고려합니다. v4.7에서 이 기록을 요금 집계에 사용합니다.

검증할 때는 Android 동기화 완료 후 `npm run build`를 다시 실행하고 `npm run test:e2e`를 실행합니다. 두 빌드가 같은 dist를 갱신하므로 브라우저 테스트 중 다른 모드로 빌드하지 않습니다. 브라우저 테스트는 외부 GBIS 호출과 실제 마이크를 쓰지 않고, 모의 API·합성 오디오·위치 샘플로 계획 승차부터 환승 후 하차까지 두 차례 재생합니다.

## 14. Hotfix · v4.6 Dev (시간표 미제공 해결·GBIS 공식 보완·장기 캐싱)

- **버전 및 공지 통일 (`4.6.0` · `v4.6 Dev`)**: `package.json`, `package-lock.json`, Android `versionCode 40600` / `versionName "4.6.0"`, 두 HTML 제목(`index.html`, `admin.html`), 두 PWA 매니페스트, `SettingsView` 및 `NoticesView` 최상단 `v4.6 Dev` 카드를 모두 `4.6.0` / `v4.6 Dev`로 통일했습니다.
- **응답 필드명 정규화 및 `00:00` 결측 방향 폴백 (`netlify/functions/_lib/normalizers.js`, `src/engine/timetable.js`)**:
  - 정류장 순번 변형(`stationSeq`, `staOrder`, `order`, `staSeq`, `estiSeq`), 시각 포맷(`530`, `'0530'`, `'5:30'`, `'05:30'`, `'24:30'`), 배차간격 변형(`peekAlloc`/`peakAlloc`, `nPeekAlloc`/`nPeakAlloc`/`npeekAlloc`, `'10~15'`, `'12분'` 등)을 일괄 정규화합니다.
  - GBIS 결측 플레이스홀더(`'00:00'`, `'0000'`, `'0'`)를 빈 값으로 처리하고, 해당 방향 운행 시각이 비어 있을 때 유효한 반대 방향 시각으로 안전 폴백(`directionFallback: true`)합니다.
- **공공데이터 한도 소진 보완 및 3시간 장기 캐싱 (`netlify/functions/_lib/gbisPublic.js`, `gbisClient.js`)**:
  - 공공데이터포털(`data.go.kr`) 노선·정류장 API가 일일 한도 초과(`returnReasonCode: '22'`) 또는 일시 오류를 반환할 때 서버 전용 GBIS 공식 웹 조회(`gbisPublic.js`, `DATA_GO_KR_API_KEY` 미전달)로 경유 노선·정류장·운행 시간표를 자동 보완합니다.
  - 노선 메타데이터 캐시(`ROUTE_META_CACHE_TTL_MS`)를 3시간으로 유지하고 동시 요청 중복 제거(`pendingRouteBundles`)를 적용하며, 조회 실패(`quota_or_fetch_failed`) 상태는 장기 캐시하지 않습니다.
- **3단계 시간표 상태 및 출처 투명성 UI (`ArrivalCard.jsx`, `StationArrivalPanel.jsx`)**:
  - `schedule.status`를 `available` (`source`: `fixed` | `interval_estimated` | `official_fallback`), `quota_or_fetch_failed` (`"시간표 조회가 일시 지연되었어요"` + `다시 시도` 버튼), `unavailable_upstream` (`"원본 시간표 미제공"`)으로 명확히 구분해 안내합니다.

## 15. v4.7 Dev · 4.7.0

### Wave 3-B 교통 가계부

- `useMobilitySession`에서 실제 승차·환승·하차를 확정하면 Wave 3-A 로그에 같은 ID로 하차 시각과 노선 정보를 보완합니다. 확인된 계획 구간의 거리 또는 두 정류장 사이의 정차 순서에 따른 추정 거리를 사용합니다. 시뮬레이션은 기록에서 제외합니다.
- `fareLedger.js`가 `bundang-mobility-confirmed-events`를 기기별 `bundang-transit-ledger:v1`에 병합합니다. 원본 200건 제한과 별개로 월별 기록을 보존합니다. 수정한 금액과 정류장은 유지하며 삭제한 원본 ID는 로그에서 빠질 때까지 다시 가져오지 않습니다.
- `TransitLedgerPanel`에서 기본 권종, 개별 탑승 날짜·시각·노선·승하차지·버스 유형·거리·환승 여부와 결제액을 관리합니다. 금액이 비어 있으면 추정하고 직접 입력한 0원도 유지합니다. 이전 하차 시각을 알 수 없는 기록은 승차 시각으로 환승 간격을 추정합니다.
- 전체 기록을 시간순으로 계산한 뒤 KST 날짜로 그룹화해 월 경계의 환승을 유지합니다. 한국 시각 자정과 앱 복귀 시 이번 달을 다시 계산합니다. 저장소를 비우면 기기 기록이 삭제되며 기기 간 동기화나 교통카드 결제 조회는 제공하지 않습니다.

### 운행 시간과 경로

`routeTime.js`에서 현재 시각과 지정 시각을 KST로 처리합니다. `routeFinder.js`와 서버의 `transitGraph.js`가 같은 승차 판정 함수를 사용합니다. 경유 순번을 검증한 후 첫 정류장까지의 도보, 대기, 탑승, 환승 도보 순으로 누적해 두 번째 승차 가능 여부를 판정합니다. 지정 시각에는 현재의 도착 예보를 사용하지 않습니다. 정류장별 시간이 없을 때 방향별 기점 시각에 경유 시간을 더하며 배차 간격이 범위로 주어지면 중간값을 사용합니다. 고정 시간표·배차가 없고 실시간 예보도 없으면 출발 시각을 임의로 만들지 않습니다.

`route-plan`과 AI가 `aiTransitTools.js`의 검증 경로를 공유합니다. 운행 종료와 근거 부족을 구별하고, 종료 시 검증된 다음 첫차와 택시비를 안내합니다. 시각이 있는 일반 경로의 요금 비교는 가계부의 카드 요금을 사용합니다. 별도 운임인 공항버스는 기존 비교 규칙을 유지합니다.

### 지도와 검색

- 실제 좌표에 고정한 MapLibre 마커 안에서 `busMarkerGeometry`가 만든 GeoJSON LineString과 동일한 픽셀 오프셋으로 SVG 점선과 HTML 배지를 표시합니다. 긴 선도 SVG 영역에 포함하고 카메라 이동 중 끝점을 재투영합니다. 변환 실패 시 오프셋을 0으로 돌리고 좌표 갱신에 실패하거나 필터에서 빠진 마커를 제거합니다.
- 엔터 제출 결과는 신뢰할 수 있는 경유 순번에서 직진 우선 방면을 한 개만 선택합니다. 검색 중 추천은 이름 색상을 유지하고 지도 정류장 라벨에는 이름만 표시합니다.

### 공지사항과 배포

`/admin`에서 피드백과 공지사항을 별도 탭으로 관리합니다. 공지 탭을 보는 동안 대화방을 읽음 처리하지 않습니다. 두 앱은 `notices`와 공통 HMAC 세션을 사용합니다. 메인 앱은 공지를 열거나 포커스를 되찾을 때, 온라인 복귀 시, 열려 있는 동안 15초마다 갱신합니다. 같은 출처의 탭은 저장 이벤트로도 갱신합니다. 오프라인에서는 마지막 성공 목록 또는 기본 공지를 표시합니다.

## 16. v4.8 Dev · 4.8.0

### 실제 도로선

- `gbis-route-shape`는 노선 ID별로 GBIS 형상을 정렬하고 14일간 저장합니다. `routeShapeApi.js`는 같은 만료 시각으로 브라우저 메모리와 크기 제한이 있는 localStorage를 관리합니다. 두 계층 모두 진행 중인 같은 조회를 공유합니다.
- `useRoadGeometry`는 선택한 노선과 경로에 필요한 형상만 조회합니다. 노선 상세는 전체 좌표를 쓰고, 탑승 구간은 `routeGeometry.js`가 승차·경유·하차 순서에 맞춰 선분에 투영합니다. 왕복 구간은 순방향으로만 진행하며, 닫힌 노선에서 순번이 처음으로 돌아갈 때 한 바퀴 이내의 구간을 찾습니다. 형상이 없거나 정류장과 대응하지 않으면 기존 정류장 선을 유지합니다.
- `routeOverlay.js`가 실선과 도보 점선을 분리하고 안내 중 활성 구간을 강조합니다. 차량 마커의 실제 위치와 배지 연결 점선, 정류장 이름 표시는 기존 레이어에서 관리합니다.

### 통합 안내

- `RouteFinderPanel`과 `AiAssistantPanel`이 같은 추천 경로 객체로 안내를 시작합니다. `useNavigationSession`은 `useRideData`의 도착 조회와 주변 노선 후보, `useMobilitySession`의 위치·카드음 구독을 공유합니다. 탑승 감지 설정을 끄거나 위치 권한을 주지 않아도 수동으로 탑승과 하차를 확인할 수 있습니다. 소리 감지는 사용자가 켰을 때만 동작합니다.
- `navigationSession.js`는 도보, 대기, 주행, 도착을 구분합니다. `mobilityTracker`의 속도·궤적 판정과 정류장 순서를 이용해 승차를 감지하고, 후보가 겹치면 직접 선택하게 합니다. 하차 2정거장 전부터 배너와 기기 알림으로 안내합니다. 하차 지점에서 보행 또는 정차를 감지하거나 직접 확인하면 다음 구간으로 넘어갑니다.
- 정확도 100m 이내의 GPS가 활성 경로에서 250m를 초과해 30초 이상 연속 벗어나면 이탈을 알립니다. 사용자가 재탐색을 누를 때 현재 좌표와 목적지로 `route-plan`을 호출합니다. 대체 경로가 준비될 때까지 이전 지도를 유지합니다. 안내를 마치면 같은 MapLibre 화면에서 기존 검색과 평소 센서 설정을 복원합니다.
- `NavigationPanel`은 768px 이상에서 지도 오른쪽에 타임라인과 속도계를 표시합니다. 작은 화면은 상단 행동 안내, 지도, 하단 접이식 시트에 각각 공간을 배정합니다. 실제 탑승 내역은 도착 화면의 기록 버튼 또는 안내 종료로 기존 Wave 3-B 가계부에 저장합니다. 같은 탑승 ID는 중복 저장하지 않습니다.
- Dev의 ‘시뮬레이션 실행’은 위치 구독을 멈추고 같은 판정기에 모의 GPS를 순차 입력합니다. ‘다음 단계’로 승차와 이탈을 재현하고 ‘경로 재탐색’으로 환승을 진행합니다. 운행 가능한 환승 결과가 없으면 연습용 경로로 표시합니다. 시뮬레이션은 마지막에 ‘가계부 기록’을 직접 눌러야 저장되며 모의 주행으로 구분합니다.

### 검증과 Android 동기화

`npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:e2e`, `npm.cmd run build:capacitor`, `git diff --check`로 확인합니다. Android는 `versionCode 41000`과 `versionName "4.10.0-beta.1"`을 사용합니다. 두 빌드가 같은 `dist`를 사용하므로 Netlify에는 웹 모드로 배포하고 Android 동기화 직전에는 Capacitor 모드로 빌드한 뒤 `npx.cmd cap sync android`를 실행합니다.

## 17. v4.9 Beta · 4.9.0-beta.1

### Wave 4-A 계정과 자유 커뮤니티

- 기존 커뮤니티 탭에서 CommunityView와 AccountPanel을 엽니다. 브라우저와 Android는 communityApi.js를 통해 Netlify 함수에만 요청합니다. 현재 탭의 세션을 만료 60초 전부터 요청 시 갱신하며, 동시에 갱신하는 요청은 한 번으로 합칩니다. 로그아웃하면 기기의 세션을 지우고 Supabase 갱신 토큰을 폐기합니다. 이미 발급한 액세스 토큰의 만료 시간은 Supabase 설정을 따릅니다.
- auth, community, community-admin 함수 모두 공용 CORS와 캐시 금지 응답을 적용합니다. 사용자 쓰기는 getUser로 토큰과 계정 상태를 검증하고 해당 JWT로 RLS를 적용합니다. 읽기 전용 방문자는 공개 글과 댓글을 볼 수 있습니다. 인증한 이용자에게는 개인 차단 목록을 적용합니다.
- SQL Editor에서 supabase/schema.sql 전체를 한 번 실행합니다. 회원가입 트리거가 이메일 확인 전에도 닉네임을 원자적으로 등록합니다. 가입 시 닉네임 메타데이터가 필요합니다. 이 트리거는 프로젝트 전체의 신규 Auth 사용자에게 적용되므로 이 앱 전용 프로젝트를 전제로 합니다. 기존 Auth 사용자에게 임의의 닉네임을 부여하지 않습니다.
- profiles의 키 백업과 공개키는 채팅 API가 관리합니다. user_blocks는 대화 차단에도 적용됩니다. 운영자 HMAC 계정을 공유하므로 관리자 글만 author_id가 비어 있습니다. 일반 글과 댓글은 작성자만 수정하고, 수정 시각은 DB 트리거가 기록합니다. 관리자는 본인 공지 작성·수정과 위반 콘텐츠 물리 삭제, 신고 처리와 계정 차단을 담당합니다.
- 탈퇴는 비밀번호 재인증과 확인을 거쳐 서버에서 Auth 사용자를 삭제합니다. 프로필·글·댓글·신고·차단은 외래 키에 따라 연쇄 삭제합니다. 기기 식별자 기반 피드백과 기기 내 가계부는 계정과 분리합니다.
- 테스트에서는 supabaseMemory.js를 명시적으로 주입합니다. 운영 장애 시 로컬 계정으로 자동 전환하지 않습니다. schema49.test.js는 격리된 PGlite에서 최소 auth 스키마와 역할을 만들고 SQL을 두 번 실행합니다.

### 교통 가계부와 공개 페이지

- StationPickerInput은 정류장 검색 결과의 단일 방면과 번호를 표시하고, 선택한 ID와 좌표를 기록합니다. ledgerDistance는 좌표 간 Haversine 거리의 1.25배를 먼저 표시합니다. 노선번호와 순방향 구간을 유일하게 확인하면 routeShapeApi와 sliceRouteGeometry의 도로 좌표 누적 거리로 교체합니다. 요금은 미터 단위로 계산하고 화면에는 km 소수점 한 자리로 표시합니다.
- /privacy는 메인 PWA 안에서 지도와 GPS 구독 없이 실행됩니다. 설정과 가입 화면에서 연결하며 /#delete-account에서 계정을 삭제할 수 있습니다. /admin은 별도 매니페스트와 서비스 워커를 유지합니다.
- 공지사항은 최초 접근 시 v1 보관 자료를 notices-v49.json으로 인계합니다. 이전 목록이 비어 있으면 그 상태를 유지하며, 이후 관리자가 삭제한 공지는 다시 시딩하지 않습니다.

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

커뮤니티의 비밀 채팅 탭은 사용자 앱에서만 연결한다. 관리자 앱은 신고 대상과 사유, 방 ID만 확인한다. 두 호스트는 같은 DB를 사용하지만 기기 키와 세션은 출처별로 분리된다. 다른 도메인이나 새 기기에서는 복구 PIN으로 잠금을 해제한다.

- `e2eeCrypto.js`는 Web Crypto로 RSA-OAEP 2048비트·SHA-256 키 쌍을 만든다. SPKI 공개키와 암호화한 PKCS#8 백업만 프로필에 저장한다. 숫자 6자리 이상의 PIN, 16바이트 무작위 salt, PBKDF2-SHA256 250,000회로 AES-256-GCM 백업 키를 유도한다. `e2eeKeyStore.js`는 추출 불가 개인키를 IndexedDB에 저장하고 미지원 기기에서는 메모리를 쓴다. 로그아웃·탈퇴 시 해당 키를 지운다.
- 방마다 무작위 AES-256-GCM 키를 만들고 각 참여자의 공개키로 감싼다. 메시지마다 새 12바이트 IV를 만들며 방 ID, 발신자 ID, 버전을 추가 인증 데이터로 사용한다. 서버는 본문을 복호화하지 않는다. 방 제목, 참여자·역할, 시각과 신고 사유는 암호화 대상에서 제외한다.
- 강퇴와 퇴장 시 클라이언트는 남은 사람에게 새 키를 배포한다. DB 함수는 방 행을 잠그고 현재 권한, 정확한 수신자 집합과 다음 버전을 확인한다. 멤버 삭제, 키 교체, 암호화한 시스템 안내를 한 트랜잭션에 반영한다. 마지막 사람이 나가면 방을 삭제한다. 새로 초대한 사람은 현재 키로 작성한 과거 메시지까지 열 수 있다.
- PIN 재설정 후 과거 키는 복구할 수 없다. 멤버 관리에서 새 키를 발급하면 이후 대화를 이어갈 수 있다. 계정 삭제로 발신자 ID가 사라진 메시지는 인증할 수 없다. 남은 멤버가 새 키를 발급할 때까지 전송을 제한한다.
- 관리자용 인증 토큰에는 채팅 조회 권한이 없다. 긴 무작위 PIN을 권장한다. 백업을 입수하면 오프라인에서 PIN 후보를 시험할 수 있다. 참여자 기기 탈취, 참여자의 재공유, 배포 코드 또는 공개키 디렉터리 변조는 이 설계의 보호 범위를 벗어난다. 키 교체로 이미 전달된 내용까지 회수할 수는 없다.
- [Supabase Realtime](https://supabase.com/docs/guides/realtime/postgres-changes)은 삭제된 행에 RLS를 적용할 수 없다. 멤버와 키 테이블은 복합 기본키를 유지하고, [PostgreSQL 복제 식별자](https://www.postgresql.org/docs/current/sql-altertable.html)는 무작위 UUID인 `event_id`의 고유 인덱스로 지정한다. 라이브 검증에서는 비참여자 세션의 삭제 이벤트에 방·사용자 ID가 없는지 확인한다.

### 로컬 확인과 배포

`npm.cmd run dev -- --mode chat-local`은 테스트용 계정·게시판·채팅을 같은 프로세스의 메모리에 두고 폴링한다. 재시작하면 사라진다. 운영 장애 시 이 저장소로 자동 전환하지 않는다. `npm.cmd test`는 로컬 PostgreSQL 호환 엔진으로 스키마를 두 번 적용하고 권한과 키 회전을 검증한다. 웹 빌드 후 `npm.cmd run test:e2e`로 별도 브라우저 세션을 확인한다.

Supabase SQL Editor에서 `supabase/schema.sql` 전체를 한 번 실행한다. 기존 서비스의 서버 환경변수를 그대로 사용한다. 배포 후 두 호스트에서 서로 다른 계정으로 메시지를 주고받고 반대 호스트에서 PIN 복구, 강퇴 직후 접근 거부와 Realtime 수신을 확인한다.
