# 데이터 모델

> 2026-10-27 D-037·038 우선. 현재 제작은 [동결 통합판 v0.1](../plans/integration-release.md)과 [5능력치](./five-stats.md)를 따른다. 아래 이전 M1~M3 설계·코드 상태는 이력/기존 판의 설명이며 새 판은 통솔·무력·지력·정치·매력을 쓴다.

> 상태: 확정 v0.2 (2026-10-20, D-011)
> 코드가 생기면 Prisma schema(`packages/db/prisma/schema.prisma`)가 기준이 되고 이 문서는 개요만 남깁니다.

## 원칙

- **모든 게임 데이터에 `worldId`가 있다.** 다중 월드를 처음부터 지원하기 위해서입니다. 한 DB, 한 schema에서
  `worldId`로 나눕니다. core2026은 profile마다 schema를 나누지만 1인 운영에서는 하나가 단순합니다.
- **게임 상태는 엔진만 바꾼다.** API는 예턴(`GeneralTurn`, `NationTurn`)과 요청 기록(`InputEvent`)만 씁니다.
- **게임 시간은 tick으로 저장한다.** 날짜 문자열은 화면용입니다. 자세한 규칙은 [게임 시계](../architecture/game-clock.md)에 있습니다.
- **나중 기능은 자리만 둔다.** Phase 2 테이블은 이름만 정해 두고 만들지 않습니다.

## 관계도

지도 판의 고정 그림은 `GameResource`와 1:1인 `MapBackground`에 별도로 저장한다. 게시된 MAP의 내용 해시와 이미지 해시·크기·커밋을 연결하며 기존 게시 내용과 게임 재생 상태는 바꾸지 않는다(AC-P2-28, [T4-89](../plans/T4-89.md)).

```text
 계정 영역 (월드와 무관)                 월드 영역 (모두 worldId를 가짐)
 ────────────────────────               ─────────────────────────────────────────────

 User ─1:N─ Session                     World ─1:1─ EngineLease
  │  ─1:N─ LoginRecord                    │  ─1:N─ InputEvent
  │  ─1:N─ ConsentRecord                  │
  │  ─1:N─ Sanction                       ├─1:N─ Nation ─1:N─ City
  │                                       │        │  ─1:N─ NationTurn (직책별 12칸)
  └─1:N─────────────────────────────────▶ ├─1:N─ General ─N:1─ City (현재 위치)
        (월드마다 0~1명, NPC는 User 없음)  │        │  ─N:1─ Nation (재야면 없음)
                                          │        └─1:30─ GeneralTurn
 AuditLog (운영자 조치)                    ├─1:N─ Diplomacy (국가 쌍)
                                          ├─1:N─ DiplomacyProposal
                                          ├─1:N─ Message
                                          ├─1:N─ GeneralLog, NationHistory
                                          ├─1:N─ YearbookSnapshot (달마다)
                                          └─1:1─ WorldResult (기수 결과)
```

## 계정 영역

탈퇴 API·DB 후보는 승인된 현재 개인정보 보존 정책이 있을 때만 User를 WITHDRAWN으로 바꾸고 이메일을 `withdrawn+<UUID>@invalid`로 치환하며 무작위 비밀번호 해시·인증 일시 제거·모든 Session/AccountToken/LoginRecord 삭제를 한 트랜잭션에서 처리한다. 기본 정책 상수는 null로 운영 연결을 막는다. ConsentRecord·Sanction·AuditLog와 General·예약·게임 원장 보존안의 사용자 승인은 남아 있다. 알림 대상과 발송 대기열도 같은 User 잠금 트랜잭션에서 삭제한다. UUID 묘비를 영구 익명 처리로 부르지 않는다. 검증 범위와 남은 관문은 [T3-02](../plans/T3-02.md)에 기록한다.

