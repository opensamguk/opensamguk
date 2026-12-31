# INT-32 빠진 기능 모두 넣기

> AC-INT-32-1 ~ AC-INT-32-10 · 사용자 직접 요청 2026-12-25
> 결정: [D-111, D-113, D-121, D-128](../product/decisions.md) · 앞선 작업: [INT-31](./INT-31.md) · 대조 근거: [INT-26 대조표](./INT-26-parity.md)
> 상태: 구현 중

## 사용자 요청 (2026-12-25)

"이번에 같이 전체 다 만들어." 토너먼트, 베팅, 경매와 원작보다 빠진 기능을 모두 만든다.

"전체 기능을 어떻게 만들지는 devsam의 사례를 따라." 규칙과 흐름, 수치, 시험 항목은 core2026을 기준으로 삼고 갈래마다 원작 파일과 우리 파일을 맞댄 표를 낸다.

## 완료 조건

| 번호 | 조건 | 확인 |
| --- | --- | --- |
| AC-INT-32-1 | 원작 기본 명령 70개가 모두 등록되어 있다. | 원작 명령표와 대조하는 시험 |
| AC-INT-32-2 | 토너먼트에 참가하고 대진과 경기를 보고 상을 받는다. 경기를 재생해도 결과가 같다. | 규칙 시험, 재생 시험, E2E |
| AC-INT-32-3 | 토너먼트에는 게임 금을, 국가 순위에는 유산 포인트를 걸고 배당을 받는다. 두 베팅 모두 걸린 재화와 기본 배당 재원, 배당, 환불의 합이 맞는다. | 규칙 시험, 통합 시험, E2E |
| AC-INT-32-4 | 자원과 유니크 장비를 경매에 올리고 입찰한다. 차감, 낙찰, 환불이 한 트랜잭션에 저장된다. | 통합 시험, E2E |
| AC-INT-32-5 | 통합 PR의 기능 27묶음이 지금 main의 규칙 위에서 돈다. 새 월드에 모두 켜진다. | `pnpm check`, 통합 시험, 12개월 재생 |
| AC-INT-32-6 | 아래 "어디에도 없던 기능"이 규칙, 서버, 화면까지 이어진다. | 기능마다 규칙 시험, 화면 확인 |
| AC-INT-32-7 | 후삼국지11에서 맞춘 인물 관계 1,195쌍이 새 월드에 이어지고 임관과 혼인에 쓰인다. | 규칙 시험 |
| AC-INT-32-8 | 역사와 연의의 명품 50종이 유니크 장비에 들어가고 시작 해에 지닌 사람이 있으면 장착한 채 시작한다. | 규칙 시험 |
| AC-INT-32-9 | 새 특기 10개가 새 월드의 성장과 초기화에서만 나오고 효과가 적용된다. | 규칙 시험, 균형 모의실행 |
| AC-INT-32-10 | 역사 사건이 조건이 맞을 때만 일어나 소식, 연감, 개인 기록에 남는다. 사람이 맡은 장수와 나라는 옮기지 않는다. 재생해도 결과가 같다. | 규칙 시험, 통합 시험 |

## 갈래

| 갈래 | 자리 | 하는 일 | 시작 조건 |
| --- | --- | --- | --- |
| 통합 | `codex/int32-parity` | 통합 PR https://github.com/opensamguk/opensamguk/pull/673 을 지금 main에 합치고 기능 선택을 걷어 낸다. 숙련전환과 집합이 여기 들어 있다. 부대 탈퇴 지시를 더한다. | 바로 |
| 겨루기 | `codex/int32-contest` | 토너먼트, 토너먼트 베팅과 국가 베팅, 자원 경매 | 바로 |
| 나라와 사람 | 통합 결과 위 | 아래 1~8 | 통합과 INT-31 갈래를 합친 뒤 |
| 사건과 계정 | 통합 결과 위 | 아래 9~16, 유니크 경매 | 통합과 INT-31 갈래를 합친 뒤 |
| 화면 | `claude/cool-nightingale-0ca0be` | 새 기능의 화면과 E2E | API가 정해지는 대로 |

갈래가 끝나면 INT-31의 전쟁, 저장, 명령, 여섯 국면을 먼저 합치고 그다음에 통합, 겨루기 차례로 합친다.

## 어디에도 없던 기능

