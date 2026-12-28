# 이미지 자산

2026-11-02 D-060으로 Docker·Workers 화면의 공통 이미지 107개와 지도 생성 입력 1개를 [opensamguk-images](https://github.com/opensamguk/opensamguk-images)의 `public/`로 옮겼다. 공개 승인 97개는 `packages/shared/src/publicImageCatalog.json`, 편집·생성 입력 11개는 `toolImageCatalog.json`에 원래 경로와 SHA-256을 둔다. 게임 배포의 이미지 파일은 0개다. 공개 원작 초상 제한과 개발 초상의 기존 설정은 유지한다.

PNG·WebP는 GitHub raw의 전체 커밋 주소, SVG는 같은 커밋의 githack CDN 주소를 쓴다. raw SVG는 MIME이 맞지 않고 jsDelivr의 실제 SVG 요청은 403이었다. `pnpm assets:verify-remote`는 전체 원격 바이트·이미지 MIME·CORS를 대조하고 공개 Chromium 시험은 실제 화면·SVG 로딩과 응답 해시를 확인한다. CDN 장애 때 그림이 빠질 수 있으나 장수 이름·기본 배경색은 남는다.

생성기 `tools/pixel-assets/`와 `tools/map-data/`는 `OPENSAMGUK_IMAGES_DIRECTORY`에 이미지 저장소 checkout의 절대 경로를 받아 그 `public/`에 쓴다. 지도 편집의 JSON·좌표·규칙 데이터는 게임 저장소에 유지한다. 새 그림을 게시할 때는 이미지 저장소 manifest·출처를 갱신하고 shared의 전체 커밋 URL·승인 해시·공개 자산 검사를 함께 바꾼다. 아래 초상·지도 기록은 각 결정 당시의 경로를 설명한다.

> 상태: 초안 v0.2 (2026-10-20 정리 반영) · 필요 시점: M1 (ID 규칙), M2 (이미지 서버), M3 (라이선스 관문) · 관련 결정: D-004, D-016
> 관련 요구사항: FR-IMG-01~04 · 관련 AC: M1-20, M3-06

## 1. 이미지 저장소

[peppone-choi/opensamguk-images](https://github.com/peppone-choi/opensamguk-images)에는 게임이 실제로 쓰는 파일만 둡니다 (D-016).
2026-10-20 정리 커밋 `48163bd` 기준 장수 초상 3종 × 1,000장, 대응표, README뿐입니다. 정리 전 상태는 태그
`archive/before-cleanup-2026-10-20`(`0490919`)에 남아 있습니다.

| 지운 것 (2026-10-20) | 대신할 것 |
| -------------------- | --------- |
| 초상 원본·가공 단계, `original`(633×900), icon PNG 사본, manifest, 조사 기록 | 필요하면 태그에서 꺼냄 |
| 와룡전 지도·전투 타일, UI 아이콘·그림, 계책 카드, 자작 초상 37장, 생성 도구 | 생성 이미지로 새로 만든다 (백로그) |

## 2. 초상 ID와 경로

- 초상 ID는 10001~13111이고 12058과 13105는 비어 있습니다. 2026-12-27에 3,109명을 모두 새로 그려 같은 경로에 올렸습니다 (D-126). 한 번 정한 ID는 바꾸지 않으며 게임 데이터는 숫자 ID만 저장합니다 (FR-IMG-01).
- `portraits/registry.tsv`: 옛 ID 10001~11000 ↔ 한자 이름 ↔ 읽기. `portraits/names.tsv`: 모든 ID ↔ 게임 안 이름.
- 새 장수를 더할 때는 그림을 올리고 `packages/shared/src/index.ts`의 `PORTRAIT_ID_MAX`와 대응표를 함께 늘립니다. `tools/portrait-map/expanded.ts`가 큰 지도 시나리오에 초상이 빠진 장수를 찾습니다.
- `resources/portraits/san10-expanded-map.json`: 큰 지도 장수 이름과 초상 번호의 대응표 3판, 3,109명. 이미 만든 월드는 만들 때의 표를 그대로 쓴다.

| 변형 | 경로 | 형식 | 크기 |
| ---- | ---- | ---- | ---- |
| portrait | `portraits/portrait/<id>.png` | PNG | 148×210 |
| icon | `portraits/icon/<id>.webp` | WebP | 96×96 |
| thumb | `portraits/thumb/<id>.webp` | WebP | 48×68 |

- 초상 URL = `VITE_IMAGE_BASE_URL` + `/portraits/<변형>/<id>.<확장자>`. base URL만 바꾸면 전부 교체됩니다 (FR-IMG-02).
- 운영은 우리 이미지 서버가 이 저장소를 제공합니다 (D-016, T2-15). 이미지 서버가 생기기 전 개발 중에는
  GitHub 원본 고정 커밋 주소 `https://raw.githubusercontent.com/opensamguk/opensamguk-images/515ba112d8cd0ad8d3f9b551f5b76c2e4c566fd2`를 base URL로 씁니다.
- 파일이 없으면 기본 이미지를 보여 줍니다 (FR-IMG-03). 기본 이미지는 생성 이미지가 생기기 전까지 코드로 그린 실루엣입니다 (T1-17).

### 화면의 해석 (T1-17)

- 코드는 `apps/web/src/portrait/`에 있습니다. 주소는 `portraitUrl(id, variant)`, 화면 부품은 `<Portrait id name variant>`입니다.
- `VITE_IMAGE_BASE_URL`이 비었거나 없으면 `https://raw.githubusercontent.com/opensamguk/opensamguk-images/515ba112d8cd0ad8d3f9b551f5b76c2e4c566fd2`를 씁니다. 공개 빌드(`pnpm build:public`)도 같습니다 (D-087).
  고정 대상은 새 초상을 올린 커밋 `515ba112`이며 태그가 아닌 커밋으로 고정합니다.
- 값의 앞뒤 공백과 끝의 `/`는 떼고 씁니다. 값은 빌드 때 화면에 박히므로 바꾸면 다시 빌드하거나 dev 서버를 다시 띄웁니다.
- ID가 null이거나 10001~13111 밖일 때, 파일을 못 불러왔을 때(`onError`) 기본 이미지를 씁니다.
  기본 이미지는 `fallback.svg` 실루엣 위에 장수 이름 첫 글자를 얹습니다. `alt`는 장수 이름입니다.

### 시나리오 이름 대응 (T1-19)

- 내장 대응표: 게시 판 `PORTRAIT_MAP/rtk14-map/1`. 초기화 정본은 `packages/db/sql/resources-init.sql`이며 `portraits`에 한글 이름 → 숫자 ID를 저장한다.
- 대조: `pnpm portraits:map`은 DB의 시나리오와 게시 대응표를 읽어 계산 결과가 같은지 확인한다. JSON 파일이나 게시 행을 덮어쓰지 않는다. 고정 registry·한자 독음 스냅샷과 출처는 `tools/portrait-map/` 및 `resources/NOTICE.md`에 있다. 실행 중 네트워크를 쓰지 않는다.
- 시나리오 1030의 491명 중 429명 (87.37%)이 대응된다. 목표 80% 이상을 통과했다.
- 동명이인 12명·미대응 50명은 null로 남기며 생성물의 `ambiguous`·`unmatched`에 기록한다. 생몰년이 없는 registry만으로는 후보를 구분하지 않는다. 수동 대응에는 registry ID와 구분 근거를 요구한다. 동명이인은 후보 안에서만 선택한다.
- 후속 보완 (2026-10-20 사용자 요청): 동명이인 12명과 미대응 50명은 나중에 추가·수정한다. 확인한 결과는 `tools/portrait-map/manual.json`의 `matches`에 `{ id, reason }`으로 남기며 게시 판과 다르면 대조가 실패한다. 미대응 이름은 번호 별칭 등도 registry ID로 직접 연결할 수 있다. 게시 내용의 수정은 별도 새 판으로 검토한다.
- 새 월드를 생성할 때만 적용한다. 기존 월드의 ID를 덮어쓰지 않는다. 화면의 URL·기본 이미지 해석은 T1-17 담당이다.

### 191년 표 (AC-INT-16)

`resources/portraits/191-map.json`은 491명 전원을 인물 원장과 대조한 표다. 옛 registry에 없던 8명은 11001~11008을 쓴다. 이 8명은 2026-12-27까지 개발 서버에서만 다른 원본을 읽었다. 새 초상을 올린 뒤로는 다른 장수와 같은 경로를 쓴다.

## 3. 라이선스 구분 (공개 전 관문)

| 대상 | 라이선스 상태 |
| ---- | ------------- |
| 이미지 저장소의 초상 3종 | OpenAI 이미지 생성으로 새로 그린 그림 (D-126). 글 설명만 입력으로 썼고 다른 게임 그림이나 실제 인물 사진은 쓰지 않았다 |
| 2026-12-27 전 커밋의 초상 | 코에이 「삼국지14」 그림을 가공한 것. 오픈 라이선스가 아니며 지금 게임은 읽지 않는다 |
| 앞으로 만들 생성 이미지 | 생성 서비스의 이용 약관을 확인해 공개 서비스에 쓸 수 있는 것만 둔다 |

결정 규칙 (D-004): 개발과 비공개 테스트(M1·M2)는 기존 초상을 씁니다. 공개(M3) 전에 다음 중 하나를
결정 기록에 남기고 AC-M3-06을 통과해야 합니다.

1. 공개 빌드에서 위험한 초상을 쓰지 않는다 (생성 초상·기본 이미지로 교체)
2. 위험을 알고 그대로 쓴다 (운영자 책임 명시)
3. 그 밖의 방법 (권리 확인 등)

2026-11-13 [D-087](./product/decisions.md#d-087-공개-빌드도-장수-초상을-보인다-2026-11-13)으로 2번을 골랐습니다. 공개 빌드도 개발과 같은 `VITE_IMAGE_BASE_URL`(비우면 위의 고정 커밋 주소)로 초상 세 변형을 보입니다. 공개 번들이 쓸 수 있는 base는 `manifest/public-assets.json`의 `remoteImageBases`이고 `pnpm assets:check`가 빌드 값·CSP와 대조합니다. 시안과 문서에는 원작 초상을 싣지 않습니다 (D-085).

2026-12-27 [D-126](./product/decisions.md#d-126-장수-초상을-모두-밝은-유화로-새로-그린다-2026-12-27)에 따라 초상을 모두 새로 그려 1번이 되었습니다. 보여 주는 방법과 승인된 base 검사는 D-087 그대로입니다.

장수 능력치 데이터의 출처도 같은 관문에서 확인합니다 (A8).

### 플레이어가 등록한 장수 초상

장수 생성에서 선택할 수 있는 계정 초상은 한 장이다. PNG·JPEG·WebP를 브라우저에서 최대 256×256 PNG로 바꾸고 서버가 형식과 크기를 검증해 계정별로 저장한다. 장수 생성 API는 계정이 소유한 초상 ID인지 확인한다. 등록한 계정은 미리 볼 수 있다. 선택한 장수가 생존해 있을 때 같은 월드의 같은 국가 장수도 볼 수 있다. 같은 초상을 갱신하면 이 ID를 쓰는 장수의 이미지도 바뀐다. 계정 탈퇴 시 이미지가 삭제된다. 기존 게임 초상의 공개 정책은 D-031을 따른다 (AC-M1-06·20, AC-M3-06).

## 4. core2026의 이미지 처리 방식 (2026-10-20 조사)

core2026 `main`(`df6c926`)과 [devsam/image](https://gitea.hided.net/devsam/image) README를 읽고 정리했습니다.
core2026은 이미지를 게임 서버에서 떼어 전용 이미지 서버(`sam-image.hided.net`)로 옮겼습니다.

| 부분 | core2026 방식 |
| ---- | ------------- |
| 원본 보관 | 별도 Git 저장소 `devsam/image` (약 110MB). `game/`(화면 텍스처 등), `icons/`(초상) |
| 초상 경로 | 이름 기준 `icons/장수/<장수명>.<확장자>`. 시나리오별 묶음은 `icons/걸그룹/` 같은 하위 폴더. 옛 숫자 경로 `icons/1047.jpg`는 호환용 별칭으로 유지 |
| 대응표 | 게임 저장소의 `resources/general-icons.json`(장수 960명: 이름 → 경로, 옛 사진 번호)과 `tools/manage-general-icons.mjs --image-root`가 별칭을 맞추고 파일 바이트까지 검증 |
| 이미지 서버 | `devsam/image` 저장소 안의 `compose.yaml`: 읽기 전용 Nginx(정적 제공) + 내부 Node 서비스. 저장소 루트·`.git`·목록 보기는 노출하지 않음 |
| 갱신 | Gitea push 웹훅(서명 검증, `master`만, fast-forward만)으로 서버의 checkout을 갱신. 웹훅을 놓치면 게임 서버가 `POST /v1/sync`를 HMAC 서명으로 호출 (`pnpm sync:image`) |
| 화면 주소 | `VITE_IMAGE_PUBLIC_URL`(기본 `https://sam-image.hided.net`) 아래 `/game/…`, `/icons/…`. 옛 `/image/…` 주소는 화면에서 새 주소로 바꿔 씀 |
| 사용자 업로드 | 계정 아이콘(50KB)·편집기 첨부(1MB). 게임 서버가 로그인·크기·형식을 확인한 뒤 서버끼리 HMAC 서명(5분 만료, 경로·형식·본문 해시 포함)으로 `PUT /v1/uploads/…`. 파일은 Git이 아닌 별도 디렉터리에 저장, 비밀값은 브라우저로 보내지 않음 |
| 보관 정책 | 계정 아이콘은 영구. 편집기 첨부는 730일 동안 요청이 없으면 후보 → 관리자가 격리 → 30일 뒤 삭제 가능. 관리 화면 `/admin/` |
| 앞단 | Cloudflare 캐시. 이미지 서버의 직접 상대는 같은 호스트의 리버스 프록시 |

### 우리 계획과 다른 점

| | 우리 (D-004, T1-17·T1-19) | core2026 |
| - | ------------------------- | -------- |
| 제공 | jsDelivr가 GitHub 이미지 저장소를 직접 제공 (2026-10-20 확인: 초상 PNG·WebP 200 응답) | 전용 이미지 서버 |
| 초상 키 | 숫자 ID 10001~11000 | 장수 이름 경로 |
| 갱신 | 태그 고정 주소, 서버 작업 없음 | 웹훅 + 대체 동기화 |
| 업로드 | 없음 (MVP 범위 밖) | 서버 간 서명 업로드 |

### 그대로 가져올 수 없는 것

- `devsam/image` 저장소에는 라이선스 표시가 없습니다. 서버 코드와 그림을 옮겨 쓰려면 저작자 허락이 필요합니다. 설계(구조·보안 계약)만 참고합니다.
- `devsam/image`의 초상은 원작 운영자가 모은 것이라 우리 공개 관문(AC-M3-06)의 대상이 되지 못합니다.

### 결정 (D-016)

core2026처럼 우리 서버에 이미지 경로를 둔다. 이미지 저장소를 서버에 받아 읽기 전용으로 제공하고 갱신은 배포 때 고정 커밋으로 맞춘다 (T2-15).
웹훅 자동 갱신과 사용자 업로드는 필요해질 때 core2026의 서명 계약을 참고해 더한다.

## 5. 지난 기록

- 원작 이미지 풀 `icons/<n>.jpg`(2,335장)는 2026-08-17 이력 정리로 삭제되어 해당 URL은 404입니다.
- 도시 아이콘과 아이소메트릭 자산은 2026-10-18에 삭제되었습니다.
