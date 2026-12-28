import { providedRuleKeys } from '../../packages/rules/src/providedRules';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  compileOperationalGraph,
  isStrategicSite,
  operationalMapSchema,
} from '../../packages/rules/src/world/map/operational';
import { operationalAnchors } from '../../packages/rules/src/world/map/anchors';
import {
  attachOperationalKinds,
  operationalMapDisplay,
  readOperationalMap,
} from '../../packages/rules/src/world/map/stored';
import { publicGeographySchema } from '../../packages/shared/src/publicGeography';
import { buildInitialWorld } from '../../packages/rules/src/world/bootstrap';
import { applySexLedger } from '../../packages/rules/src/general/sex';
import { checkOperationalProfile } from '../../packages/rules/src/world/map/profile';
import { validateWorldResources } from '../../packages/rules/src/world/validate';
import { hashState } from '../../packages/shared/src/node/hashState';
import { applyHsgLayout } from './hsg-layout';
import { initialReplayState, settleReplayMonth } from '../../packages/rules/src/replay';
import { TICKS_PER_MONTH } from '../../packages/rules/src/clock/constants';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const map = operationalMapSchema.parse(read('resources/map/san10-expanded.json'));
const fourth = applyHsgLayout(map, read('resources/map/san10-expanded-hsg-layout.json'));

it('AC-INT-27: 323거점·585길·설명 정본과 D-096의 비소유 분류를 읽는다', () => {
  expect(map.sites).toHaveLength(323);
  expect(map.routes).toHaveLength(585);
  // 설명 정본에는 4판에서 더한 관문도 있다.
  const { descriptions } = read('resources/map/san10-expanded-descriptions.json');
  for (const site of map.sites) expect(site.description).toBe(descriptions[site.id]);
  const extra = Object.keys(descriptions).filter((id) => !map.sites.some((site) => site.id === id));
  expect(extra.sort()).toEqual(
    fourth.sites
      .filter((site) => site.kind === 'PASS' && !map.sites.some(({ id }) => id === site.id))
      .map((site) => site.id)
      .sort(),
  );
  expect(map.sites.every((site) => (site.description?.length ?? 0) <= 600)).toBe(true);
  expect(map.sites.filter((site) => site.kind === 'FIELD')).toHaveLength(38);
  expect(operationalAnchors(map)).toHaveLength(323);
  expect(
    operationalAnchors(map).every((site) => site.kind !== 'CITY' || [1, 2, 4, 5, 6, 7, 8, 9].includes(site.level)),
  ).toBe(true);
  const publicMap = publicGeographySchema.parse(operationalMapDisplay(map));
  for (const site of publicMap.sites) {
    expect(site).not.toHaveProperty('initial');
    expect(site).not.toHaveProperty('max');
    expect(site).not.toHaveProperty('nationId');
    if (site.siteLevel !== undefined && [0, 3].includes(site.siteLevel)) expect(site).not.toHaveProperty('anchorKey');
  }
  expect(publicMap.sites.find((site) => site.name === '강유')).toMatchObject({ kind: 'FIELD' });
  for (const name of ['역양', '주제', '합포', '주천', '오원', '음평', '남안'])
    expect(map.sites.find((site) => site.name === name)).toMatchObject({ kind: 'CITY', level: 5 });
  expect(map.sites.find((site) => site.name === '한가')).toMatchObject({ level: 2 });
  expect(map.sites.find((site) => site.name === '이주')).toMatchObject({ level: 4, region: 16 });
  for (const rename of read('resources/map/san10-expanded-site-edits.json').renames) {
    expect(map.sites.some((site) => site.name === rename.from)).toBe(false);
    expect(map.sites.some((site) => site.name === rename.to)).toBe(true);
  }
  for (const move of read('resources/map/san10-expanded-site-moves.json').moves)
    expect(map.sites.find((site) => site.id === move.id)?.position).toEqual(move.to);
});

it('D-124: 4판은 3판 거점을 모두 지키고 관문 11곳과 항구 53곳을 더한다', () => {
  const count = (kind: string) => fourth.sites.filter((site) => site.kind === kind).length;
  expect([count('CITY'), count('PASS'), count('FIELD'), count('PORT')]).toEqual([277, 19, 38, 53]);
  expect(fourth.routes).toHaveLength(520);
  for (const site of map.sites) {
    const kept = fourth.sites.find(({ id }) => id === site.id)!;
    expect({ ...kept, position: null }).toEqual({ ...site, position: null });
  }
  for (const { position } of fourth.sites) {
    expect(position.x).toBeGreaterThan(0);
    expect(position.x).toBeLessThan(1400);
    expect(position.y).toBeGreaterThan(0);
    expect(position.y).toBeLessThan(1000);
  }
  const byId = new Map(fourth.sites.map((site) => [site.id, site]));
  for (const route of fourth.routes) {
    // 굽은 길은 두 거점 가까이에서 시작하고 끝난다.
    const ends = [route.path?.at(0), route.path?.at(-1)];
    [route.from, route.to].forEach((id, index) => {
      const { x, y } = byId.get(id)!.position;
      const end = ends[index];
      if (end) expect(Math.hypot(end[0] - x, end[1] - y)).toBeLessThan(12);
    });
  }
});