1. NPC 국가의 장수 배치와 불가침 제의
2. NPC 국가의 세율, 지급률, 수뇌 임명
3. 다른 나라 장수 등용
4. 거병과 건국 나누기: 거병한 방랑군이 사람을 모아 건국한다
5. 한도를 넘긴 내정의 1/4 반영과 반년마다 1% 감소
6. 추방, 하야 불이익, 전에 있던 나라를 피하는 무작위 임관
7. 군주 업무 자동 위임
8. 천도의 준비 턴과 거리 비용
9. 시나리오 사건: NPC 국가 등장, NPC 대량 등장, NPC 부대장
10. 통일 뒤 이민족 소환
11. 설문
12. 전콘 올리기
13. 휴가, 가오픈 중 장수 삭제와 사전 거병과 즉시 귀환
14. 장수 후보에서 고르기와 다시 뽑기
15. 장비 버리기, 유산으로 유니크 사기, 장수 주인 확인
16. 지난 플레이 기록, 게시판 그림, 웹 푸시, 사용자 월드 신청

원작 기본 프로필에 없는 명령 8종(전투태세, 맹훈련, 모반시도, 무작위건국, cr_건국, NPC능동, 무작위수도이전, 인구이동)은 원작 기본 서버에서도 쓰지 않아 넣지 않는다.

## 전투의 남은 차이 구현 기록

원작 `packages/logic/src/war/triggers`와 `actionModules/traits/war`를 기준으로 채웠다.

| 원작 | 우리 | 내용 |
| --- | --- | --- |
| `che_무쌍.ts` | `packages/rules/src/general/combatSpecialty.ts`의 `combatSpecialty` | 승리 수를 5로 나눈 값의 로그 2에 따라 피해가 1/20, 받는 피해가 1/50씩 바뀐다. 10승이면 피해 5%, 40승이면 15%가 더 는다. |
| `rank_killnum` | 장수 상태의 `battleWins` | 순위에만 쓰던 승리 수를 규칙 상태에도 둔다. 이기지 못한 장수에는 칸이 없다. |
| `che_저격.ts` | `packages/rules/src/tactical/traits.ts` | 전장에서도 처음 맞붙는 상대마다 한 번 저격한다. 부상은 정산 때 장수에게 남는다. |
| `che_의술.ts` | 같은 파일 | 전장에서 치료하면 전투 전의 부상까지 낫는다. |
| `che_약탈.ts` | 같은 파일의 `settleBattleItems` | 약탈 도구를 지닌 장수는 맞붙은 상대마다 한 번 금과 쌀을 빼앗는다. 정산 때 처리한다. |
| `items` | `packages/rules/src/equipment/battle.ts` | 명마, 서적, 무기의 전투 효과와 사기, 훈련 도구를 전장에도 쓴다. 싸우지 않은 전투에서는 도구를 쓰지 않는다. |

원작과 다른 점: 전장의 사기는 군 전체가 함께 쓰므로 저격으로 오르는 사기는 그 교전에만 적용한다. 전장은 한 상대와 여러 번 맞붙으므로 전투 뒤 부상 판정(5%)도 상대마다 처음 한 번만 한다. 확인은 `packages/rules/src/tactical/items.test.ts`에 있다.

창극병은 D-056에서 귀병 자리를 이었는데 필살 확률은 옛 귀병처럼 지력으로 셈하고 있었다. 책략 계수가 있는 병종만 지력을 쓰고 창극병은 무력을 쓴다. 순위 칸과 특기 설명의 '귀병'도 '창극병'으로 고쳤다. 특기 이름 `귀병`은 장수 자료에 저장된 값이라 그대로 둔다.

## 나라와 사람 구현 기록

위 목록의 1~8과 해마다 오르는 개발비다. 원작은 core2026 `81e101f`이고 경로는 원작 저장소 기준이다. 새 migration은 없다. 새 상태는 `World.nationStrategyState`의 기본 명령 원장에 선택 항목으로 넣었다.

