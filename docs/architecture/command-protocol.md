# 명령 프로토콜

> 상태: M1 구현 · 관련 AC: M1-09, M1-14~16
> 참고: core2026 `docs/architecture/action-module-protocol.md`, `docs/developer/domain-and-classes.md`
> 이 문서가 답할 질문: 명령 하나를 어떻게 정의하고 검사하고 실행하고 기록하나?

## 1. 명령 하나가 가진 것

| 항목       | 설명                                                    |
| ---------- | ------------------------------------------------------- |
| key        | 고유 이름 (예: `farm`, `recruit`, `attack`)             |
| 표시 이름  | 화면용 (예: 농지 개간)                                  |
| 대상       | 장수 명령 또는 국가 명령                                |
| 인자       | zod schema (예: 대상 도시, 병종, 수량)                  |
| 사전 검사  | 예턴에 넣을 때 쓰는 조건. 경고만 한다                   |
| 실행 검사  | 실행 순간의 조건. 실패하면 실패 이유를 남긴다           |
| 실행       | 상태 변경 묶음과 로그를 돌려준다. 직접 저장하지 않는다  |

확장 명령은 `commands/ext/registry.ts`의 `extensionCommands`에 따로 등록합니다. 명령과 상태 조각의 관계는 `CommandDef`에 넣지 않고 `extCommandBindings`에 둡니다. 상태가 없는 확장 명령도 빈 `sliceKeys` 행을 하나 둡니다.

확장 상태 조각을 바꾸는 명령은 복제한 상태를 담은 `{ kind: 'world', state }` 효과 하나를 냅니다. `makeSpyCommand`는 복제 함수를 인자로 받으며 운영에서는 `cloneWorld`를 씁니다. 운영 등록 전의 단위 시험은 `intelSlice`와 `spyBinding`을 아는 `cloneWorldWithRegistry`를 주입합니다.

## 2. 실행 흐름

```text
예턴 1칸 꺼냄 ─▶ 인자 파싱 ─▶ 실행 검사 ─┬─ 실패: 실패 로그, 상태 변경 없음
                                         └─ 성공: 실행 ─▶ 상태 변경 묶음 + 로그 + RNG 소비
                                                         ─▶ engine이 한 트랜잭션으로 저장
```

월드별 `createCommandResolver(enabled)`는 없는 key, 꺼진 확장 key(`COMMAND_DISABLED`), 대상, 인자 순서로 검사합니다. 그 뒤 `precheck`는 사전 검사를, `run`은 실행 검사와 실행을 호출합니다. 기본 37개 명령은 늘 켜져 있고 `enabled = null`은 확장을 모두 끕니다. `enabled`에는 확장 key만 받으며 기본 key, 없는 key, 중복, 대상 불일치는 설정 오류로 거부합니다. 프리셋을 `enabled`로 해석하는 정책과 서버·엔진 연결은 T4-03에서 다룹니다.

`runGeneralTurn`의 여섯째 인자와 `runReplayAction`의 넷째 인자로 resolver를 넘길 수 있습니다. 생략하면 기존 `runCommand`를 쓰고 NPC 후보 목록과 RNG 스트림은 유지합니다.

### 응답을 잃은 저장 (INT-31)

`turns.set`, `turns.edit`, `nationTurns.set`, `nationTurns.edit`, `message.send`는 선택 인자 `requestId`(UUID)를 받습니다. 화면은 저장 하나에 번호 하나를 만듭니다. 응답을 받지 못했을 때만 같은 번호와 같은 내용으로 다시 보냅니다. 서버는 장수 행을 잠근 뒤 같은 요청이 이미 적용됐는지 확인합니다. 적용됐으면 다시 쓰지 않고 예턴은 지금의 revision과 칸을, 서신은 이미 보낸 서신을 돌려줍니다. 예턴에서 번호가 같아도 내용이나 revision이 다르면 새 요청입니다. 서신에서 번호가 같고 내용이 다르면 `CONFLICT`입니다.

