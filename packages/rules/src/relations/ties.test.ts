import { expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { contestInitial, contestReplay } from '../../test/contestFixture';
import { marriageEligibility } from '../lineage/eligibility';
import { initialLineageState } from '../lineage/state';
import { randomJoinNation } from '../personnel/joining';
import { providedRuleData } from '../providedRuleData';
import { initialReplayState } from '../replay';
import { findHistoricalPeople } from '../world/historicalPeople';
import { createRelationsData } from './data';
import { joinTieWeight, relationBetween } from './ties';

const cast = [
  ['유비', 161],
  ['조조', 155],
  ['제갈량', 181],
  ['조비', 187],
  ['조식', 192],
  ['변부인', 159],
  ['관우', 162],
] as const;
function named() {
  const initial = contestInitial(8);
  for (const [index, [name, birthYear]] of cast.entries()) Object.assign(initial.generals[index]!, { name, birthYear });
  return initial;
}

it('AC-INT-32-7 이름과 생년으로 인물을 찾고 가릴 수 없으면 비운다', () => {
  const rows = [
    { id: 1, name: '조조(曹操)', birthYear: 155 },
    { id: 2, name: '조조(曹肇)', birthYear: 203 },
    { id: 3, name: '유파', birthYear: 180 },
    { id: 4, name: '유파', birthYear: 190 },
  ];
  expect(
    findHistoricalPeople(rows, [
      ['조조', 155],
      ['조조', 203],
      ['유파', 185],
      ['없는이', 160],
    ]),
  ).toEqual([1, 2, undefined, undefined]);
  // 한 사람을 두 자료가 가리키면 생년이 가까운 쪽만 맞춘다.
  expect(
    findHistoricalPeople(
      [{ id: 9, name: '장포', birthYear: 198 }],
      [
        ['장포', 198],
        ['장포', 192],
      ],
    ),
  ).toEqual([9, undefined]);
});

it('AC-INT-32-7 부모와 자식, 부부, 의형제, 친함과 미움이 한 쌍에 하나씩 들어간다', () => {
  const { pairs, effects } = createRelationsData(named());
  const find = (a: string, b: string) =>
    pairs.find((row) => [row.a.name, row.b.name].sort().join() === [a, b].sort().join());
  expect(effects).toBe(true);
  expect(find('조조', '조비')).toMatchObject({ kind: 'kin', parent: 'a', ref: 'H3' });
  expect(find('조비', '조식')).toMatchObject({ kind: 'kin', feud: true });
  expect(find('조조', '변부인')).toMatchObject({ kind: 'spouse' });
  expect(find('유비', '관우')).toMatchObject({ kind: 'sworn', ref: 'J1' });
  expect(find('유비', '조조')).toMatchObject({ kind: 'rival' });
  expect(new Set(pairs.map((row) => `${row.a.id}:${row.b.id}`)).size).toBe(pairs.length);
});

it('AC-INT-32-7 새 월드에서만 관계가 임관, 혼인, 시작 부부에 쓰인다', () => {
  const { state } = contestReplay(8);
  const initial = named();
  Object.assign(state.generals[6]!, { sex: 'FEMALE', nationId: 2, birthYear: 159 });
  Object.assign(state.generals[2]!, { sex: 'MALE', birthYear: 155 });
  Object.assign(state.generals[4]!, { sex: 'FEMALE', nationId: 2 });
  state.startYear = 191;
  const old = structuredClone(state);
  state.relations = createRelationsData(initial);
  old.relations = { version: 1, pairs: state.relations.pairs };
  // 관우(7)는 유비(1)의 나라를 훨씬 잘 고르고, 유비를 미워하는 이는 피한다.
  expect(joinTieWeight(state, 7, 1)).toBeGreaterThan(5);
  expect(joinTieWeight(state, 2, 1)).toBeLessThan(1);
  expect(joinTieWeight(old, 7, 1)).toBe(1);
  // 군주가 아닌 장수 가운데 미워하는 이가 있어도 덜 고른다.
  const wary = structuredClone(state);
  wary.relations = { ...state.relations, pairs: state.relations.pairs.filter((row) => row.kind === 'rival') };
  const ruler = wary.generals[1]!.nationId;
  wary.generals[1]!.officerLevel = 1;
  expect(ruler).toBe(1);
  expect(joinTieWeight(wary, 2, 1)).toBeCloseTo(0.5);
  state.generals[7]!.nationId = old.generals[7]!.nationId = null;
  const picks = (world: typeof state) =>
    Array.from({ length: 200 }, (_, index) =>
      randomJoinNation(world, 7, Object.values(world.nations), rngFor('join', index)),
    ).filter((id) => id === 1).length;
  expect(picks(state)).toBeGreaterThan(picks(old));
  // 부모와 자식은 혼인하지 못한다.
  expect(marriageEligibility(state, 2, 4, 0)).toMatchObject({ code: 'KIN' });
  expect(marriageEligibility(old, 2, 4, 0)?.code).not.toBe('KIN');
  const data = providedRuleData(initial, 60)['lineage-v1'];
  expect(initialLineageState(data, state, 'seed').marriages).toEqual([
    { id: 1, a: 2, b: 6, householdGeneralId: 2, sinceTick: 0 },
  ]);
  expect(initialLineageState(data, old, 'seed').marriages).toEqual([]);
  expect(relationBetween(state, 1, 7)?.kind).toBe('sworn');
});

it('AC-INT-32-7 재생도 엔진처럼 시작 부부를 혼인한 채로 만든다', () => {
  const initial = named();
  Object.assign(initial.generals[1]!, { sex: 'MALE', nationId: 2 });
  Object.assign(initial.generals[5]!, { sex: 'FEMALE', nationId: 2 });
  initial.startYear = 191;
  const { state } = initialReplayState(initial, providedRuleData(initial, 60));
  expect(state.lineage!.marriages).toMatchObject([{ id: 1, a: 2, b: 6, householdGeneralId: 2 }]);
});
