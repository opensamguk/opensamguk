# 리소스 출처

- 원본: https://gitea.hided.net/devsam/core2026
- 커밋: `df6c926`
- 지도: `resources/map/map_che.json` → `map/che.json`
- 시나리오: `resources/scenario/scenario_1030.json` → `scenario/1030.json`
- 능력치 규칙: `resources/scenario/default.json` → `scenario/default.json`
- 병종: `resources/unitset/unitset_basic.json` → `unitset/basic.json`
- 계략 4종 공식: `packages/logic/src/actions/turn/general/strategyCommand.ts`, `che_화계.ts`, `che_파괴.ts`, `che_선동.ts`, `che_탈취.ts` → `packages/rules/src/commands/ext/stratagem/`. 비용·부상·미보급 탈취·기록과 RNG 판정은 T4-05의 S0~S7 결정과 기술 계약을 따른다.
- 공개 국력: `app/game-engine/src/turn/monthlyNationStatsHandler.ts` → `packages/rules/src/ranking.ts`의 자원·도시·장수 합성식. 난수는 우리 시드 RNG를 쓰며 숙련도·전투 교환비·NPC 보정·국가 등급 조건은 옮기지 않았다.

각 JSON의 `$comment`에 출처를 남겼고, 시나리오 식별용 `id`를 추가했습니다.
병종은 성벽·보병·궁병·기병 4종만 남기고 제외한 병종의 계수도 제거했습니다.
추가 장수(`general_ex`), 사건(`extends`), 역사 문구(`history`)는 원본 파일에 남아 있지만 로더는 사용하지 않습니다.
원본 초상 경로는 사용하지 않습니다. 별도 한글 이름 대응표로 새 초상 ID를 부여하며, 대응하지 못한 이름은 null입니다.

## 원본 라이선스

MIT License

Copyright (c) 2025 devsam

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## 초상 메타데이터와 한자 독음 표