`notice.nation.set`은 화면이 마지막으로 받은 `revision`을 반드시 받습니다. 그사이 공지가 바뀌었으면 저장하지 않고 `CONFLICT`로 답합니다.

### 기본 방침 (T2-13, 구현 중)

방침 모드의 장수 예턴은 `explicit`으로 직접 칸과 빈칸을 구분합니다. 직접 넣은 명령과 휴식은 그대로 실행합니다. 사람 장수의 `explicit: false`인 빈칸만 기본 방침을 적용합니다. 군주의 국가 명령을 먼저 실행한 상태에서 방침 명령을 고르고 기존 실행 검사와 `turn` RNG로 실행합니다. 실패하면 휴식을 실행하고 이유를 로그에 남깁니다. NPC의 후보와 실행 방식은 그대로입니다.

권농은 `farm`, 중상은 `commerce`, 치안은 `security`를 고릅니다. 수비는 `defence`가 최대이면 `wall`, 훈련은 `train`이 최대이면 `morale`을 고릅니다. 없음은 `rest`입니다. 출병·이동·임관·귀환을 방침 후보에 넣지 않습니다. 14일 초과 미접속은 월드 tick으로 계산하며 직접 칸의 실행을 바꾸지 않습니다.

새 월드는 `policyFromSequence: 0`으로 시작합니다. API는 방침 변경과 로그인 활동을 PENDING 입력으로 넣고 엔진이 리스와 World 잠금 아래 id 순서로 집행합니다. 예턴 저장 성공의 활동 기록은 예턴 저장 트랜잭션에서 함께 갱신합니다. 조회·실패·STALE은 활동으로 기록하지 않습니다.

옛 월드는 기존 휴식 행을 직접 칸으로 보존하고 행이 없는 장수에 빈칸 30개와 전환 표지를 만듭니다. 전환 전 API 칸 쓰기와 방침 변경은 PRECONDITION_FAILED입니다. 정상 엔진은 같은 리스·World 잠금 트랜잭션에서 현재 사람 장수 유무를 읽습니다. 사람이 있으면 사용자가 고른 잠근 `World.clockTick` T를 집행 경계에 넘깁니다. 표지 출처와 칸을 검사한 뒤 표지 APPLIED·F·모든 장수의 기본 방침 `none`과 사람 장수의 활동 기준 T를 함께 저장합니다. NPC의 활동 기준은 null이며 모든 기존 장수의 활동 시각도 null입니다. 이후 실제 로그인·예턴 저장 성공이 활동 기록을 남깁니다. PREOPEN은 시작 뒤 첫 단계까지 기다립니다. 새 소유 legacy fixture의 정상 T 전환 시험은 통과했습니다. 보존 원본은 전환하지 않았으며 운영 기존 월드의 실제 적용과 전체 검증이 남아 있어 기존 월드 배포를 보류합니다.

옛 보관 파일 1·2의 큐 모양과 해시는 유지합니다. 방침 보관 파일 5에는 직접 칸 표시와 방침·활동 지도를 넣고 입력 모양과 전환 경계를 검사합니다. 3·4와 지원하지 않는 조합은 거부합니다. 전환 시점과 남은 검증은 [T2-13 계획](../plans/T2-13.md)에 기록합니다.

사람 장수 전환의 준비 단계에서는 독립 fixture에만 0 또는 잠근 월드 tick을 명시했고 정상 호출은 대기했습니다. 사용자 결정 뒤 정상 호출은 T만 넘깁니다. 집행 경계를 직접 부를 때 인자가 없으면 계속 대기하고 NPC에게 숫자를 넘기면 거부하는 기존 준비 계약은 유지합니다. 보관 파일 5의 읽기는 기존 숫자 범위와 사람 장수·null 짝 검사를 보존합니다. 재생은 기록된 기준값을 쓰며 정상 실행이 0을 고르지는 않습니다.

## 3. core2026에서 줄인 것

- 특기·관직·병종·장비 효과를 겹쳐 계산하는 action module 스택은 MVP에서 만들지 않습니다.
  병종 상성과 기술 보정만 둡니다. 특기·장비는 Phase 2에서 이 문서에 효과 계산 단계를 추가합니다.