| 테이블                 | 주요 필드                                                                                                                                           | 관문                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `User`                 | id, email(고유), passwordHash, emailVerifiedAt, role(USER·ADMIN), status(ACTIVE·SANCTIONED·WITHDRAWN), createdAt                                    | M1                   |
| `ResourceEditorGrant`  | userId(기본키·User 외래키), createdAt. 관리자 역할과 별도이며 관리자 역할 회수 시 함께 회수 | P2-27 권한 구현 중 |
| `Session`              | id(토큰 해시), userId, expiresAt, createdAt                                                                                                         | M1                   |
| `LoginRecord`          | id(BigInt), userId, at, success, ipHash, deviceHash(nullable), hashKeyVersion                                                                       | M3 조사 기록 구현 중 |
| `ConsentRecord`        | userId, docType(약관·개인정보), version, agreedAt                                                                                                   | M3                   |
| `LegalDocumentVersion` | docType·version 복합키, effectiveAt, bodySha256. 발행한 본문·시행일은 같은 판에서 바꾸지 않음                                                       | M3                   |
| `Sanction`             | id, userId, worldId(없으면 전체), reason, expiresAt, createdBy, createdAt, liftedAt, liftedBy, liftReason. 대상 User·World 이력은 NoAction으로 보존 | M3 제재 묶음 검증 중 |
| `AuditLog`             | id, at, actorKind, actorUserId, action, targetType, targetId, worldId, reason, payload, inputEventId. DB에서 수정·삭제·비우기 거부                  | M3 첫 묶음 구현 중   |
| `Notice`               | id, scope, worldId, title, body, pinned, publishedAt, hiddenAt, revision. 기존 제목 없는 WORLD 공지 보존, 숨김은 공개 조회에서 제외                 | M3 공지 API 검증 중  |
| `AdminNoticeRequest`   | (actorUserId, idempotencyKey) PK, requestHash, noticeId, revision, hidden, createdAt. 같은 요청 결과만 보관하며 원문 본문은 중복 저장하지 않음      | M3 공지 API 검증 중  |

`LoginRecord`는 전체 IP와 무작위 기기 쿠키를 HMAC-SHA256 hex 64자로만 저장한다. 가입·로그인 성공과 현재 ACTIVE 계정의 로그인 실패를 기록하며 탈퇴한 계정의 새 기록은 User 공유 잠금 아래 다시 확인해 막는다. 성공 기록은 세션과 같은 트랜잭션이다. 운영 키가 있어도 공개 정책이 미확정이면 수집하지 않는다. 실제 PostgreSQL·동시성·브라우저 인수와 독립 리뷰는 남아 있다. 조회의 최대 90일 범위는 보존 정책 승인이 아니며 자동 삭제 작업을 추가하지 않는다.

## 월드 운영 영역

ADMIN-RESET-D 후보는 원본 월드가 이미 있으므로 기존 InputEvent의 월드·사용자·중복 방지 키를 그대로 쓴다. `admin.world.reset` payload에 원본 UUID·확인한 이름/revision/사유·선택 시드 정규형과 서버가 최초 확정한 새 월드 UUID·실제 시드를 둔다. API는 PENDING과 요청 감사만 저장한다. 엔진 후보는 원본 게임·사람·30칸을 보존한 ENDED와 별도 PREOPEN·엄격 APPLIED 매핑·감사를 같은 TX에 저장한다. 결과는 양쪽 UUID·새 시드·초기/자원/설정 해시·5종 게시 자원·원 설정을 결속한다. 출처는 생성 요청 또는 이전 초기화의 정확한 매핑으로 검증하며 둘 다 없는 경우에만 기존 CLI 경로를 쓴다. 새 요청 표·migration과 사람 자동 이전은 추가하지 않는다. 실제 인수·독립 리뷰·보호 병합과 전체 AC 완료는 남아 있다.

생성 후보의 `WorldCreateRequest`는 월드가 생기기 전의 계정별 요청 원장이다. `requestedBy·idempotencyKey`와 계획한 월드 UUID가 각각 고유하며 입력 정규형·해시·실제 시드·게시 자원 해시와 초기 상태 해시를 고정한다. PENDING은 결과 월드가 없고 DONE은 계획한 UUID의 월드와 해석 자료가 있으며 FAILED는 정해진 거절 코드만 남긴다. 확정한 요청·자원과 종료 결과의 수정은 DB 트리거가 거부한다. 행위자·완료 월드의 FK는 NoAction으로 이력을 보존한다. API는 요청과 접수 감사만 쓰며 실제 월드·DONE·적용 감사는 엔진의 한30초 트랜잭션에서 확정한다. 실제 인수와 보호 병합 전인 ADMIN-CREATE-B 후보이며 전체 AC 완료를 뜻하지 않는다.

| 테이블        | 주요 필드                                                                                                                                                                                                                                                                                                                                                                                | 관문 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `World`       | id, name, scenarioKey, mapKey, unitSetKey, startYear, endYear(기본값 없는 nullable), status(PREOPEN·RUNNING·PAUSED·ENDED), clockMode(REALTIME·ACCELERATED, 기본 REALTIME), turnTermMinutes, seed, clockTick, clockAnchorAt, clockRevision, startedAt, endedAt, initialStateHash, replayOrigin, replayFormat(기본 1), ruleFeatures(기본 빈 배열), outcomeFromSequence, statRules, unitSet | M1   |
| `EngineLease` | worldId(PK), ownerId, fencingToken, expiresAt                                                                                                                                                                                                                                                                                                                                            | M1   |
| `InputEvent`  | id, worldId, userId, generalId, kind, payload, idempotencyKey(월드·계정 안에서 고유), status(PENDING·APPLIED·REJECTED), sequence, tick(nullable), result, createdAt                                                                                                                                                                                                                      | M1   |

