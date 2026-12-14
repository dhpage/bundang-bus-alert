# System Architecture & Multi-Agent Collaboration Spec

본 문서는 **분당 버스 알리미**의 계층별 책임, **4대 공통 표준 JSON 규격**, 순수 함수 기반 **정밀 계산 엔진(`src/engine/`)**, 그리고 추후 탑재할 **Function Calling 기반 앱 내장 AI 교통 비서(`netlify/functions/agent.js`)** 의 연동 원칙을 명세합니다.

---

## 1. 핵심 아키텍처 3대 원칙

### 원칙 1. 서버리스 프록시 & 공통 표준 JSON 정규화 (`netlify/functions/`)
- 모든 외부 공공 API(GBIS, TOPIS, TAGO, KLID, 서울 T-Data, 경기도 소통·돌발정보) 호출은 **API 키 은닉**과 **CORS 해결**을 위해 반드시 `netlify/functions/` 서버리스 함수를 거칩니다.
- 공공기관마다 상이한 응답 포맷(XML / 중첩 JSON)과 필드명(`predictTime1`, `arrmsg1`, `vehId`, `plateNo` 등)은 **서버리스 함수 내부에서 즉시 정규화**하여 우리 앱의 공통 표준 JSON 규격(**`NormalizedBus`**, **`NormalizedArrival`**, **`NormalizedSignal`**, **`NormalizedIncident`**)으로만 반환합니다.
- 프론트엔드(`src/services/`, `src/components/`)와 계산 엔진(`src/engine/`)은 원본 API가 GBIS인지 TOPIS인지 몰라도 동일하게 동작해야 합니다.

### 원칙 2. UI와 완전히 분리된 순수 함수 계산 엔진 (`src/engine/`)
- 신호 대기 보정 도착 예측(Signal-Adjusted ETA), 혼잡도 점수화, 환승 성공 확률 및 추천 점수 등 모든 정밀 수치 계산은 **`src/engine/` 하위 모듈에 순수 함수(Pure Functions)** 로 구현합니다.
- `src/engine/` 내부에서는 React Hook(`useState`, `useEffect`), 브라우저 전용 전역 객체(`window`, `document`, `localStorage`), 네트워크 호출(`fetch`)을 **절대 사용하지 않습니다.**
- 동일한 입력 JSON을 넣으면 브라우저(클라이언트)와 Node.js(Netlify Functions 서버리스 런타임) 어디서 실행하든 100% 동일한 결과 객체를 반환해야 합니다.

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
         │ src/components/                                │
         │  ├─ map/   (MapLibre GL JS 지도·마커·신호등)   │
         │  ├─ bus/   (도착 카드·혼잡도 배지·정류소 검색) │
         │  └─ agent/ (추후 AI 교통 비서 브리핑·채팅 UI)  │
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

| 모듈 (예정) | 핵심 순수 함수 | 입력 (Plain JSON) | 출력 (Plain JSON) |
| --- | --- | --- | --- |
| `eta.js` | `calculateAdjustedEta({ arrival, signals, incidents })` | `NormalizedArrival`, 경로상 `NormalizedSignal[]`, `NormalizedIncident[]` | `{ rawEtaSec, adjustedEtaSec, deltaSec, signalPenaltySec, incidentPenaltySec, confidence, factors[] }` |
| `crowding.js` | `evaluateCrowdingScore({ crowding, remainSeats, routeType })` | 혼잡도 등급, 잔여좌석, 노선유형 | `{ comfortScore, level, labelKo, recommendationKo }` |
| `transfer.js` | `evaluateTransferOption({ legA, legB, walkSec })` | 하차 노선 보정 ETA, 환승 노선 보정 ETA, 도보 이동 시간(초) | `{ transferScore, bufferSec, feasibility: "SAFE" \| "TIGHT" \| "RISKY", summaryKo }` |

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
├── docs/
│   ├── API_INVENTORY.md        # 12+1 외부 API 및 환경변수 명세 (단일 진실 공급원)
│   └── ARCHITECTURE.md         # 공통 표준 JSON 규격 · 엔진 · AI 도구 아키텍처 명세
├── netlify/
│   └── functions/              # [백엔드/프록시 에이전트] 외부 API 호출·키 은닉·정규화 + 추후 agent.js
├── src/
│   ├── engine/                 # [알고리즘 엔진 에이전트] 순수 함수 ETA·혼잡도·환승 계산 모듈
│   ├── services/               # [통신 계층] 프론트엔드에서 /api/* 호출 및 상태 전달
│   ├── components/
│   │   ├── map/                # [지도 UI 에이전트] MapLibre GL JS 지도·마커·노선·신호등 레이어
│   │   ├── bus/                # [버스 UI 에이전트] 도착 카드·혼잡도 배지·정류소 검색 UI
│   │   └── agent/              # [AI UI 예약석] 추후 앱 내장 AI 교통 비서 브리핑·채팅 패널
│   ├── App.jsx
│   ├── main.jsx
│   └── index.css
└── netlify.toml
```