it.each([
  ['3판', map, '음평'],
  ['4판', fourth, '음평 샛길'],
] as const)(
  'AC-INT-27: %s의 전체 전략 거점을 양방향으로 연결하고 육로와 물길을 따로 보존한다',
  (_edition, map, fork) => {
    const graph = compileOperationalGraph(map);
    const byKey = new Map(graph.map((row) => [row.cityKey, row]));
    for (const origin of graph) {
      const seen = new Set([origin.cityKey]),
        queue = [origin.cityKey];
      for (let i = 0; i < queue.length; i++)
        for (const key of byKey.get(queue[i]!)!.connections)
          if (!seen.has(key)) {
            seen.add(key);
            queue.push(key);
          }
      expect(seen.size).toBe(graph.length);
      for (const key of origin.connections) expect(byKey.get(key)!.connections).toContain(origin.cityKey);
    }
    expect(new Set(map.routes.map((route) => route.mode))).toEqual(new Set(['LAND', 'FORD', 'RIVER', 'SEA']));
    const pairs = new Map<string, Set<string>>();
    for (const route of map.routes) {
      const key = [route.from, route.to].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, new Set());
      pairs.get(key)!.add(route.mode);
    }
    expect([...pairs.values()].some((modes) => modes.has('LAND') && modes.has('RIVER'))).toBe(true);
    const names = new Map(map.sites.map((site) => [site.name, site.id]));
    for (const [from, to] of [
      ['음평', '음평 샛길'],
      ['음평 샛길', '강유'],
      ['강유', '면죽관'],
      // 검각으로 가는 길이 갈라지는 곳이다.
      [fork, '검각'],
    ])
      expect(
        map.routes.some(
          (route) =>
            [route.from, route.to].includes(names.get(from!)!) && [route.from, route.to].includes(names.get(to!)!),
        ),
      ).toBe(true);
  },
);

it('AC-INT-27: 표식 경유는 방향·활성 상태를 지키고 다음 전략 거점에서 멈춘다', () => {
  const sample = structuredClone(map);
  delete sample.capturableFields;
  for (const site of sample.sites)
    if (site.kind === 'FIELD') {
      delete site.anchorKey;
      delete site.region;
    }
  const [a, b, c] = sample.sites.filter((site) => isStrategicSite(sample, site));
  const marker = sample.sites.find((site) => site.kind === 'FIELD')!;
  sample.sites = [a!, b!, c!, marker];
  for (const site of sample.sites) if (site.kind === 'CITY') delete site.parentCityKey;
  sample.routes = [
    { id: 'route:a', from: a!.id, to: marker.id, mode: 'SEA', direction: 'FORWARD', enabled: true },
    { id: 'route:b', from: marker.id, to: b!.id, mode: 'LAND', direction: 'BOTH', enabled: true },
    { id: 'route:c', from: b!.id, to: c!.id, mode: 'LAND', direction: 'BOTH', enabled: true },
    { id: 'route:disabled', from: a!.id, to: c!.id, mode: 'LAND', direction: 'BOTH', enabled: false },
  ];
  const graph = new Map(compileOperationalGraph(sample).map((row) => [row.siteId, row]));
  expect(graph.get(a!.id)!.connections).toEqual([b!.anchorKey]);
  expect(graph.get(b!.id)!.connections).toEqual([c!.anchorKey]);
  expect(graph.get(c!.id)!.connections).toEqual([b!.anchorKey]);
});

it('AC-INT-27: 새 지도 월드의 재생 원장·종류 재적재와 초기 해시가 일치한다', () => {
  const scenario = { ...read('resources/scenario/san10-empty.json'), requiredMap: map.id };
  const materials = {
    map,
    scenario,
    unitSet: read('resources/unitset/expanded.json'),
    statRules: read('resources/scenario/five-stats.json'),
    portraitMap: { portraits: {} },
  };
  expect(validateWorldResources(materials).status).toBe('pass');
  const create = () => {
    const value = buildInitialWorld({ ...materials, seed: 'int27-map', mapKey: 'san10-expanded@3' });
    value.generals = applySexLedger(value);
    return value;
  };
  const initial = create();
  checkOperationalProfile(initial);
  expect(initial.cities).toHaveLength(323);
  expect(providedRuleKeys).toContain('capturable-field-v1');
  const disabled = structuredClone(initial);
  disabled.cities.pop();
  expect(() => checkOperationalProfile(disabled)).toThrow();
  expect(readOperationalMap(map)).toEqual(map);
  expect(initial.cities.every((city) => city.nationId === null)).toBe(true);
  expect(attachOperationalKinds(initial.cities, map)).toEqual(initial.cities);
  expect(readOperationalMap(JSON.parse(JSON.stringify(map)), { initial })).toEqual(map);
  expect(hashState(initial)).toBe(hashState(create()));
  const replay = initialReplayState(initial);
  const reloaded = initialReplayState(JSON.parse(JSON.stringify(initial)));
  expect(settleReplayMonth(replay, initial.seed, TICKS_PER_MONTH)).toEqual(
    settleReplayMonth(reloaded, initial.seed, TICKS_PER_MONTH),
  );
});

it('AC-INT-27: 구판에는 D-096을 추론하지 않고 설명 길이·없는 끝점은 거절한다', () => {
  const old = operationalMapSchema.parse(read('resources/map/san10.json'));
  expect(compileOperationalGraph(old)).toHaveLength(155);
  expect(compileOperationalGraph(old).reduce((n, row) => n + row.connections.length, 0)).toBe(382);
  expect(publicGeographySchema.parse(operationalMapDisplay(old))).toEqual(publicGeographySchema.parse(old));
  const bad = structuredClone(map);
  bad.sites[0]!.description = '가'.repeat(601);
  expect(operationalMapSchema.safeParse(bad).success).toBe(false);
  bad.sites[0]!.description = '';
  bad.routes[0]!.to = 'field:missing';
  expect(operationalMapSchema.safeParse(bad).success).toBe(false);
  const noEconomy = structuredClone(map);
  for (const site of noEconomy.sites) if (site.kind === 'CITY') site.level = 2;
  expect(operationalMapSchema.safeParse(noEconomy).success).toBe(false);
});
