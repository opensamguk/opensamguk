import { z } from 'zod';
import type { RuleFeatureDefinition } from '../ruleRegistry';
import type { WorldInit } from '../world/bootstrap';
import { findHistoricalPeople, type HistoricalPerson } from '../world/historicalPeople';
import table from './people.json' with { type: 'json' };

export const RELATIONS_FEATURE = 'relations-v1';

const general = z.strictObject({ id: z.number().int().positive(), name: z.string().min(1) });
export const RELATION_KINDS = ['kin', 'sworn', 'lord', 'spouse', 'friend', 'rival'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];
const pair = z.strictObject({
  a: general,
  b: general,
  kind: z.enum(RELATION_KINDS),
  /** 혈연 가운데 부모와 자식일 때 부모 쪽이다. */
  parent: z.enum(['a', 'b']).exactOptional(),
  /** 혈연이면서 서로 미워하는 사이다. */
  feud: z.literal(true).exactOptional(),
  ref: z.string().regex(/^(?:[HJK][1-9][0-9]?|P[1-9][0-9]{0,3})$/),
});
const relationsSchema = z.strictObject({
  version: z.literal(1),
  /** 관계가 임관과 혼인에 영향을 준다. 이 표시가 없는 옛 월드는 목록만 보여 준다. */
  effects: z.literal(true).exactOptional(),
  pairs: z.array(pair).max(3000),
});
export type RelationsData = z.infer<typeof relationsSchema>;

// 출처와 관계의 근거는 docs/plans/T4-42.md 4절의 같은 행 번호를 따른다.
const historicalPairs = [
  [47, '관우', 50, '관평', 'kin', 'H12'],
  [47, '관우', 281, '유비', 'sworn', 'J1'],
  [94, '마등', 100, '마초', 'kin', 'H10'],
  [167, '손견', 181, '손책', 'kin', 'H8'],
  [169, '손권', 181, '손책', 'kin', 'H9'],
  [181, '손책', 408, '주유', 'sworn', 'J4'],
  [266, '원담', 268, '원소', 'kin', 'H5'],
  [267, '원상', 268, '원소', 'kin', 'H7'],
  [268, '원소', 269, '원술', 'kin', 'H4'],
  [268, '원소', 271, '원희', 'kin', 'H6'],
  [281, '유비', 322, '장비', 'sworn', 'J2'],
  [281, '유비', 370, '제갈량', 'lord', 'K1'],
  [281, '유비', 389, '조운', 'lord', 'K2'],
  [286, '유언', 290, '유장', 'kin', 'H11'],
  [369, '제갈근', 370, '제갈량', 'kin', 'H13'],
  [381, '조비', 392, '조조', 'kin', 'H3'],
  [391, '조인', 392, '조조', 'kin', 'H1'],
  [449, '하후돈', 452, '하후연', 'kin', 'H2'],
] as const;

export function readRelationsData(initial: Pick<WorldInit, 'scenarioKey' | 'generals'>, value: unknown): RelationsData {
  const data = relationsSchema.parse(value);
  const names = new Map(initial.generals.map(({ id, name }) => [id, name]));
  const refs = new Set<string>();
  let lastA = 0;
  let lastB = 0;
  for (const { a, b, ref } of data.pairs) {
    if (a.id >= b.id || a.id < lastA || (a.id === lastA && b.id <= lastB) || refs.has(ref))
      throw new Error('관계 자료의 순서나 중복을 확인하세요.');
    if (names.get(a.id) !== a.name || names.get(b.id) !== b.name) throw new Error('관계 자료와 생성 장수가 다릅니다.');
    lastA = a.id;
    lastB = b.id;
    refs.add(ref);
  }
  return data;
}

type Row = RelationsData['pairs'][number];
type Link = Pick<Row, 'kind' | 'feud'> & { parent?: number; ref?: string };

/** 후삼국지11 인물표에서 맞춘 관계다. 부모와 자식, 형제, 부부, 의형제, 친함, 미움 차례로 먼저 적은 것이 남는다. */
function peopleLinks(initial: Pick<WorldInit, 'generals'>, put: (a: number, b: number, link: Link) => void): void {
  const ids = findHistoricalPeople(initial.generals, table.people as unknown as HistoricalPerson[]);
  const each = (rows: number[][], link: (a: number) => Link) => {
    for (const [left, right] of rows) {
      const a = ids[left!],
        b = ids[right!];
      if (a !== undefined && b !== undefined && a !== b) put(a, b, link(a));
    }
  };
  each(table.sworn, () => ({ kind: 'sworn' }));
  each(table.spouse, () => ({ kind: 'spouse' }));
  each(table.parent, (a) => ({ kind: 'kin', parent: a }));
  each(table.sibling, () => ({ kind: 'kin' }));
  each(table.friend, () => ({ kind: 'friend' }));
  each(table.rival, () => ({ kind: 'rival' }));
}

export function createRelationsData(initial: Pick<WorldInit, 'scenarioKey' | 'generals'>): RelationsData {
  const names = new Map(initial.generals.map(({ id, name }) => [id, name]));
  const counts = new Map<string, number>();
  for (const general of initial.generals) counts.set(general.name, (counts.get(general.name) ?? 0) + 1);
  const ids = new Map(
    initial.generals.filter((general) => counts.get(general.name) === 1).map(({ id, name }) => [name, id]),
  );
  const links = new Map<string, { a: number; b: number; link: Link }>();
  const put = (first: number, second: number, link: Link) => {
    const a = Math.min(first, second),
      b = Math.max(first, second);
    const held = links.get(`${a}:${b}`);
    if (!held) links.set(`${a}:${b}`, { a, b, link: { ...link } });
    // 가족끼리 미워하는 사이는 혈연에 표시를 더한다.
    else if (link.kind === 'rival') held.link.feud = true;
    else if (link.parent !== undefined && held.link.kind === 'kin') held.link.parent = link.parent;
  };
  for (const [, nameA, , nameB, kind, ref] of historicalPairs) {
    const first = ids.get(nameA),
      second = ids.get(nameB);
    if (first !== undefined && second !== undefined) put(first, second, { kind, ref });
  }
  peopleLinks(initial, put);
  let serial = 0;
  const pairs = [...links.values()]
    .sort((left, right) => left.a - right.a || left.b - right.b)
    .map(({ a, b, link }): Row => ({
      a: { id: a, name: names.get(a)! },
      b: { id: b, name: names.get(b)! },
      kind: link.kind,
      ...(link.parent === undefined ? {} : { parent: link.parent === a ? ('a' as const) : ('b' as const) }),
      ...(link.feud ? { feud: true as const } : {}),
      ref: link.ref ?? `P${++serial}`,
    }));
  return readRelationsData(initial, { version: 1, ...(pairs.length ? { effects: true } : {}), pairs });
}

export const relationsFeature: RuleFeatureDefinition = {
  key: RELATIONS_FEATURE,
  requires: [],
  conflicts: [],
  checkOrigin({ initial, data }) {
    readRelationsData(initial, data);
  },
  initReplayState(replay, { initial, data }) {
    return { ...replay, state: { ...replay.state, relations: readRelationsData(initial, data) } };
  },
};