- 원작과 RNG 소비 순서를 맞추지 않습니다. 대신 **우리 자신의** RNG 소비 순서는 바꾸지 않습니다
  (재생 테스트 AC-M1-13이 깨지기 때문).
- 첩보는 통솔 경험, 지도 실시간 열람과 월간 감소, 전체 공지를 뺐습니다. 실행 시점 정보를 국가별 기록으로 남기고 대상 국가에 알립니다.
- 접경귀환은 가장 가까운 후보를 도시 번호로 정렬한 뒤 고릅니다. 3칸 안에 아군 보급 도시가 없으면 사전 검사에서 이유를 보여 줍니다.

## 4. 명령 목록

기본 목록과 확장 목록은 분리합니다. T4-02의 운영 `extensionCommands`, `extSlices`, `extCommandBindings`는 빈 배열로 시작합니다. resolver는 기본 등록 순서 뒤에 켠 확장 명령을 확장 등록 순서로 붙입니다.

첩보 정의와 상태 조각은 T4-11에서 만들고 운영 등록은 T4-17에서 합니다.

| key | 표시 이름 | target | category | 인자 |
| --- | --- | --- | --- | --- |
| spy | 첩보 | general | military | cityKey |

PRD [§6.3](../product/prd.md#63-mvp-명령-세트)의 37개입니다. `commands/registry.ts`가 key와 target을 소유합니다. category는 target에서 유도하지 않습니다. 아래 표의 기존 9개 category 필드는 T1-11에서 붙이며 T1-08은 신규 28개 값을 명시합니다. `commands.list`는 general 27개만 노출합니다. nation 10개는 별도 국가 예턴에서 실행합니다.

| key | 표시 이름 | target | category | 인자 |
| --- | --- | --- | --- | --- |
| farm | 농지 개간 | general | domestic | {} |
| commerce | 상업 투자 | general | domestic | {} |
| security | 치안 강화 | general | domestic | {} |
| settle | 정착 장려 | general | domestic | {} |
| goodwill | 주민 선정 | general | domestic | {} |
| defence | 수비 강화 | general | domestic | {} |
| wall | 성벽 보수 | general | domestic | {} |
| research | 기술 연구 | general | domestic | {} |
| rest | 휴식 | general | personal | {} |
| recruit | 모병 | general | military | amount, crewType |
| conscript | 징병 | general | military | amount, crewType |
| train | 훈련 | general | military | {} |
| morale | 사기진작 | general | military | {} |
| attack | 출병 | general | military | cityKey |
| move | 이동 | general | military | cityKey |
| return | 귀환 | general | military | {} |
| dismiss | 소집해제 | general | military | {} |
| join | 임관 | general | strategy | nationId |
| join_random | 무작위 임관 | general | strategy | {} |
| found | 건국 | general | strategy | name, color |
| uprising | 거병 | general | strategy | name, color |
| resign | 하야 | general | strategy | {} |
| invite | 등용 | general | strategy | generalId |
| accept_invite | 등용 수락 | general | strategy | {} |
| heal | 요양 | general | personal | {} |
| trade_rice | 군량매매 | general | personal | amount, buy |
| donate | 헌납 | general | personal | resource, amount |
| nation_rest | 휴식 | nation | nation | {} |
| nation_reward | 포상 | nation | nation | generalId, resource, amount |
| nation_seize | 몰수 | nation | nation | generalId, resource, amount |
| nation_assign | 발령 | nation | nation | generalId, cityKey |
| nation_capital | 천도 | nation | nation | cityKey |
| nation_declare | 선전포고 | nation | nation | nationId |
| nation_peace | 종전 제의 | nation | nation | nationId |
| nation_pact | 불가침 제의 | nation | nation | nationId |
| nation_break_pact | 불가침 파기 제의 | nation | nation | nationId |
| nation_aid | 원조 | nation | nation | nationId, resource, amount |

ID와 amount는 1~1,000,000 정수입니다. resource는 gold 또는 rice이며 buy는 boolean입니다. 국명은 trim 후 1~30자이고 color는 #RRGGBB입니다. 정의한 필드 밖의 인자는 거부합니다. 같은 key를 다른 target에 넣으면 BAD_ARGS입니다.

| 실패 코드 | 조건 |
| --- | --- |
| NO_ACTOR | 실행 장수 없음 |
| NOT_NATION | 소속 국가 없음 |
| NOT_OWN_CITY | 자기 국가 도시 조건 불충족 |
| NO_SUPPLY | 출발·모집·내정 도시 보급 단절 |
| NO_GOLD, NO_RICE | 비용·이전 자원 부족 |
| NO_GOODS | 물류 판에서 도시의 철·목재·말 부족 |
| NO_SCHEME_CARD | 계략 패 판에서 이 명령의 패가 없음 |
| AT_MAX | 능력·도시·병력 상한 |
| BAD_ARGS | 인자 파싱 실패 또는 target 불일치 |
| UNKNOWN_COMMAND | 기본·확장 레지스트리에 없는 key |
| COMMAND_DISABLED | 이 월드에서 꺼진 확장 key |
| NO_CREW | 병력·공격 사기 부족 |
| NOT_RULER | 국가 명령·등용을 비군주가 실행 |
| BAD_TARGET | 대상 국가·도시·장수 조건 불충족 |
| NOT_ADJACENT | 출병·이동 도시가 연결되지 않음 |
| NOT_WAR | 출병·종전 대상과 교전하지 않음 |
| BAD_STATE | 기존 소속·외교·수도·병종과 충돌 |
| NO_POPULATION | 모집할 도시 인구 부족 |
| NO_OFFER | 수락할 유효 등용 제안 없음 |
| NO_UNIT_SET | 모집·교전 병종 리소스 없음 |

실패는 Effect가 없으며 예턴을 소비하고 이유를 기록합니다. `registry.test.ts`는 37개 key와 행동 검사 목록을 대조합니다. 파일을 읽는 검사는 rules의 I/O 금지를 지키도록 `tools/command-coverage.test.ts`에 둡니다. `command-coverage.mjs`는 확장 registry의 실제 참조를 따라 key와 target을 읽고 대응표의 누락·대상 불일치를 검사합니다. 시험은 읽은 순서를 실제 `extensionCommands`와 대조합니다. 도구가 모르는 등록 표현식은 실패하며 미등록 파일의 정의는 목록에 넣지 않습니다. 기본 37개 부분집합 집계와 전체 명령 분모는 분리합니다. 각 key 파일의 성공·실패 검사는 `contracts.ts`의 상태 변화·비용·실패 코드를 실제 실행해 확인합니다.

### 국가 예턴과 M1 처리

`NationTurn`은 국가별 30칸입니다. 턴 시작 시 officerLevel 12인 군주만 국가 1칸을 먼저 실행하고 장수 1칸을 재검사해 실행합니다. 다른 장수는 국가 예턴을 소비하지 않습니다. 빈 국가 칸은 nation_rest입니다. 명령 실패도 한 칸 당기며 장수·국가 효과와 로그·revision·sequence·시계는 기존 리스 펜싱을 유지한 한 트랜잭션에서 저장합니다. 국가 예턴 API는 이 작업에서 만들지 않습니다.

모집은 인구를 병력으로 옮기고 병종 비용을 지불합니다. 징병은 비용 절반과 민심 5 손실을 적용합니다. 훈련·사기는 금 100으로 10 올립니다. 이동은 연결된 자국·빈 도시만 허용하며 재야는 어느 연결 도시나 이동합니다. 귀환은 수도로 즉시 이동합니다. 소집해제는 병력·훈련·사기를 0으로 만들고 자기 도시 인구를 상한까지 돌려줍니다. 임관과 등용 수락은 수도로 이동합니다. 군주는 하야하지 못합니다. 빈 도시의 재야 장수는 금 1,000으로 건국하며 거병에는 병력도 필요합니다. 새 국가 ID는 commandMeta의 증가값으로 정해 멸망한 ID를 재사용하지 않습니다. 등용 제안은 대상 장수별 마지막 한 건만 보관하고 소속 변경·멸망 때 무효화합니다.

요양은 금 100으로 부상 10을 줄입니다. 군량매매는 M1에서 금·쌀 1:1이고 헌납·포상·몰수·원조는 같은 자원을 같은 양만큼 이전합니다. 헌납 수량만큼 공헌을 더합니다. 발령은 자국 장수를 자국 도시로 즉시 옮기며 천도는 보급 표시를 즉시 갱신합니다. 선전포고는 한 달 뒤 교전으로 바뀝니다. NPC 국가는 종전·불가침·원조를 즉시 수락하고 불가침 파기는 거절합니다. 불가침은 12개월입니다. 사람 국가에는 제안만 국가 역사에 기록하며 자원·외교를 바꾸지 않습니다. 사람 간 응답과 조약은 M2에서 만듭니다.

### 교전과 저장

연결된 교전 상대 도시나 빈 도시에 출병합니다. 병력이 있고 훈련·사기가 각각 20 이상인 등장 장수가 병력 내림차순·ID 오름차순으로 수비하고 마지막에 성벽 병종 1000과 싸웁니다. 교전마다 군량을 소비하며 쌀이 0이면 사기가 30 떨어집니다. 한 교전은 최대 10페이즈입니다. 양쪽 피해는 페이즈 시작 상태로 계산해 동시에 적용합니다. 병력이나 사기가 0이면 교전을 끝내고 수비가 남으면 성벽으로 넘어가지 않습니다.

성벽이 0이고 공격 병력·사기가 남으면 점령합니다. 소유권과 공격 장수 위치를 바꾸며 수비는 0, 치안은 절반, 민심은 20 낮춥니다. 마지막 도시를 잃은 국가는 삭제하고 장수 전원을 재야로 바꾸며 국가 예턴·외교·등용 제안을 지웁니다. 현재 수도를 잃고 자국 도시가 남으면 인구가 가장 많은 도시로 즉시 천도합니다. 인구가 같으면 cityKey가 작은 도시를 고릅니다. 국가 예턴 API가 없는 M1에서 수도 함락 뒤에도 반격할 수 있도록 점령과 같은 규칙 결과·트랜잭션에 반영합니다. 추가 비용·국가 예턴·난수 소비는 없으며 국가 역사에 천도 한 줄을 남깁니다. 멸망한 국가는 새 수도를 고르지 않습니다. 보급 표시는 소유권과 수도 변경 직후 갱신하며 새 수도와 자국 도시로 연결된 곳만 보급됩니다. 떨어진 도시는 계속 단절되고 월간 손해는 정산 때만 적용합니다. 자원·병력을 회복하거나 자발적 천도 명령을 바꾸지는 않습니다.

공격 기록은 GeneralLog, 수비 기록은 BattleLog에 둡니다. 수비 장수가 같은 tick에 자기 턴을 실행해도 기존 GeneralLog 유일성을 깨지 않습니다. 국가 역사는 같은 tick의 여러 사건을 events 배열에 덧붙입니다. 멸망은 국가 역사에 남고 다음 월간 연감에는 그 국가가 빠집니다. NationTurn·commandMeta도 생성 기록과 재생 상태 해시에 포함합니다. InputEvent의 기존 turns.set·general.create 계약은 바꾸지 않았습니다.

### 선택형 국가 연구 (T4-07·09·10·53, AC-P2-05·06)

`nation-research-v1`은 `personnel`·`prepared-turns-v1`을 요구한다. 자기 국가 도시의 직책 5~12가 기존 `nationCommands.list`·`nationCommands.precheck`·`nationTurns.get`·`nationTurns.set`을 쓴다. 연구 인자는 모두 엄격한 빈 객체다. 실행 장수와 직책은 기존 세션·직책 예약에서 정한다.

대검병·화시병·산저병은 같은 명령을 12회, 극병·원융노병·상병·화륜차는 24회 실행한다. 준비는 국가·직책별로 같은 명령과 같은 인자를 세며 마지막 실행에만 D-077의 비용·보상을 적용한다. 실패는 진행을 유지하고 다른 국가 명령의 성공은 해당 직책의 진행을 지운다. 직책 담당자 교체와 국가 소멸 뒤의 기록은 보존한다. 조회·예턴 저장은 진행을 바꾸지 않는다.

`World.preparedTurnsState`·`World.nationResearchState`는 기존 월드에서 NULL이다. 새 기능은 형식 3의 원생성에 고정하고 준비·완료·국고·보상·예약 이동을 같은 턴 트랜잭션에 저장한다. 공통 모집 조건은 국가별 완료 기록과 기존 병종 조건을 함께 검사한다. 새 생성 선택 `san10-191-research`는 `expanded-191-v6`를 사용한다.

## T1-05 명령 정의와 결과

### 선택형 장비 월드 (T4-22·23·24, AC-P2-12)

`equipment-v1`은 `five-stats`·`campaign-v1`·`logistics-v1`을 요구하며 원생성에 명시한 카탈로그와 빈 장착 상태로 시작한다. `equipment_trade`는 기존 개인 예턴30칸에 저장하고 사전 검사·실행·기록·재생을 따른다. 자기 국가의 보급 도시에서 개인 명령 한 차례로 매매하며 금·재료·장착·경험을 같은 트랜잭션에 저장한다. API의 장비 조회는 상태를 바꾸지 않는다.

장비 보너스는 계산할 때 기본 능력치에 더한다. D-070에 따라 합산값은100을 넘을 수 있으며 저장된 기본 능력치의0~100 검증은 유지한다. 사람 계승의 같은 칸 충돌은 판매 후 다시 진행하도록 거부한다. NPC 계승은 후계자의 겹치는 장비를 유지하고 부모의 장비를 정리한다. 기능이 꺼진 월드에는 장착 상태나 보너스를 추가하지 않는다.

새 확장 선택 `expanded-191-v3`는 장비·전투 상성을 포함한15기능·다섯 설정을 원생성에 고정한다. 저장 형식은 2이고 v2의 설정에 `battle-affinity-v2`만 더한다. 가문 설정2는 매월 출산 추첨과 같은 해의 누적 출생 상한을 적용한다. 기존 v1·v2 프로필·가문 설정1의 연 출산과 재생 해시는 보존하며 초기화는 저장된 형식과 설정을 복사한다. 화면의 현재 매매 불가 사유는 미래 예턴 예약을 막지 않고 실제 실행 조건은 해당 턴에서 다시 검사한다.

아래 T1-05 설명은 기존 월드의 기본 명령 계약이다.

`commands/types.ts`의 CommandDef는 key·표시 이름·대상·zod 인자·precheck·check·execute를 가집니다. `runCommand()`가 입력과 실행 조건을 검사한 뒤 Effect와 로그를 반환하며 `applyEffects()`가 원본을 변경하지 않고 복사본에 적용합니다.

실패 코드: NO_ACTOR, NOT_NATION, NOT_OWN_CITY, NO_SUPPLY, NO_GOLD, AT_MAX, BAD_ARGS, UNKNOWN_COMMAND. 실패에는 설명이 있고 Effect가 없습니다.

내정은 능력치×민심×난수 점수에 치명·전선 보정을 적용합니다. 정착 장려는 인구에 round(점수×10), 주민 선정은 민심에 점수÷10(소수 유지)을 더하며 각각 금 200을 씁니다. 나머지 6종은 round(점수)를 더하고 금 100을 씁니다. 경험·공헌은 도시값의 단위 배율을 적용하기 전 점수로 계산합니다. RNG 순서는 점수 → 치명 판정 → 치명일 때만 배율입니다. 원작의 특기·장비·능력치별 치명 보정은 제외했습니다. 휴식은 비용 없이 부상을 1 회복합니다.
