# 분당 버스 알리미 v5.0

성남시 운수사가 운행하는 버스의 실시간 도착, 환승 경로 안내, 하차 직전 알림, 교통 가계부, 종단간 암호화(E2EE) 비밀 채팅을 제공하는 PWA 및 Android(Capacitor) 앱이다. React 19, Vite 8, MapLibre를 사용하며 Netlify와 Vercel에 동시에 배포한다.

## 주요 기능

- 성남시 운수사 소속 버스 전용 검색, 주변 정류장, 실시간 도착, 경로 탐색, 시간표. 성남시 버스가 서울·용인·광주 등 다른 지역을 지나는 구간은 그대로 제공하고 다른 지역 운수사 버스는 제외한다. 공항버스 서비스는 종료되어 안내 문구만 표시한다.
- 원터치 루틴 카드: 저장한 경로 최근 3개를 홈에서 바로 조회한다. 실시간 도착과 시간표 추정치를 구분하며 비활성 상태에서는 조회를 멈춘다.
- 길안내: 단계 자동 전환, 수동 넘기기 시 내 위치 검증, 하차 직전 알림. 중도 종료하면 "지금까지 탄 버스만 가계부에 저장할까요?"를 묻고 탄 구간의 요금만 계산해 저장한다.
- 교통 가계부, 정류장·버스 카드 암호화 공유가 가능한 비밀 채팅, 커뮤니티, 공지.
- 태블릿 가로·세로와 와이드 화면 전체 폭 레이아웃, 지도 확대·축소 시 마커 좌표 고정.

## 개발

Windows PowerShell에서는 `npm` 대신 `npm.cmd`를 사용한다.

```powershell
npm.cmd ci
npm.cmd run dev
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
npm.cmd run build:capacitor
```

`test:e2e`는 직전에 만든 웹용 `dist`를 읽는다. 위치 시나리오는 브라우저 GPS 신호 주입으로 검증한다.

## 배포 구조

- `netlify/functions/`: Netlify 서버 함수 원본.
- `api/[...path].js`: Vercel 통합 라우터(Hobby 함수 12개 제한 회피). `vercel.json`과 `netlify.toml`에 같은 라우팅을 유지한다.
- 환경변수와 API 목록은 [docs/API_INVENTORY.md](docs/API_INVENTORY.md), 구조는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 참고.
- 비밀 키와 관리자 암호는 서버 환경변수로만 두며 `VITE_` 접두 변수에 넣지 않는다. 예외는 `.env.capacitor`의 공개 주소 `VITE_API_BASE_URL`뿐이다.

## 스토어 출시

Galaxy Store(Android `5.0.0`, versionCode `50000`)와 Microsoft Store(PWABuilder) 절차는 [docs/STORE_RELEASE_GUIDE.md](docs/STORE_RELEASE_GUIDE.md)에 있다. 변경 내역은 [CHANGELOG.md](CHANGELOG.md)를 본다.