`World.replayOrigin`이 정본이며 `replayFormat`·`ruleFeatures`는 읽기용 사본입니다. 기존 행은 형식 1·빈 목록이고 새 생성은 형식 3을 명시합니다. 생성 뒤 사본을 바꾸지 않으며 엔진 시작 때 원본과 대조합니다. 기능 목록은 생성 기록에서 비지 않은 오름차순 배열이고 기능이 없으면 키를 생략합니다. DB 사본은 빈 배열을 허용합니다. 모르는 기능·의존 누락·충돌 조합은 생성과 재생 전에 거부합니다.

AC-INT-06의 `World.campaignState`는 관계·제안·NPC 서약 시도와 부곡을 담는 형식1 JSON 상태입니다. `campaign-v1`의 새 월드에만 사용하고 기존 월드는 NULL로 보존합니다. 부곡에 병력·병종·훈련·사기와 소유자/실제 지휘관을 저장하며 군량·위치·사람 예약을 복제하지 않습니다. 이 기능의 General.crew는0이어야 합니다. 같은 World 잠금·리스 펜싱 트랜잭션에서 이전 JSON을 대조해 저장하며 관계/API·기존 군사 명령·재생 어댑터를 마치기 전에는 기능을 등록하지 않습니다.

`InputEvent.tick`은 형식 3 대기 입력의 처리 tick이고 즉시 입력은 null입니다. PENDING이면 tick이 null이어야 한다는 DB CHECK가 있습니다. 기존 행은 null로 남고 archive 1·2 수출에는 tick 키를 넣지 않습니다. 변경 migration은 `20261024000000_replay_features`입니다.

## 게임 상태 영역

| 테이블              | 주요 필드                                                                                                                                                                                                                                                                                                                                           | 관문 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `Nation`            | (worldId, id) PK, name, color, capitalCityKey, gold, rice, description, philosophy, tech, level, isNpc. taxRate·payRate·notice·foundedTick·destroyedTick는 후속 작업                                                                                                                                                                                | M1   |
| `City`              | (worldId, cityKey) PK, name, nationId, population·Max, agriculture·Max, commerce·Max, security·Max, defence·Max, wall·Max, trust(민심), supplied                                                                                                                                                                                                    | M1   |
| `General`           | (worldId, id) PK, userId(NPC면 없음), name, portraitId, nationId, cityKey, officerLevel, leadership, strength, intel, affinity, birthYear, deathYear, activeFromYear, personality, special, gold, rice, crew, crewType, train, atmos, experience, dedication, age, injury, nextTurnTick, turnRevision. defenceMode·npcKind·lastActiveAt는 후속 작업 | M1   |
| `GeneralTurn`       | (worldId, generalId, slot 0~29) PK, commandKey, args. slot 범위는 DB CHECK로 제한                                                                                                                                                                                                                                                                   | M1   |
| `NationTurn`        | (nationId, officerLevel, slot 0~11) PK, commandKey, args                                                                                                                                                                                                                                                                                            | M1   |
| `Diplomacy`         | (worldId, nationA, nationB) PK (A < B), state(NEUTRAL·DECLARED·WAR·NON_AGGRESSION), untilTick, treatyId                                                                                                                                                                                                                                             | M1   |
| `DiplomacyProposal` | id, worldId, fromNationId, toNationId, kind, terms, status, expiresTick                                                                                                                                                                                                                                                                             | M2   |
| `Message`           | id, worldId, scope(PRIVATE·NATION·DIPLOMACY·WORLD), fromGeneralId, toGeneralId, toNationId, body, createdAt, readAt                                                                                                                                                                                                                                 | M2   |

## 기록 영역