| 기능 | 원작 | 우리 |
| --- | --- | --- |
| 1. NPC 내정 발령 | `app/game-engine/src/turn/ai/generalAi/nation/assignments/npcAssignments.ts` | `packages/rules/src/npc/assignments.ts` |
| 1. NPC 불가침 제의 | `app/game-engine/src/turn/ai/generalAi/nation/diplomacy.ts`, `packages/logic/src/diplomacy/instantResponse.ts`, `app/game-api/src/messages/diplomaticResponse.ts` | `packages/rules/src/npc/pact.ts`, `packages/rules/src/diplomacy/treaty.ts`, `apps/engine/src/treatyInput.ts` |
| 2. 수뇌 임명, 세율과 지급률 | `app/game-engine/src/turn/npcTaxHandler.ts`, `app/game-engine/src/turn/ai/generalAi/core.ts` | `packages/rules/src/npc/affairs.ts` |
| 3. 다른 나라 장수 등용 | `packages/logic/src/actions/turn/general/che_등용.ts`, `che_등용수락.ts` | `packages/rules/src/commands/personnel.ts`, `packages/rules/src/personnel/departure.ts` |
| 4. 거병과 건국 | `packages/logic/src/actions/turn/general/che_거병.ts`, `che_건국.ts`, `app/game-engine/src/turn/ai/generalAi/general/politicsActions.ts` | `packages/rules/src/nationLifecycle/founding.ts`, `packages/rules/src/npc/founding.ts` |
| 5. 반년마다 1% 감소 | `app/game-engine/src/turn/monthlySemiAnnualAction.ts` | `packages/rules/src/monthly/halfYear.ts` |
| 6. 추방 | `app/game-engine/src/turn/worldCommandHandler.ts`의 `handleKick` | `packages/rules/src/personnel/expulsion.ts`, `apps/web/src/personnel/ExpelButton.tsx` |
| 6. 하야 불이익, 무작위 임관 | `packages/logic/src/actions/turn/general/che_하야.ts`, `che_랜덤임관.ts` | `packages/rules/src/personnel/departure.ts`, `packages/rules/src/personnel/joining.ts` |
| 7. 군주 업무 자동 위임 | `app/game-engine/src/turn/ai/policies.ts`, `app/game-frontend/src/views/MyPageView.vue` | `packages/rules/src/npc/delegation.ts`, `apps/web/src/main/NationDelegation.tsx` |
| 8. 천도 | `packages/logic/src/actions/turn/nation/che_천도.ts`, `app/game-engine/src/turn/ai/generalAi/nation/capital.ts` | `packages/rules/src/commands/capital.ts` |
| 개발비 | `app/game-engine/src/turn/monthlyBoundaryPreHandler.ts` | `packages/rules/src/commands/developmentCost.ts` |

- 개발비는 (경과 연수 + 10) × 2다. 시작 연도에 20이고 해마다 2씩 오른다. 전에는 100으로 고정했다.
- 한도를 넘긴 연구의 1/4 반영은 원작에서도 기술 연구에만 있고 우리 연구에 이미 있어 그대로 두었다.
- 새 변경 API는 `personnel.expel`과 `nation.setDelegation`이다. 추방은 인사 화면(`/w/:worldId/nation/personnel`), 위임은 국가 정보 화면에 있다.
- 불가침 제의는 NPC 군주의 턴이 정하고 엔진이 같은 트랜잭션에서 `treaty.propose` 입력으로 넣는다. 사용자 칸은 `__engine__`이다. 응답, 기한, 비용은 사람끼리의 조약과 같다. 유산 활동 집계에서는 뺀다.

원작과 다르게 둔 점:

- 불가침 제의의 기한은 우리 조약에 맞춰 최대 120개월이다. 원작은 이미 불가침인 나라에도 제의할 수 있지만 우리 조약은 겹쳐 맺지 못한다.
- 내정 발령은 지금 도시보다 덜 가꾼 도시만 후보에 넣는다. 원작은 뽑은 뒤에 견주어 취소한다.
- 이동 명령은 우리 규칙대로 무료이고 남의 나라 도시로는 들어가지 못한다. 방랑군의 이동도 같다.
- 군주 업무 위임은 우리 자동 행동 기간인 14일 뒤부터 28일까지만 한다.
- 무작위 임관이 전에 있던 나라를 피하는 것은 원작에 없는 이 계획의 요구다. 국력 계산의 사살과 피살 비율은 우리 상태에 없어 1로 둔다.
- 건국할 때 색은 자유롭게 고른다. 거병한 방랑군이 흩어지는 때는 D-076의 24개월을 따른다.
- 반년 정산에서 장수와 국가가 쌓아 둔 금(1월)과 쌀(7월)도 원작 비율로 줄인다. 인구와 민심은 우리 월 정산이 달마다 다루므로 반년에 한꺼번에 바꾸는 원작 방식을 쓰지 않는다.

