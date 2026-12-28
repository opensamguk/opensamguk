import { expect, it } from 'vitest';
import { hashState } from '../packages/shared/src/node/hashState';
import { settleLineageMonthly } from '../packages/rules/src/lineage/monthly';
import { lineageFixture } from '../packages/rules/src/lineage/testFixture';
import { FIVE_STAT_RULES } from '../packages/rules/src/general/fiveStats';

// Node 해시는 도구 경계에서 확인한다. 순수 rules에는 Node 의존성을 추가하지 않는다.
it('AC-P2-32·AC-INT-28 설정1의 5능력치 12개월 출생과 전체 상태 해시를 보존한다', () => {
  let world = lineageFixture();
  const [a, b] = Object.keys(world.generals).map(Number);
  world.lineage!.config.marriage.npc.perMonth = 0;
  world.lineage!.config.birth.chanceBp = 10000;
  world.lineage!.config.birth.givenNames = ['가', '나', '다', '라', '마', '바'];
  world.lineage!.config.limits.maxBirthsPerYear = 3;
  world.lineage!.marriages = [{ id: 1, a: a!, b: b!, householdGeneralId: a!, sinceTick: 0 }];
  world.lineage!.nextMarriageId = 2;
  const births: number[] = [];
  const resources = { statRules: FIVE_STAT_RULES, unitSet: { defaultCrewTypeId: 1 } };
  for (let month = 1; month <= 12; month++) {
    const result = settleLineageMonthly(world, month * 10000, resources);
    world = result.state;
    births.push(result.effects.births.length);
  }
  expect(births).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  // 시작 상태에 도시 관직 지원, 부대, 장비 도구 설정이 늘고 고정 장수의 부상이 0이 됐다. 출생 규칙은 그대로다.
  // INT-32: 시작 상태에 추가 명령과 겨루기 조각이 더해져 다시 쟀다. 출생 달과 수는 그대로다.
  // commandFixture의 부곡 전환으로 부모의 개인 병력이 0이다. 월간 공식 계산으로 갱신한다.
  expect(hashState(world)).toMatchInlineSnapshot(`"a23cad1784480f34691051aadc9b90e9dcd638918e6c4d3d901afc3d8dbc7ec9"`);
  expect(world.lineage!.config.version).toBe(1);
});
