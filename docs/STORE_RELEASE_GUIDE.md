# 분당 버스 알리미 v5.0 스토어 출시 가이드

사용자 앱 `com.bundang.busalert`의 Android 버전은 `5.0.0`이며 코드 번호는 `50000`이다. 웹은 같은 저장소에서 Netlify와 Vercel로 배포한다. 관리자 PWA는 설치 범위와 캐시를 분리하며 스토어에는 사용자 앱만 등록한다.

## 1. 배포 전 확인

- [ ] Node.js 24 이상과 Edge가 설치된 환경에서 다음 명령을 순서대로 실행한다. 브라우저 테스트는 바로 앞에서 만든 웹용 `dist`를 읽는다. Windows에서는 각 명령의 종료 코드가 0일 때 다음 단계로 진행한다.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
npm.cmd run build:capacitor
git diff --check
```

- [ ] 두 호스트의 서버 환경변수와 Supabase 프로젝트가 같은지 [API 설정](API_INVENTORY.md)으로 확인한다. 기존 프로젝트는 먼저 백업하고 SQL Editor에서 [스키마](../supabase/schema.sql)를 적용한다. 관리자가 만든 공지와 빈 게시판이 유지되는지 확인한다.
- [ ] 변경 파일과 아이콘, 스크린샷을 검토해 연결된 Git 저장소의 배포 브랜치에 반영한다. 비밀 키, 서명 파일, 개인 이미지, 로컬 환경 파일은 제외한다. Vercel과 Netlify가 각각 웹 빌드와 서버 함수를 배포하는지 확인한다.
- [ ] [Vercel 사용자 앱](https://bundang-bus-alert.vercel.app/)과 [Netlify 사용자 앱](https://bundang-bus-alert.netlify.app/)에서 `/`, `/privacy`, `/admin`, `/manifest.json`, `/admin-manifest.json`, `/sw.js`, `/admin-sw.js`를 확인한다. 새 시크릿 탭과 기존 설치 기기에서 모두 검사한다.
- [ ] 각 호스트의 `/api/notices`와 `/.netlify/functions/notices`가 같은 JSON 공지를 반환하는지 확인한다. HTML이 반환되면 SPA 재작성 순서를 점검한다. 로그인과 복구 PIN은 심사용 별도 계정으로 확인한다.

## 2. Galaxy Store용 Android

### 서명 준비

1. Android Studio에서 프로젝트의 Gradle 버전과 호환되는 JDK, Android SDK Platform 37, Build Tools를 설치하고 SDK 경로를 설정한다. 저장소의 Gradle wrapper를 사용한다. Android 8.0(API 26)부터 대상으로 하며 target/compile SDK는 37이다.
2. 기존 앱을 갱신할 때는 기존 인증서와 패키지 ID를 유지한다. 최초 등록에만 Android Studio의 **Generate Signed Bundle / APK → Create new**로 키스토어를 만들어 저장소 밖에 두고 별도로 백업한다. 별칭과 인증서 지문을 기록한다.
3. Windows 사용자 폴더의 `%USERPROFILE%\.gradle\gradle.properties`에 다음 속성을 개별 줄로 설정한다. 파일 접근 권한을 제한하고 저장소나 빌드 로그에 포함하지 않는다.

| 속성 | 입력할 값 |
| --- | --- |
| `BUNDANG_STORE_FILE` | 키스토어 절대 경로. Windows에서도 슬래시 사용 가능 |
| `BUNDANG_STORE_PASSWORD` | 키스토어 암호 |
| `BUNDANG_KEY_ALIAS` | 서명 별칭 |
| `BUNDANG_KEY_PASSWORD` | 개인키 암호 |

### 한 번에 빌드

```powershell
npm.cmd run android:release
```

이 명령은 Capacitor 모드 빌드, Android 동기화, 서명 속성 검사, Gradle의 `assembleRelease`와 `bundleRelease`를 순서대로 실행한다. 비밀 속성을 하나라도 찾지 못하면 서명 빌드가 중단된다. 웹 리소스만 확인하는 `npm.cmd run build:capacitor`와 구분한다.

- APK는 `android/app/build/outputs/apk/release/app-release.apk`에서 찾는다. SDK의 `apksigner verify --verbose --print-certs`에 APK 경로를 전달해 인증서를 대조한다.
- AAB는 `android/app/build/outputs/bundle/release/app-release.aab`에서 찾는다. JDK의 `jarsigner -verify`로 확인한다. Galaxy Store에 AAB를 등록하면 스토어가 서명 키를 관리한다. 기존 설치본의 업데이트 호환성을 먼저 확인한다. [삼성 공식 등록 절차](https://developer.samsung.com/galaxy-store/launch.html)
- Android Studio에서 직접 서명하려면 `npm.cmd run cap:sync` 이후 `npm.cmd run cap:open:android`를 실행하고 release 변형을 선택한다.

### 실기기와 Seller Portal 점검

- [ ] `.env.capacitor`의 공개 주소와 배포 URL이 일치하는지 확인한다. HTTPS WebView와 `https://localhost` CORS를 검사한다. 설치 후 네트워크를 끊었다가 복구한다.
- [ ] 실제 갤럭시 휴대폰과 태블릿의 세로·가로 모드에서 지도 확대, 안내 중 화면 회전, 뒤로가기 제스처와 물리 버튼을 시험한다. 대화상자 → 방 → 게시판 → 홈 순으로 닫히고 홈에서 2초 안에 두 번 누를 때만 종료되는지 확인한다.
- [ ] 위치의 허용·거부·대략적 위치, 알림·진동, 선택적 마이크 분석과 화면 숨김 시 종료를 각각 시험한다. 실기기에서 센서가 중단되거나 절전 정책이 적용된 상황을 확인한다. 화면이 꺼진 상태의 지속 추적을 보장하는 문구를 쓰지 않는다.
- [ ] 병합된 AndroidManifest에서 인터넷·위치·알림·진동·마이크 외 백그라운드 위치, 활동 인식, 포그라운드 서비스 선언의 실제 사용 여부를 검토한다. 심사 전 불필요한 권한을 정리하고 유지한 민감 권한은 사용 시점과 이유를 설명한다.
- [ ] [Seller Portal](https://seller.samsungapps.com/)에서 판매자 등록 후 앱 정보, 한국어 설명, 분류·연령, 지원 연락처, 개인정보처리방침 및 계정 삭제 URL을 입력한다. 아이콘은 512×512 PNG 원본을 준비하고 최신 포털의 크기·형식 검사를 따른다. 실제 앱을 보여주는 화면 4~8장을 준비한다. [삼성 등록 자료 규격](https://developer.samsung.com/galaxy-store/galaxy-store-developer-api/content-publish-api/reference.html)
- [ ] Binary 탭에서 선택한 배포 파일과 지원 기기를 확인한다. 국가·가격·게시 시점을 정한다. Data Safety에 계정, 공개 게시글, 문의, 위치 조회, 암호화된 채팅과 메타데이터, 선택적 음향 분석을 실제 전송·보관 방식에 맞게 구분한다. 심사 메모에 로그인, PIN 생성, 권한 거부 후 검색, 회원 탈퇴와 문의 동선을 제공한다. 실제 운영 비밀번호나 개인 PIN을 제출하지 않는다.

## 3. Microsoft Store와 PWABuilder

1. [Partner Center](https://partner.microsoft.com/dashboard)에서 앱 이름을 예약하고 MSIX 또는 PWA 제품을 만든다. **Product identity**에서 Package/Identity/Name, Package/Identity/Publisher, Publisher display name을 복사한다.
2. [PWABuilder](https://www.pwabuilder.com/)에 배포가 완료된 사용자 앱의 HTTPS 루트 URL을 입력한다. 매니페스트·아이콘·바로가기·서비스 워커 진단을 검토한다. 관리자 주소는 별도 설치 범위다.
3. **Package for stores → Windows**에서 위 세 식별 정보를 정확히 입력한다. 게시 버전과 업데이트 규칙을 확인한 후 다운로드한다. ZIP을 풀고 생성된 `.msix` 또는 `.msixbundle`과 함께 제공되는 호환 패키지(`.classic.appxbundle` 등)를 확인한다. [Microsoft의 PWA 패키징 절차](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps-chromium/how-to/microsoft-store)
4. Partner Center의 새 제출에서 Packages에 생성물을 올린다. 이름·게시자·버전 검증 오류가 없을 때 가격, 대상 시장, 분류, 사용 연령, 개인정보 URL과 고객지원 정보를 작성한다. [허용되는 패키지 형식](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/upload-app-packages)
5. 설치 아이콘은 192·512px PNG의 일반 및 마스크용 항목을 제공한다. 스토어 타일은 별도의 300×300 자산을 준비할 수 있다. 데스크톱 스크린샷은 PNG 1366×768 이상, 장당 50MB 이하로 준비한다. [Microsoft 이미지 규격](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/pwa/screenshots-and-images)
6. 설치 후 창 크기 조절, 오버레이 제목 표시줄과 상단 메뉴 겹침, 키보드 포커스, 오프라인 재실행, 경로·가계부·채팅 바로가기, 관리자 앱 격리를 확인한다. 심사 메모에 로그인 없는 버스 조회와 계정 전용 기능을 구분한다. 게시 전 시험 사용자와 샘플 기록에 개인정보가 없는지 확인한다.

## 화면 자료 갱신

웹 빌드 직후 `node tests/storeScreenshots.mjs`로 로컬 미리보기에서 예시 기록을 쓰는 격리 브라우저 화면을 캡처한다. `public/screenshots/`에 생성된 PNG를 검토하고 다음 웹 배포에 포함한다. 심사본과 다르거나 개인정보가 담긴 화면을 사용하지 않는다. 배포된 스토어 패키지의 시작 주소, 아이콘, 실행 방식이 바뀌면 패키지를 다시 생성해 업데이트를 제출한다.