## 유니크 경매 구현 기록

- 규칙은 `packages/rules/src/auction/uniqueSale.ts`, 입력은 `auction.unique`와 `auction.bid`, 저장은 `World.contestState`의 `auction.unique`다. 낙찰한 장비는 `equipmentState`에 같은 트랜잭션으로 들어간다.
- 유산 포인트는 입찰할 때 빠지고 더 높은 입찰이 오거나 경매가 끝나지 못하면 돌아온다. 유산 기록 종류는 `AUCTION_BID`, `AUCTION_REFUND`다.
- 한 장수가 가질 수 있는 유니크는 시작 뒤 0년 1개, 3년 2개, 10년 3개, 20년 4개다. 달마다 발견하는 명품은 하나도 없는 장수에게만 간다. 경매 중인 장비는 발견에서 뺀다.
- 확인은 `packages/rules/src/auction/uniqueSale.test.ts`, `tools/contest-api.integration.test.ts`, `tools/contest-migration.integration.test.ts`, `apps/web/src/contest/contest.test.tsx`에 있다.

## 사건과 계정 구현 기록

9~16을 `world-events-v1` 기능 하나와 계정 표로 나눠 넣었다. 장수와 나라를 바꾸는 일은 모두 엔진 입력으로 남아 재생한다. 새 월드에는 늘 켜진다. 이 기능이 생기기 전 월드는 상태와 해시가 그대로다.

### 원작과 맞댄 파일

원작 자리는 core2026 `81e101f`이다. 규칙과 흐름만 따르고 코드는 우리 구조로 다시 썼다.

| 기능 | 원작 | 우리 |
| --- | --- | --- |
| 9 시나리오 사건 | `app/game-engine/src/turn/monthlyCreateManyNpcAction.ts`, `monthlyRaiseNpcNationAction.ts`, `monthlyProvideNpcTroopLeaderAction.ts` | `packages/rules/src/worldEvents/scenario.ts`, `people.ts`, `feature.ts`, `apps/engine/src/worldEvents/step.ts` |
| 10 이민족 소환 | `app/game-engine/src/turn/unificationHandler.ts`, `actionableMessageResponse.ts`, `monthlyInvaderAction.ts` | `packages/rules/src/worldEvents/invasion.ts`, `apps/engine/src/worldEvents/invasion.ts` |
| 11 설문 | `app/game-api/src/router/vote/index.ts` | `apps/server/src/affairs/survey.ts`, `apps/server/src/routers/survey.ts`, `apps/web/src/affairs/SurveyPage.tsx` |
| 12 전콘 | `app/gateway-api/src/account/router.ts`, `auth/accountIconProjection.ts`, `adminRouter.ts` | `apps/server/src/auth/playerPortrait.ts`, `profileStore.ts`, `apps/web/src/account/AccountProfile.tsx`, `apps/web/src/admin/AdminPortraits.tsx` |
| 13 휴가, 삭제, 거병, 귀환 | `app/game-engine/src/turn/worldCommandHandler.ts`, `app/game-api/src/router/general/index.ts` | `packages/rules/src/affairs/input.ts`, `apps/engine/src/affairs/input.ts`, `apps/web/src/affairs/AffairsPage.tsx` |
| 14 장수 후보 | `app/game-engine/src/turn/selectPoolService.ts` | `packages/rules/src/affairs/candidates.ts`, `candidateChoice.ts`, `apps/web/src/affairs/CandidatePicker.tsx`, `apps/web/src/general/CandidateEntry.tsx` |
| 15 장비 버리기, 유니크 사기, 주인 확인 | `app/game-engine/src/turn/inheritanceActionService.ts`, `app/game-api/src/router/inherit/index.ts` | `packages/rules/src/affairs/input.ts`, `apps/engine/src/affairs/owner.ts` |
| 유니크 추첨 | `packages/logic/src/rewards/uniqueLottery.ts`, `app/game-engine/src/turn/reservedTurnHandler.ts` | `packages/rules/src/affairs/lottery.ts`, `packages/rules/src/commands/turn.ts` |
| 16 지난 기록 | `app/game-api/src/router/archive/index.ts`, `app/game-frontend/src/views/PastPlaysView.vue` | `apps/server/src/auth/pastPlays.ts`, `apps/web/src/account/PastPlaysPage.tsx` |
| 16 게시판 그림 | `app/game-api/src/router/board/index.ts` | `apps/server/src/routers/nationBoard.ts`, `apps/web/src/messages/BoardImage.tsx` |
| 16 웹 푸시 | `app/gateway-api/src/webPush/`, `app/game-engine/src/turn/webPushEvents.ts` | `apps/server/src/notifications/webPush.ts`, `webPushCrypto.ts`, `webPushTransport.ts`, `apps/engine/src/notifications.ts`, `apps/web/public/push-sw.js`, `apps/web/src/notifications/BrowserPush.tsx` |
| 16 월드 신청 | `app/gateway-api/src/openRequests/policy.ts`, `service.ts` | `apps/server/src/admin/worldProposals.ts`, `apps/web/src/proposal/ProposalPage.tsx`, `apps/web/src/admin/AdminProposals.tsx` |