| 테이블             | 주요 필드                                                                                                                                                                                                                            | 관문    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `GeneralLog`       | id(BigInt), worldId, generalId, tick, commandKey, kind, text, createdAt. (worldId, generalId, tick) 고유                                                                                                                             | M1      |
| `NationHistory`    | id, worldId, nationId(없으면 월드 정세), tick, text                                                                                                                                                                                  | M1      |
| `YearbookSnapshot` | (worldId, tick) PK, data(국가별 국력, 도시별 소유 국가, 장수 수)                                                                                                                                                                     | M1      |
| `RemovedNation`    | (worldId, nationId) PK, name, color, removedSequence, removedTick. 국가 행을 지우는 엔진 트랜잭션이 지우기 직전에 만든다. API로 내지 않는다 (T4-56 (가), D-027)                                                                      | Phase 2 |
| `YearbookNation`   | (worldId, tick, nationId) PK이며 (worldId, tick)은 `YearbookSnapshot` FK, name, color. 월간 정산이 스냅샷과 같은 트랜잭션에서 그 프레임 국가마다 만든다. 공개 메타데이터만 두고 국가의 비공개 상태는 두지 않는다 (T4-56 (가), D-027) | Phase 2 |
| `WorldResult`      | worldId(PK이자 World FK), reason(UNIFIED·END_YEAR), winnerNationId·winnerName·winnerColor(nullable 종료 시점 사본), endedYear, endedMonth, endedTick, endedSequence, remainingNations, finalStateHash, endedAt(DB 시각)              | M1      |

`YearbookSnapshot.data`에 도시별 소유 국가를 꼭 넣습니다. 천하 타임랩스(D4)가 이것만으로 재생합니다.

`WorldResult`는 결정 사건과 같은 트랜잭션에서 한 번만 생성합니다. `outcomeFromSequence`는 새 월드에서 0이며 기존 월드는 migration 직전 `actionSequence`로 채웁니다. 종료 재생은 그 번호 이후의 게임 사건만 판정합니다. 저장된 초기·월간 해시와 origin v1은 바꾸지 않습니다. archive v2의 설정·종료 정보는 네 키 `ReplayState` 밖에 둡니다. 종료 뒤 닫힌 생성 요청은 `afterEnd`에 REJECTED로만 남고 최종 해시를 바꾸지 않습니다.

## 차별화 기능 자리 (D-010 선택분)

| 테이블                       | 쓰는 기능                     | 주요 필드                                                                           | 관문 |
| ---------------------------- | ----------------------------- | ----------------------------------------------------------------------------------- | ---- |
| `Treaty`                     | D1 조약서 외교, D16 교역      | id, worldId, nations, clauses(교역 허용 포함), status, startTick, endTick, brokenBy | M2   |
| `NationTrust`                | D1 신의 기록                  | worldId, nationId, brokenTreaties, lastBrokenTick                                   | M2   |
| `Operation`                  | D2 국가 작전판                | id, worldId, nationId, targetCityKey, targetTick, members, status                   | M2   |
| `AssignmentOffer`            | D11 발령 응답                 | id, worldId, generalId, fromNationId, targetCityKey, status, expiresTick            | M2   |
| `General.defaultPolicy`      | D12 기본 방침                 | 필드 하나: 방침 key                                                                 | M2   |
| `NotificationTarget`         | D6 턴 알림                    | 사용자당 디스코드 대상 하나. id, userId, kind(DISCORD), endpoint, last4, events, status, disabledReason, verifiedAt. 주소는 서버 안에서만 쓰며 API는 끝 4자리만 낸다. `User.notificationGeneration`은 해제 뒤에도 유지한다 | M2   |
| `NotificationOutbox`         | D6 턴 알림                    | worldId, userId, event, 공개 payload, 고유 dedupeKey, status, attempts, nextAttemptAt, claimId, claimedAt, targetId, generation, resultCode. 주소를 복제하지 않는다. User·World 삭제에 함께 지워지며 상태 해시·RNG에 넣지 않는다 | M2   |
| `NotificationDispatchGate`   | D6 턴 알림                    | 고정 id(discord), blockedUntil. 관측한 429의 공통 발송 기한을 재시작 뒤에도 지킨다. 비밀·사용자 식별자는 저장하지 않는다 | M2   |
| `OfficeEffect` (리소스 파일) | D17 관직 주재 효과            | 관직별 도시 보정 표. DB가 아닌 `resources/`                                         | M3   |
| `ReputationEvent`            | D10 월단평                    | worldId, generalId, year, month, kind, score, tick, 당시 공개 이름·소속·전투 도시. 장수·연월·종류별 고유 키 | M3   |
| `MonthlyReview`              | D10 월단평                    | (worldId, year, month) PK, (worldId, tick) 고유 키, entries, headline                | M3   |
| (없음)                       | D3 군사 조언, D15 역할별 입장 | 기존 데이터와 NPC AI만 사용                                                         | M3   |
| `GeneralRelation`            | D7 (Phase 2)                  | worldId, generalA, generalB, kind                                                   | —    |

