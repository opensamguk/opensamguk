import type { InitialGeneral } from './bootstrap';

/** 역사 인물 한 사람. 같은 이름이 많아 생년을 함께 적는다. */
export type HistoricalPerson = readonly [name: string, birthYear: number];

// 시나리오마다 생년 추정이 몇 해씩 다르다. 이보다 멀면 이름만 같은 다른 사람으로 본다.
const BIRTH_GAP = 8;
/** 시나리오가 동명이인에게 붙인 꼬리표를 뗀다. */
export const plainName = (name: string): string => name.replace(/\([^)]*\)$/, '');

/** 이름과 생년으로 장수 번호를 찾는다. 두 사람 가운데 누구인지 가릴 수 없으면 비워 둔다. */
export function findHistoricalPeople(
  generals: readonly Pick<InitialGeneral, 'id' | 'name' | 'birthYear'>[],
  people: readonly HistoricalPerson[],
): (number | undefined)[] {
  const byName = new Map<string, { id: number; birthYear: number }[]>();
  for (const { id, name, birthYear } of generals) {
    const key = plainName(name);
    byName.set(key, [...(byName.get(key) ?? []), { id, birthYear }]);
  }
  const found = people.map(([name, birthYear]) => {
    const rows = (byName.get(name) ?? [])
      .map((row) => ({ id: row.id, gap: Math.abs(row.birthYear - birthYear) }))
      .filter((row) => row.gap <= BIRTH_GAP)
      .sort((a, b) => a.gap - b.gap || a.id - b.id);
    return rows[0] && rows[0].gap !== rows[1]?.gap ? rows[0] : undefined;
  });
  // 한 장수를 두 사람이 가리키면 생년이 가까운 쪽만 남긴다.
  const nearest = new Map<number, { index: number; gap: number } | null>();
  for (const [index, row] of found.entries()) {
    if (!row) continue;
    const held = nearest.get(row.id);
    if (held === undefined || (held && row.gap < held.gap)) nearest.set(row.id, { index, gap: row.gap });
    else if (held && row.gap === held.gap) nearest.set(row.id, null);
  }
  return found.map((row, index) => (row && nearest.get(row.id)?.index === index ? row.id : undefined));
}