- `tools/portrait-map/registry.tsv`: [opensamguk-images의 ID registry](https://raw.githubusercontent.com/peppone-choi/opensamguk-images/049091911d954feee54862bea6ddcc70a3ff4e84/portraits/rtk14/officer-id-registry.tsv)에서 ID·한자 이름·읽기만 추렸다. 그림은 복사하지 않았다. 이미지 사용은 D-004·`docs/image-assets.md`의 공개 전 관문을 따른다.
- `tools/portrait-map/hanja-readings.json`: [suminb/hanja 독음 표](https://raw.githubusercontent.com/suminb/hanja/f58b6ed5eceaccb47ad2072a710bfd01e8a9687f/hanja/table.yml) 중 registry에 쓰인 805자. 아래 라이선스를 따른다.

```text
           DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
                   Version 2, December 2004

Copyright (C) 2024 Sumin Byeon <suminb@gmail.com>

Everyone is permitted to copy and distribute verbatim or modified
copies of this license document, and changing it is allowed as long
as the name is changed.

           DO WHAT THE FUCK YOU WANT TO PUBLIC LICENSE
  TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

 0. You just DO WHAT THE FUCK YOU WANT TO.
 1. I genuinely do not care what you do with this code. You may produce
 derivatives, integrate the code with your own products and services, train and
 evaluate large language models (LLMs), write a book about it, make a YouTube
 channel, found a company, or anything you can ever imagine. Bring your wild
 imagination into reality. Make something happen.
```

## S2 이후 추가 출처

### T4-46 추가 시나리오의 출처

원작은 위 core2026 커밋 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`이고 MIT © 2025 devsam을 따른다. 원작 전체 시나리오의 출처 83행과 원문을 복사한 9종의 바이트를 fixture에 남겼다.

- `resources/scenario/scenario_1010.json` → `resources/scenario/1010.json`
- `resources/scenario/scenario_1020.json` → `resources/scenario/1020.json`
- `resources/scenario/scenario_1040.json` → `resources/scenario/1040.json`
- `resources/scenario/scenario_1060.json` → `resources/scenario/1060.json`
- `resources/scenario/scenario_1070.json` → `resources/scenario/1070.json`
- `resources/scenario/scenario_1090.json` → `resources/scenario/1090.json`, 조조 도시 목록의 두 번째 하비 하나 삭제
- `resources/scenario/scenario_1100.json` → `resources/scenario/1100.json`, 조비 도시 목록의 두 번째 하비 하나 삭제
- `resources/scenario/scenario_1110.json` → `resources/scenario/1110.json`, 조예 도시 목록의 두 번째 하비 하나 삭제
- `resources/scenario/scenario_1120.json` → `resources/scenario/1120.json`
- 위 9종의 원작 바이트 문자열과 전체 83종의 경로·blob·SHA-256 → `tools/fixtures/t4-46-scenarios.json`
- 위 9개 사본의 내용·출처와 이 고지 전문 → `packages/db/sql/resources-scenarios.sql`

각 사본과 fixture 머리에 출처를 적었다. 1090·1100·1110은 첫 번째 하비와 국가·도시 순서를 유지한다. 원작 칸과 값은 이 세 원소와 출처·식별용 칸 외에는 바꾸지 않았다. 추가한 9종의 최상위 `extends`·`general_ex`·`history`·`life`·`fiction`·`const`·`cities` 칸은 기존 1030과 같이 보존하되 로더에서 읽지 않는다. 이 처리를 나머지 미검증 시나리오로 넓히지 않는다.
- 토너먼트 경기: `packages/logic/src/tournament/battle.ts` → `packages/rules/src/tournament/match.ts`. 등급 비율을 빼고 100합 뒤 잔여 기력으로 승자를 정하며 동률이면 원정이 이긴다. 조별 무승부 경기·HTML 기록·통계는 옮기지 않았다.
- 첩보 단계와 비용: `packages/logic/src/actions/turn/general/che_첩보.ts` → `packages/rules/src/commands/ext/intel/`. 거리별 정보 항목과 기술 비교 경계를 옮겼고 비용은 금·쌀 각 60으로 고정한다.

예형(禰衡·祢衡)의3·6·83·76·6도 위 삼국지11 목록에서 확인했다. v1의 이형(李衡10455)과는 다른 인물이므로 해당 인물의 능력치나 그림을 대신 쓰지 않는다. 보충 행의 sourceRevision은 URL·인물 표기·정본 순서의5값을 선택해 정규화한 내용 해시이며 웹 페이지 HTML의 바이트 해시가 아니다.

## 통합판 191년 5능력치 원장

`officers/191-five-stats.json`은 main `7b910312549062ad670e203015c020e13bbf6518`의 491개 장수 ID·이름·순서를 보존한 별도 대응 원장이다. 기존 `scenario/1030.json`의 값과 국가·도시 배치는 바꾸지 않는다. 원장 자체가 운영 시나리오의 연결 완료를 뜻하지 않는다.

483명의 5능력치는 `peppone-choi/opensamguk-v1`의 `bc053629710711d4c5dfa50683bae78f4baeca95`, `resources/scenario/scenario_3190.json`에서 필요한 행만 가져왔다. 원문 SHA-256은 `e4bc491e14733b46a45606273a7bc3a6dd3bc4082e96eb057a2fc00b83cae1c3`이다. 원본 personPolicies의 `rtk14-workbook:190.1`, workbook SHA-256 `bb8f6db3b5afe732cb5d019cd16e15b92dc1296530ab265f1f7577a04de34e7f`와 officerId를 보존한다. 선택한 483행의 검사 사본은 `tools/fixtures/int16-selected-officers.json`이다. 능력치 이름 intelligence만 intel로 대응하며 수치를 추정하거나 보정하지 않는다.

한자·인물 ID 대조에는 기존 [opensamguk-images 메타데이터 원장](https://github.com/peppone-choi/opensamguk-images/blob/049091911d954feee54862bea6ddcc70a3ff4e84/portraits/rtk14/officer-id-registry.tsv)을 썼다. 게임의 능력치 자료는 KOEI 삼국지 시리즈의 수치이며 이 고지가 이미지 사용권을 부여하지 않는다.

v1에 없는 7명은 2026-10-27 웹에서 확인한 삼국지11 수치를 기록했다. 기사 본문·이미지는 옮기지 않았으며 각 행에 해당 URL과 자료 판을 남긴다. 출처는 [후소제(후한)](https://d.namu.moe/w/후소제(후한)), [헌제](https://www.namu.moe/w/헌제(삼국지%20시리즈)), [사마휘](https://d.namu.moe/w/사마휘/기타%20창작물), [우길](https://www.namu.moe/w/우길/기타%20창작물), [삼국지11 능력치 목록의 화타·교현](https://zetawiki.com/wiki/삼국지_11_능력치_목록)이다. 헌제의 도전 모드 유협 값은 적용하지 않는다. 교현은 이 게임의 교국로 묘사이며 main 생몰년을 역사 인물의 생몰년으로 교체하지 않는다.

길평의 29·10·56·54·70은 [팬 제작 신무장 길본](https://wikiwiki.jp/sansinb/みんなの新武将/後漢末～三国#t85e2477)의 예시 값이다. 정식 게임의 능력치가 아니다. 사용자는 2026-10-27 이 값을 길평의 이번 판 확정값으로 채택했다. 원장에 팬 제작 출처·역사 길본과 연의 길평의 차이·사용자 확정 근거를 함께 기록한다.

## 통합판 개발용 보충 초상

사용자의 2026-10-27 요청에 따라 [Kongming’s Archives의 삼국지11 초상](https://kongming.net/11/portraits/)에서 소제·헌제·사마휘·우길·화타·교현·예형, [삼국지3 MS-DOS 초상](https://kongming.net/3/portraits/ms-dos/)에서 길평 원본을 확인했다. 그림의 권리자는 KOEI이며 오픈 라이선스 자료가 아니다. D-004·D-031의 개발·비공개 테스트 범위를 따른다.

`portraits/191-supplement.json`은 인물·게임·원본 URL·바이트 해시와 새 ID 11001~11008만 기록한다. `pnpm portraits:fetch-supplement`가 이 checkout의 Git 제외 폴더 `private/portraits-supplement/`에 원본을 받고 내용 해시를 확인한다. 기존 파일과 해시가 다르면 덮어쓰지 않는다. 원본을 수정하거나 Git·공개 dist에 넣지 않는다. 개발 서버는 등록된 원본만 읽으며 공개 빌드는 기본 SVG를 쓴다.

`portraits/191-map.json`은 인물 원장을 기준으로 기존 초상 483명과 보충 8명을 대응한 새 월드용 표다. 기존 `rtk14-map.json`과 이미 생성한 월드의 초상 ID를 바꾸지 않는다. 운영 시나리오 연결은 INT-04의 별도 검증 대상이다.

## 통합판 운영 지도 (INT-03)

`map/integration.json`·`map/integration-correspondence.json`과 생성기 `tools/map-data/operational.ts`의 기존 도시 ID·경제 값은 core2026 커밋 `df6c926`의 `map/che.json` 파생 자료다. 원저작자 devsam의 MIT 고지를 위 원문과 함께 유지한다.

`map/integration.json`은 위 Natural Earth v5.1.2 지역 GIS와 기존 `campaignSeed.ts`의 53도시·8관문·6항구·13전장 좌표를 재사용한다. GIS 원본 묶음의 바이트 SHA-256을 운영 자원에 고정한다. 생성은 `pnpm exec tsx tools/map-data/build-operational.ts`다. 좌표는 모두 같은 WGS84 투영 모델을 쓰며 실지형은 생성 이미지로 대체하지 않는다.

기존 도시의 게임 경제·방어 값은 `map/che.json`의 같은 ID에서 보존한다. 새 상당95·서평96·영창97·건안98·양평99의 게임 초깃값은 인구5000·농업/상업/치안100·방어/성벽500이고 최대값은 인구100000·농업/상업/치안2000·방어/성벽4000이다. 레벨2와 지역을 생성기에 명시했다. 새 관문은 초기 방어/성벽5000·최대10000이며 경제·인구가 없다. 이 값은 게임 편성 기준이며 역사 인구·세입의 자료로 주장하지 않는다.

81개 육로·도하·교량·수로는 생성기의 명시적 게임 연결이다. Natural Earth가 고대 도로망을 증명한다는 뜻이 아니다. 수로는 소속 도시의 항구 쌍을 쓰고 전장은 선의 경유 표시만 한다. 실제 이동 목표는61개 도시·관문이며 경유 표식 때문에 추가 이동 턴이나 거리 비용이 생기지 않는다. `map/integration-correspondence.json`은 기존 앵커 ID와 새 이름을 대조한다. 서량→무위·패→소패·하변→무도·양평관 이름을 명시하며 요동 양평99를 옛 안평60의 자동 별칭으로 등록하지 않는다.

## 통합판 191년 게시 자원 (INT-04)

`scenario/integration191.json`은 main의 `scenario/1030.json`(core2026 `df6c926`, devsam MIT)을 파생하며 원문491행과21국 ID·이름·소속·금/쌀·성격·시기를 보존한다. `generalStats`는 위 INT-16의 검수 원장491명에서 인물ID·5값·출처ID·판을 그대로 대응한다. 기존 파일과 게시 자원은 바꾸지 않는다. 생성기는 `tools/map-data/build-integration-scenario.ts`이며 새 자원4종의 이름·1판·내용 해시·출처를 `integration-manifest.json`에 고정한다. `scenario/five-stats.json`은 D-038의 게임 생성 규칙이다.

`scenario/integration191-correspondence.json`은 도시 기능을 잃은 정도81·장판89·역경77·합비82를 전장 표시로 남긴 기록과 수도 대응2건을 보존한다. 도겸의 서주12는 원본에서 함께 소유하던 하비21로 수도 기능을 통합한다. 공손도 국가17의 본거지는 [삼국지 권8 공손도전](https://zh.wikisource.org/zh-hant/三國志/卷08#公孫度)의 요동·양평 기록을 근거로 새 판의 요동 양평99에 명시했다. 이는 새 판의 대응 결정이며 옛 안평60과 같은 지명·좌표라는 주장이 아니다. 장로의 양평관75는 별도 관문으로 유지한다.

새 초상표 `portraits/191-map.json`은 위 개발 전용 초상 고지를 따른다. 이 게시 자원에는 이미지 원본을 넣지 않으며 새 공개 초상을 배포하지 않는다.

## v1 페이지 구조 참고

페이지 구조는 비공개 참고 저장소 `peppone-choi/opensamguk-v1`의 `bc053629710711d4c5dfa50683bae78f4baeca95`에서 `web/game/components/shell/GameFrame.tsx`, `web/game/lib/nav31.ts`, `web/game/components/campaign/WarRoomPage.tsx`, `web/gateway/components/lobby/LobbyScreen.tsx`를 대조했다. 현재 `apps/web/src/layout/GameNavigation.tsx`는 공통 머리줄·왼쪽 메뉴·모바일 하단 탐색을 참고하며 기존 React 주소와30칸 예약을 유지한다. v1의 게임 규칙·이미지·전체 페이지를 복사하지 않았다. v1은 MIT이며 원 고지는 `Copyright (c) 2026 빼뽀네 (peppone-choi) and OpenSamguk contributors`다. 위 MIT 허가·조건·보증 부인 전문은 이 출처에도 적용된다.

## 일반 장비 18종

`packages/rules/src/equipment/catalog.ts`의 일반 명마·무기·서적 이름과 금·치안·능력치 보너스는 core2026 커밋 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `packages/logic/src/items/che_명마_01_노기.ts`~`che_서적_06_사민월령.ts` 18종에서 가져왔다. 원저작자 devsam의 위 MIT 고지를 유지한다. 말·철의 등급×5 소비는 사용자 승인 D-070의 추가 규칙이며 원작 산출량이 아니다. 서적의 추가 전투 계략 시도 효과는 첫 카탈로그에 옮기지 않았다.

## 확장 병종 (INT-22)

core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `resources/unitset/unitset_event_more_crewtype.json`을 포맷만 정리해 `tools/unitset/source/core2026-df6c926.json`에 보존했다. 원본 SHA-256은 `4b784547f5b131fac5630addb8b9d64f524f4c41792a570952dc665c310152bd`, 보존 파일은 `20d927b8ac7dbc57f07f3fcfb1c902a6d5ee346d31d45cd516b36745c3b66a92`다. 생성기 `tools/unitset/build-expanded.ts`는 귀병 12종을 제외하고 INT-22의 창극 계열·사료 이름·게임 모집 조건을 적용한다. 사료 이름은 계획의 권·인용을 `info`에 남기며 수치와 조건은 게임 편성이다. 원저작자 devsam의 위 MIT 고지를 유지한다.

위의 병종4종 고지는 기존 `unitset/basic.json`을 뜻한다. 새 `unitset/expanded.json`은 45종이며 기존 기본 병종 파일은 바꾸지 않는다.

## 준비 없는 국가 전략 3종

`packages/rules/src/nationStrategy/commands.ts`는 core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `packages/logic/src/actions/turn/nation/che_백성동원.ts`, `che_이호경식.ts`, `che_급습.ts`의 효과·대기 공식을 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다. 직책 범위, 선포 1개월 기준의 외교 효과와 기록 범위는 사용자 승인 D-074를 적용했다. 국가 성향의 대기 보정은 이번에 옮기지 않았다.

## 내장 다섯 자원의 초기화 정본

기존 지도·시나리오·기본 병종·능력치 규칙·초상 대응표의 전체 원문은 `packages/db/sql/resources-init.sql`에 보존한다. 원래 JSON 파일은 제거하며 위 원본 경로는 출처 기록으로 남긴다. MIT 전문과 초상 출처·내용·해시는 바꾸지 않는다. 초기화 SQL의 게시 1판을 읽고 새 내용은 별도 자원 판으로 다룬다.

## 도시 없이 시작하는 두 시나리오

core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `resources/scenario/scenario_1050.json`과 `scenario_1080.json`을 `resources/scenario/1050.json`과 `1080.json`에 보존한다. 출처와 식별용 칸을 더하고 JSON 서식을 정리했다. 국가·도시 소유·장수 소속·명시 위치와 원작 값은 보존한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

원문 바이트와 SHA-256은 `tools/fixtures/t4-46-scenarios.json`에 보관하며 두 게시 판은 기존 생성기로 `packages/db/sql/resources-scenarios.sql`에 추가한다. 도시 없는 국가의 시작 원장과 위치 미지정 소속 장수의 전체 지도 시드 배치는 사용자 승인 AC-P2-26·T4-48을 따른다. 기존 9종 사본과 1030 판은 보존한다.

## 특수 병종 연구와 국가 명령 준비

`packages/rules/src/nationResearch/commands.ts`와 `preparedTurns/`는 core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `packages/logic/src/actions/turn/nation/eventResearch.ts`, 연구 명령 7종과 `app/game-engine/src/turn/reservedTurnHandler.ts`의 연속 실행 규칙을 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다. 기간·국고 비용·보상·직책은 사용자 승인 D-077을 적용하며 기존 확장판의 병종 조건은 바꾸지 않는다.

## 원작 che 병종

core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `resources/unitset/unitset_che.json`을 JSON 서식만 정리해 `tools/unitset/source/che-core2026-df6c926.json`에 보존한다. 원작 blob은 `48d39ee2ef827459a0136e8c458ef47eef5f8c09`다. 원저작자 devsam의 위 MIT 고지를 유지한다.

`resources/scenario/1021.json`의 원작은 같은 커밋의 `resources/scenario/scenario_1021.json`이다. 도겸의 `하비.광릉`은 지도에 있는 하비와 광릉으로 나눈다. 상속 파일의 초기 도시 보정과 183년부터의 임관 제한을 시나리오 설정으로 표현하고 `che` 병종판을 요구한다. 원문과 해시는 `tools/fixtures/t4-46-scenarios.json`에 보존한다. 초기화 SQL은 시나리오와 `resources/unitset/che.json`의 병종판을 함께 게시한다.

`resources/scenario/2060.json`·`resources/scenario/2070.json`의 원작은 같은 커밋의 `resources/scenario/scenario_2060.json`·`resources/scenario/scenario_2070.json`이다. 원작의 기본 시작 연도 180과 183년부터의 임관 제한을 명시하고 `che` 병종판을 요구한다. 원문과 해시는 같은 fixture에 보존한다.

## 원작 miniche 지도와 병종

core2026 커밋 df6c9269fa1e2862418ba9da481c8dd2d758d6c5의 MIT © 2025 devsam 자료다.

- 원작 resources/map/map_miniche.json, map_miniche_b.json, map_miniche_clean.json은 각각 같은 이름에서 map_ 접두사를 뺀 파일에 원문 바이트를 보존했다.
- resources/unitset/che-miniche.json은 같은 커밋의 unitset_che.json 모집 거점 이름을 세 지도에서 공통으로 쓰는 도시 ID로 변환했다. 병종 수치와 전투 효과는 이 저장소의 che 판을 따른다.
- 축지의 `che_except_siege` 병종 판은 같은 커밋의 `resources/unitset/unitset_che_except_siege.json`에서 변환한다. 원작 blob `6c0fd71a1fda09c3288a4b1ed7e218a47e418777`는 JSON 서식만 정리해 `tools/unitset/source/che-except-siege-core2026-df6c926.json`에 보존한다. 같은 devsam MIT 고지를 적용한다.
- 거울세계 `cr`과 충차전 `siegetank` 병종 판은 같은 커밋의 `resources/unitset/unitset_cr.json`, `resources/unitset/unitset_siegetank.json`에서 변환한다. 원작 blob `b88d99b23860a8923d6f2358249791f5b86b9d0f`, `08d9470d998a06863e739debb52e33b34c4f6f9d`는 JSON 서식만 정리해 `tools/unitset/source/cr-core2026-df6c926.json`, `tools/unitset/source/siegetank-core2026-df6c926.json`에 보존한다. 충차전의 배열형 공성 계수는 같은 성벽 병과 키 0으로 옮긴다. 같은 devsam MIT 고지를 적용한다.
- 라트하우므 `ludo_rathowm` 병종 판은 같은 커밋의 `resources/unitset/unitset_ludo_rathowm.json`에서 변환한다. 원작 blob `2ff0c321a68cc4207e9c40c4f43c66b74074c248`는 JSON 서식만 정리해 `tools/unitset/source/ludo_rathowm-core2026-df6c926.json`에 보존한다. 모집 지역 번호와 이름은 `resources/map/region_map.json`의 `ludo_rathowm` 항목(blob `474c4a75963117c792842f78e2976404c23a3b1a`)에서 가져왔다. 같은 devsam MIT 고지를 적용한다.
- 원작 `resources/map/map_chess.json`과 `resources/map/map_pokemon_v1.json`은 `resources/map/chess.json`과 `resources/map/pokemon_v1.json`에 원문 바이트를 보존했다. 같은 devsam MIT 고지를 적용한다.
- 원작 `resources/map/map_cr.json`은 `resources/map/cr.json`에 원문 바이트를 보존했다. `resources/map/ludo_rathowm.json`은 `resources/map/map_ludo_rathowm.json`의 라그나로크 아크에서 도약의 탑으로 가는 중복 도로와 대응 이름을 한 번씩 덜어낸 판이다. 원문은 `resources/map-drafts/original/ludo-rathowm-core2026-df6c926.json`에 보존했다. 같은 devsam MIT 고지를 적용한다.

## 접경귀환

`packages/rules/src/commands/ext/return_border/`는 core2026 `df6c9269fa1e2862418ba9da481c8dd2d758d6c5`의 `packages/logic/src/actions/turn/general/che_접경귀환.ts`에서 연결 3칸의 탐색 규칙을 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

## INT-27 확장 지도 손질

`resources/map/san10-expanded*.json`은 사용자가 제공한 [시나리오 기획판 아티팩트](https://claude.ai/artifact/YDyLtPmfANcJ6uqj8Vpi82)의 SHA-256 `eb764cc8d722fae4e0be4cb3dc7fff7f8155a3c58ad915338cd8c2c155fd1e1c`와 Claude의 2026-11-15 인계 자료를 반영했다. 원래 SAN10 지도에서 이어받은 자료의 출처·권리 고지는 위 SAN10 고지를 따른다. 새 분류·좌표 과장·191년 개명·길 재편은 사용자 승인 편집이며 각 기록의 reason·note·source에 사료와 게임상 판단을 구분해 남긴다.

설명 정리본은 사용자가 지정한 최종 미리보기 `rodin/map/expanded-map.json`에서 가져왔으며 원문 해시는 `san10-expanded-descriptions.json`에 보존한다. 원본 메타 설명을 지운 두 곳은 빈 문자열이다. `tools/map-data/route-plan.py`와 `painted-water.py`는 같은 Claude 인계본이며 후자는 선택 실행에 NumPy와 Pillow가 필요하다. 원본 전체와 시나리오 생성물은 외부 데이터 저장소에 보존한다.

## 월간 재해와 도시 상태

`packages/rules/src/monthly/disaster.ts`의 분기·확률·배율·문구·부상은 사용자 제공 core2026 `81e101f`의 `app/game-engine/src/turn/monthlyDisasterAction.ts`를 옮겼다. 계략 상태32와 출병 상태43은 같은 판의 `che_선동.ts`, `che_탈취.ts`, `che_파괴.ts`, `che_출병.ts`를 참고했다. 위 devsam MIT 고지를 유지한다.
### INT-26 장수 수비 기준

장수별 수비 기준과 기본값 80은 core2026 `c81d304`의 `app/game-frontend/src/views/MyPageView.vue`, `app/game-engine/src/turn/worldCommandHandler.ts`, `packages/logic/src/war/engine.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 국가 임관·출병 제한

임관·출병 제한과 출병 제한 변경 한도는 core2026 `c81d304`의 `packages/logic/src/constraints/general.ts`, `packages/logic/src/constraints/nation.ts`, `app/game-engine/src/turn/monthlyNationStatsHandler.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 미접속 장수 퇴장

장수 퇴장과 군주 계승은 core2026 `c81d304`의 `app/game-engine/src/turn/reservedTurnHandler.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다. OpenSamguk은 자율 행동 기간 종료 뒤 첫 월말에 기존 장수·국가 정리 규칙을 적용한다.

### INT-26 장수 성격

성격별 전투 훈련·사기, 징·모병 비용, 명성·공헌 보정은 core2026 `c81d304`의 `packages/logic/src/actionModules/traits/personality/`와 `packages/logic/src/war/units/general.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 병종 숙련

숙련 등급 구간, 숙련전환 공식과 전투 등급 보정은 core2026 `c81d304`의 `app/game-frontend/src/utils/legacyProgress.ts`와 `packages/logic/src/actions/turn/general/che_숙련전환.ts`, `packages/logic/src/war/utils.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 장수 내정 특기

내정 특기의 비용·효과·성공 확률은 core2026 `c81d304`의 `packages/logic/src/actionModules/traits/domestic/`를 참고했다. OpenSamguk 내정의 성공률 보정은 기존 대성공 구간에 적용한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 장수 전투 특기

병종과 전투 특기의 징병비와 모병비, 숙련, 피해와 회피 보정은 core2026 `c81d304`의 `packages/logic/src/actionModules/traits/war/`를, 격노와 위압, 저격, 의술, 견고, 돌격, 반계의 발동 규칙은 같은 커밋의 `packages/logic/src/war/triggers/`와 `packages/logic/src/triggers/generalTriggers/che_도시치료.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 부대

부대 이름 폭·소속 규칙과 집합은 core2026 `c81d304`의 `packages/logic/src/troop/management.ts`, `app/game-engine/src/turn/worldCommandHandler.ts`, `packages/logic/src/actions/turn/general/che_집합.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 NPC 명령 우선순위

모집 인구 제한과 국고 예비금, 포상 금액 한도, 활성 명령 순서는 core2026 `c81d304`의 `app/game-frontend/src/views/NpcControlView.vue`와 대응 정책을 참고했다. OpenSamguk에서 실행할 수 있는 명령을 대상으로 한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 유산 혜택 구매

내정 성공·실패와 전투 회피 확률 보정은 core2026 `c81d304`의 `packages/logic/src/inheritance/inheritBuff.ts`를 참고했다. 단계별 누적 가격 200, 600, 1,200, 2,000, 3,000점과 능력치 1점당 1,000점인 단위도 원본을 따른다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 필살과 전투계략

필살 확률·피해 범위, 전투계략 종류와 피해 배율은 core2026 `c81d304`의 `packages/logic/src/war/units/general.ts`, `war/triggers/che_필살.ts`, `war/triggers/che_계략.ts`를 참고했다. OpenSamguk의 기존 교환 단계에 적용한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 장비와 입장 후보

환약·탁주, 적토마·의천검·손자병법의 이름과 효과는 core2026 `c81d304`의 `packages/logic/src/items/`를 참고했다. 입장 후보 수·보관 횟수·시간 공식은 같은 커밋의 `app/game-engine/src/turn/npcPossessionService.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다. 명품 발견 확률은 OpenSamguk 규칙이다.

### INT-26 성장에 따른 특기 습득

특기 습득 연령 공식과 기수 시작 3년 기준은 core2026 `c81d304`의 `app/game-engine/src/turn/monthlySpecialityBetrayAction.ts`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 갱신 점수

등급 구간과 턴 주기별 점수 기준은 core2026 `c81d304`의 `app/game-api/src/services/generalBasicCardProjection.ts`와 `packages/common/src/game/accessPenalty.ts`를 참고했다. 점수는 OpenSamguk 메인 조회를 기준으로 집계하며 장수 본인에게 표시한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 턴 시간 초기화

반복 구매 비용과 다다음 턴부터의 변경은 core2026 `c81d304`의 `app/game-engine/src/turn/inheritanceActionService.ts`를 참고했다. 새 턴 시각은 OpenSamguk의 월 내 tick으로 뽑으며 원래 시각을 제외한다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 능력치 초기화

기수별 한 번, 무료 무작위 배분과 유산 1,000점 직접 배분은 core2026 `c81d304`의 `app/game-engine/src/turn/inheritanceActionService.ts`를 참고했다. 배분 범위는 OpenSamguk의 생성 규칙을 따른다. 원저작자 devsam의 위 MIT 고지를 유지한다.

### INT-26 명품 장비 목록

SAN10 확장 명품 프로필의 명마·무기·서적 60종 이름과 기본 능력치 효과는 core2026 `c81d304`의 `packages/logic/src/items/`를 참고했다. 원저작자 devsam의 위 MIT 고지를 유지한다.

명마의 교전 단계·피해·회피와 서적의 계략·반계 효과는 같은 커밋의 아이템 모듈과 `war/triggers/che_반계.ts`를 참고했다. 백상의 군량 배율은 OpenSamguk의 교전 시작 군량 소모에 적용한다.

명품 무기 네 종류의 저격 확률과 사기·부상 수치는 같은 커밋의 아이템 모듈과 `war/triggers/che_저격.ts`를 참고했다.

구매 도구 청주의 훈련 상승량, 횟수, 가격과 요구 치안은 같은 커밋의 `che_훈련_청주.ts`를 참고했다.

확장 명품 프로필의 일반 서적 여섯 종류와 단궁에는 앞서 기록한 원작 장비의 계략 시도·저격 효과를 적용한다.

계략 도구 이추·향낭의 가격, 치안 조건, 성공 확률과 성공 시 소모는 같은 커밋의 아이템 모듈을 참고했다.

수극의 구매 조건과 첫 교전 저격은 같은 커밋의 `che_저격_수극.ts`를 참고했다.

명마 백마·사륜거의 전투 종료 부상 방지와 기본 5% 부상 판정은 같은 커밋의 `war/units/general.ts`와 `war/triggers/che_퇴각부상무효.ts`를 참고했다.

## INT-31 추가 턴 명령

`packages/rules/src/basicCommands/`는 사용자 제공 core2026 `81e101f`의 `packages/logic/src/actions/turn/general/`과 `nation/`에 있는 강행, 물자조달, 인재탐색, 증여, 장수대상임관, 은퇴, 내정특기초기화, 전투특기초기화, 단련, 견문, 필사즉생, 수몰, 허보, 의병모집, 피장파장, 초토화, 국호변경, 국기변경의 조건, 비용, 턴, 효과, 문구를 우리 월드에 맞춰 옮겼다. 특기 이름과 획득 나이, 병종 숙련 단계는 같은 판의 특기와 숙련 규칙을 참고했다. 위 devsam MIT 고지를 유지한다.

## INT-32 나라와 사람

사용자 제공 core2026 `81e101f`의 규칙, 수치, 시험 항목을 우리 월드에 맞춰 다시 썼다. 개발비는 `app/game-engine/src/turn/monthlyBoundaryPreHandler.ts`, 반년 정산은 `monthlySemiAnnualAction.ts`, 추방은 `worldCommandHandler.ts`를 `packages/rules/src/commands/developmentCost.ts`, `monthly/halfYear.ts`, `personnel/expulsion.ts`로 옮겼다. 천도, 하야, 등용, 등용 수락, 무작위 임관, 거병, 건국은 `packages/logic/src/actions/turn/`을 `packages/rules/src/commands/{capital,personnel}.ts`, `personnel/{departure,joining}.ts`, `nationLifecycle/founding.ts`, `basicCommands/nationName.ts`로 옮겼다. NPC의 거병과 건국, 수뇌 임명, 세율과 지급률, 발령, 불가침 제의와 군주 업무 위임은 `app/game-engine/src/turn/ai/`, `npcTaxHandler.ts`와 `packages/logic/src/diplomacy/instantResponse.ts`를 `packages/rules/src/npc/{founding,affairs,assignments,pact,delegation}.ts`로 옮겼다. 위 devsam MIT 고지를 유지한다.

## 토너먼트, 베팅, 경매

`packages/rules/src/tournament/{season,match}.ts`, `packages/rules/src/betting/{payout,nation}.ts`, `packages/rules/src/auction/{resource,unique}.ts`, `packages/rules/src/contest/{config,settle,text}.ts`의 단계, 대진, 경기, 수치, 문구, 배당, 가명은 사용자 제공 core2026 `81e101ff`의 `packages/logic/src/{tournament,auction}`, `app/game-engine/src/{tournament,auction,betting}`, `app/game-engine/src/turn/{tournamentAutoStart,monthlyNationBettingAction}.ts`, `app/game-api/src/tournament`를 옮겼다. 시간 단위와 난수, 저장 방식은 우리 엔진에 맞게 바꿨다. 시험의 항목도 같은 판의 시험을 참고했다. 위 devsam MIT 고지를 유지한다.

## 월드 사건, 장수 신상, 계정 기능

`packages/rules/src/worldEvents/`와 `packages/rules/src/affairs/`의 사건 시기와 수, 거리, 이민족 능력, 유니크 추첨 확률, 후보 숙련의 십분위와 특기 수는 사용자 제공 core2026 `81e101f`의 `app/game-engine/src/turn/`(월 사건, 이민족, 예약 턴, 유산, 후보 고르기)과 `packages/logic/src/rewards/uniqueLottery.ts`를 옮겼다. 설문, 별명과 초상 차단, 지난 기록, 게시판 그림, 브라우저 알림, 월드 신청의 흐름과 한도는 같은 판의 `app/game-api/src/router/`와 `app/gateway-api/src/`를 참고해 다시 썼다. 위 devsam MIT 고지를 유지한다.

## 사료집 (`resources/lore/`, D-120)

글은 이 저장소에서 새로 썼다. 후삼국지11(삼국지11 모드)의 표에서는 인물과 도시, 명승의 이름, 해, 관계, 가까운 도시 같은 사실만 참고했다. 모드와 원작의 글, 사진, 얼굴 그림, 음성은 넣지 않았다.

근거로 읽은 원전은 위키문헌의 『삼국지』(배송지 주 포함), 『후한서』, 『진서』, 『자치통감』이며 모두 저작권이 끝난 옛 책이다. 책과 권은 자료마다 `source`에 적었다. 명승은 `url`의 위키백과와 한국민족문화대백과사전 문서로 곳을 확인했고 그 문장을 옮기지 않았다.

## 장수 초상 (D-126)

장수 초상 3,109명(번호 10001~13111)은 2026-12-27 OpenAI 이미지 생성으로 새로 그려 [opensamguk-images](https://github.com/opensamguk/opensamguk-images) `515ba112`의 `portraits/`에 둔다. 글 설명만 입력으로 썼고 다른 게임의 그림이나 실제 인물의 사진은 쓰지 않았다. 위 '통합판 개발용 보충 초상'의 원본 8장과 받는 도구, `portraits/191-supplement.json`은 이날 지웠으며 11001~11008도 새 초상을 쓴다. `portraits/san10-expanded-map.json`에는 이름과 번호만 있다.

## 새 지도·시나리오 초안

`resources/map-drafts/san10-v2/`의 출처와 권리는 [그 폴더의 고지](./map-drafts/san10-v2/NOTICE.md)에 따로 적었다. 게임 런타임은 이 폴더를 읽지 않는다.