월단평 두 표는 형식 3에서 `reputation-v1`을 선택한 새 월드에만 기록한다. 장수·국가에는 외래 키를 걸지 않으며 당시 공개 스냅샷을 보존한다. 월드 삭제에는 함께 지워진다. 전체 과거 원장은 재생 해시에 들어가고 최신 24개월 제한은 조회에만 적용한다. 사건은 같은 턴 트랜잭션에서 처음 적용된 값을 남기며 월 정산의 중복 저장은 트랜잭션 오류다. [T3-07](../plans/T3-07.md)의 형식 3 계약을 따른다.

## 게시 자원과 남는 파일 자원

| 리소스   | 출처                               | 내용                                                        |
| -------- | ---------------------------------- | ----------------------------------------------------------- |
| 지도     | core2026 `map_che.json`            | 도시 94개: id, 이름, 등급, 지역, 좌표, 연결, 초기값, 최대치 |
| 시나리오 | core2026 `scenario_1030.json` 등   | 시작 연도, 국가, 장수, 외교, 도시 소유                      |
| 병종     | core2026 `unitset_basic.json` 참고 | 보병·궁병·기병·성벽과 상성                                  |
| 프리셋   | 새로 작성                          | 턴 간격, 명령 세트, NPC 설정 (D5)                           |

지도·시나리오·병종·능력치 규칙·초상 대응표는 `GameResource`의 종류·이름·판으로 읽습니다. 내장 다섯 1판의 정본은 `packages/db/sql/resources-init.sql`이며 원본 JSON은 삭제했습니다. 전체 내용·해시·출처를 보존하며 같은 키의 게시 판은 바꾸지 못합니다. 프리셋·확장 설정·성별 원장과 추가 자원 파일은 `resources/`에 남습니다. core2026의 출처(MIT, © 2025 devsam)는 게시 content·source와 `resources/NOTICE.md`에 보존합니다.

## 자원 카탈로그 초안 (T4-78 A2, AC-P2-27)

`GameResource`는 월드를 만들 때 고르는 공용 자원 판이다. 초안의 `revision`은 0에서 시작하며 저장마다 정확히 1 오른다. 저장자는 기대 revision과 `DRAFT` 상태가 맞는 행만 수정한다. 같은 revision의 저장이 겹치면 한 요청만 행을 바꾼다.

`updatedBy`·`updatedAt`·`publishedBy`는 nullable 운영 메타데이터이며 내장 게시 판에서는 null이다. 게시 전환은 저장된 revision·내용·해시를 유지하고 게시 시각과 게시자를 남긴다. 게시 판의 수정·삭제는 DB에서 거부한다. 초안의 식별자·종류·이름·판 번호·생성자·생성 시각·출처도 바꾸지 못한다. 폐기 정책을 정하기 전에는 초안 삭제를 거부한다.

이 저장 계층은 초안 수 제한이나 편집 권한, 사용자 관계를 추가하지 않는다. 복제·저장·게시 API와 감사는 [T4-78](../plans/T4-78.md)의 후속 단계에서 연결한다. 운영 화면과 새 판의 월드 선택은 AC-P2-27의 남은 범위다.

## 토너먼트, 베팅, 경매 (INT-32)

`World.contestState`는 열려 있는 대회, 국가 베팅, 경매와 걸린 금, 쌀, 유산 포인트를 담는 JSON이다. 형식 3 월드에만 있고 이 기능 앞에 만든 월드는 null이다. 상태 해시와 재생에 들어간다.

`ContestRecord`는 끝난 대회, 베팅, 경매의 기록이고 `TournamentStanding`은 종목별 순위 점수와 승, 무, 패다. 점수는 0보다 작을 수 있다. 둘 다 월드를 지우면 함께 지워진다.

국가 베팅과 대회 상의 유산 포인트는 `HeritageEntry`에 `BET_STAKE`, `BET_PAYOUT`, `BET_REFUND`, `TOURNAMENT`로 적는다. 대회 소식은 `PublicNationEvent`에 `tournament`, `betting`, `auction`으로 적는다. 이 migration은 월 정산이 이미 쓰던 `disaster`, `boom`도 같은 검사에 넣었다.

## 정할 것

- tick 단위: core2026처럼 1턴을 큰 정수(36,000,000 tick)로 둘지, 더 단순하게 갈지. M1 엔진 작업 첫날 정합니다.
- `officerLevel`은 원작 숫자 0~12를 보존합니다 (T1-03). 0 재야, 1 장수, 5~10 수뇌, 11 참모, 12 군주입니다.