### 규칙 값

- 재야 NPC는 시작 뒤 처음 맞는 6월이나 12월에 한 번 나온다. 수는 10명에 사람 군주마다 10명을 더하고 그 나라들의 장수 수를 뺀 값이다. NPC 나라는 시작 이듬해 1월에 다른 나라에서 3칸, 서로 2칸 넘게 떨어진 빈 도시에 선다. 부대장은 국가 작위 0부터 7까지 0, 0, 1, 3, 4, 6, 7, 9명이다. 부대장은 원작처럼 군주를 잇지 않고 봉급도 받지 않는다. NPC 나라의 포상과 배치, 빙의 후보에서도 뺀다.
- 이민족은 통일한 나라의 관직 5 이상 가운데 가장 높은 두 사람이 부른다. 쉬움, 보통, 어려움 셋이고 선전포고 24개월 뒤에 싸운다.
- 유니크 추첨은 첫 확률을 25%로 묶는다. 원작처럼 이 값을 7의 제곱근으로 나누고 빈 부위만큼 다시 굴리며 굴릴 때마다 확률을 약 1.78배로 올린다. 건국하면 반드시 하나를 얻는다. 무작위 유니크는 유산 3,000점, 주인 확인은 1,000점이다.
- 무작위 임관에서 친한 사람이 있는 나라는 고를 확률이 오른다. 미워하는 사람이 있는 나라는 절반이 된다.
- 징병 특기로 인구를 쓰지 않고 모은 병사는 그 수를 수비병과 부곡에 함께 적는다. 누가 해산해도 그 수는 인구로 돌아가지 않는다.
- 전투 중인 장수는 도구를 사고팔거나 버리지 못하고 계승, 다시 고르기, 전투 특기 초기화도 할 수 없다. 거절되면 포인트는 빠지지 않는다.
- 급습은 전쟁 보호 기간이 끝나는 때보다 개전을 앞당기지 못한다. 앞당길 여유가 한 달이 안 되면 거절한다.
- 건국 72개월, 초토화 24개월, 원조 12개월의 외교 제한은 명령과 조약이 함께 본다.
- 토너먼트 대진 한 단계에서 비긴 횟수가 경기 수의 세 배에 이르면 그 뒤로 비긴 경기는 추첨으로 승자를 가린다. 무명장수에게는 걸 수 없다.
- 계승한 장수는 앞 장수가 연 경매와 최고 입찰을 이어받는다. 자기 매물에는 입찰하지 못한다.
- 한 장수가 이끄는 부곡은 전투에서 부상과 치료를 함께 가진다.
- NPC 군주는 봉급을 받지 않는 부대장을 빼고 지급률을 정한다.
- 이민족과의 싸움이 끝나면 아직 받지 못한 무작위 유니크 값을 모두 돌려준다. 장수의 주인이 바뀌면 산 사람에게 돌려준다.
- 장수 후보는 14명이고 두 턴마다 바뀐다. 고른 뒤 12턴이 지나야 다시 고른다. 휴가를 내면 미접속 삭제까지의 기간이 3배가 된다.
- 설문에 답하면 개발비의 5배만큼 금을 받고 유니크를 추첨한다. 끝난 월드의 투표에는 보상이 없다.
- 게시판 그림은 글이나 댓글마다 PNG 한 장, 700KB, 긴 쪽 1,024칸까지다. 10분에 열 번 붙일 수 있다.
- 브라우저 알림은 계정마다 브라우저 10개까지 등록한다. 실패하면 여덟 번까지 다시 보낸다. 푸시 회사가 구독이 없다고 답하면 지운다.
- 선전포고나 급습을 받은 나라의 사람 장수는 전쟁이 시작되는 달을 알림으로 받는다. 디스코드와 브라우저 모두 이 종류를 켠 사람만 받는다. 이호경식처럼 전쟁을 늦추는 일과 이민족 침입은 알리지 않는다.
- 병종을 고르는 화면은 병과마다 주는 피해와 받는 피해의 배율을 적는다. 전투처럼 때리는 쪽의 공격 계수에 맞는 쪽의 방어 계수를 곱한 값이다. 소수 둘째 자리까지 반올림해 1배면 적지 않는다.
- 월드 신청은 한 사람이 하나, 모두 100개까지 7일 동안 기다린다. 관리자가 기다리는 날수와 저절로 받아들일 추천 수를 정한다.

