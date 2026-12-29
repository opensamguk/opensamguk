import { expect, it } from 'vitest';
import type { ScenarioResource } from '../../packages/rules/src/world/resources';
import { correctExpandedPeople } from './expanded-people';

type Row = [name: string, nation: number, city: string | null, level: number, power: number];
function scenario(startYear: number, nations: string[], rows: Row[]) {
  return {
    startYear,
    nation: nations.map((name) => [name, '#000000', 0, 0, '', 0, '', 1, []]),
    general: rows.map(([name, nation, city, level, power]) => [
      0,
      name,
      null,
      nation,
      city,
      power,
      50,
      50,
      level,
      180,
      240,
      null,
      null,
    ]),
    generalStats: rows.map(([, , , , power], index) => ({
      generalId: index + 1,
      stats: { leadership: power, strength: 50, intel: 50, politics: 50, charm: 50 },
      sourceId: '모드',
      sourceRevision: 'test',
      officerId: 10_001 + index,
    })),
  } as unknown as ScenarioResource;
}
const places = (value: ScenarioResource) => value.general.map((row) => [row[1], row[3], row[4], row[8]]);

it('D-124: 생년 꼬리만 다른 같은 사람을 하나로 합치고 벼슬이 있는 쪽의 소속을 쓴다', () => {
  const fixed = correctExpandedPeople(
    scenario(
      201,
      ['조조', '손책'],
      [
        ['조조', 1, '허', 12, 99],
        ['사마의(司馬懿)', 0, null, 0, 98],
        ['사마의(161년생)', 1, '허', 1, 98],
        ['장패(臧覇)', 1, '소패', 1, 44],
        ['장패(195년생)', 2, '시상', 1, 44],
        // 능력치가 다르면 다른 사람이다.
        ['우금(于禁)', 1, '허', 1, 80],
        ['우금(173년생)', 0, '하비', 0, 79],
        ['유약(留略)', 0, '회계', 0, 67],
        ['유약(190년생)', 1, '낙양', 1, 67],
      ],
    ),
  );
  expect(places(fixed)).toEqual([
    ['조조', 1, '허', 12],
    ['사마의(司馬懿)', 1, '허', 1],
    ['장패(臧覇)', 1, '소패', 1],
    ['우금(于禁)', 1, '허', 1],
    ['우금(173년생)', 0, '하비', 0],
    ['유약(留略)', 0, '회계', 0],
  ]);
  expect(fixed.generalStats!.map((row) => [row.generalId, row.officerId])).toEqual([
    [1, 10_001],
    [2, 10_002],
    [3, 10_004],
    [4, 10_006],
    [5, 10_007],
    [6, 10_008],
  ]);
});

it('D-124: 촉의 군주는 유선이고 노숙은 죽을 때까지 손권의 장수다', () => {
  const north = correctExpandedPeople(
    scenario(
      227,
      ['조예', '제갈량'],
      [
        ['조예', 1, '낙양', 12, 90],
        ['제갈량', 2, '성도', 12, 97],
        ['유선(劉禅)', 2, '건위', 1, 24],
      ],
    ),
  );
  expect(north.nation.map((row) => row[0])).toEqual(['조예', '유선']);
  expect(places(north).slice(1)).toEqual([
    ['제갈량', 2, '성도', 1],
    ['유선(劉禅)', 2, '성도', 12],
  ]);
  const south = correctExpandedPeople(
    scenario(
      215,
      ['손권'],
      [
        ['손권', 1, '말릉', 12, 90],
        ['노숙(魯粛)', 0, '여강', 0, 91],
      ],
    ),
  );
  expect(places(south)[1]).toEqual(['노숙(魯粛)', 1, '말릉', 1]);
});