### 저장과 열쇠

- migration은 `20270210000000_world_events_v1`, `20270211000000_general_affairs_v1`, `20270212000000_account_portrait_block_v1`, `20270213000000_nation_board_image_v1`, `20270214000000_web_push_v1`, `20270215000000_world_proposal_v1` 여섯이다. 선전포고 알림은 `20270218000000_war_declared_notification`이 알림 종류를 더한다.
- 브라우저 알림은 `WEB_PUSH_SUBJECT`, `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY_FILE`을 모두 정해야 켜진다. 없으면 화면에 준비 중으로 보인다. 일부만 정하면 서버가 시작하지 않는다. 개인 열쇠는 파일로만 읽는다. 운영 열쇠와 배포 설정은 아직 만들지 않았다.
- 푸시 주소는 https 이름 주소만 받는다. 사설 주소로 풀리면 등록할 때와 보낼 때 모두 거절한다.

### 원작과 일부러 다르게 한 점

- 동이와 이민족 땅에는 NPC 나라를 세우지 않는다. 능력치는 우리 규칙대로 100에서 멈춘다.
- 이민족과 싸우는 동안에도 확정된 시즌 결과는 바꾸지 않는다. 싸움이 끝나면 월드는 다시 끝난 상태가 된다.
- 후보의 이름과 능력은 원작 명단을 쓰지 않고 시드로 만든다.
- 전콘은 여러 장 보관함 대신 계정마다 한 장이다. 같은 나라 사람과 관리자만 본다.
- 게시판은 서식 편집기 대신 그림 한 장을 붙인다. 그림은 외부 저장소에 두지 않는다.
- 브라우저 알림 종류는 서버마다가 아니라 계정에 하나로 정한다. 우리에게 없는 자율행동 기한과 오픈 예약 알림은 뺐다.
- 월드 신청에는 예약 시각이 없다. 월드를 여럿 열 수 있어 받아들이면 바로 만든다. 추천은 기준 수가 없어도 할 수 있고 관리자가 참고한다.

### 남은 일

- 가오픈에서 장수를 만드는 일은 [D-025](../product/decisions.md)가 승인 전이라 넣지 않았다. 그래서 사전 거병은 첫 달이 지나기 전에만 쓴다. 장수 삭제는 [D-129](../product/decisions.md)대로 월드가 시작한 뒤 열두 달 안에 쓴다. 만든 뒤 두 턴을 기다리는 것은 실제 시각이 아니라 월드 시계로 센다.
- 이민족과 싸우는 월드를 관리자가 종료하면 시즌 결과가 이미 있어 거절된다. 일시정지는 된다.
- 나라와 사람 갈래가 거병과 건국을 나누면 사전 거병도 그 규칙에 맞춘다.

### 확인

규칙은 `packages/rules/src/worldEvents/events.test.ts`와 `packages/rules/src/affairs/affairs.test.ts`, 암호화는 `tools/web-push.test.ts`에 있다. 저장, 권한, 재생은 `tools/affair-api.integration.test.ts`, `tools/account-profile.integration.test.ts`, `tools/board-image-past-play.integration.test.ts`, `tools/web-push.integration.test.ts`, `tools/world-proposal.integration.test.ts`에서 본다. 화면은 `apps/web/src`의 `affairs`, `account`, `messages`, `notifications`, `proposal` 시험이 맡는다. 선전포고 알림은 `apps/engine/src/notifications.test.ts`와 `tools/notifications-events.integration.test.ts`, 상성 배율은 `tools/battle-matchup.test.ts`와 `apps/web/src/turns/CommandPicker.test.tsx`에 있다.
