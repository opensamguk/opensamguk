// 실제 지도 두 벌의 모든 길을 시험에서 읽는다. 게임 규칙은 파일을 읽지 않는다.
// eslint-disable-next-line no-restricted-imports
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tacticalFixture, testUnits } from '../../test/tacticalFixture';
import { buildSupplyLedger, type SupplyLedger } from '../campaign/supply';
import type { CampaignUnitState } from '../campaign/state';
import type { WorldState } from '../model/world';
import type { OperationalMapResource } from '../world/map/operational';
import { closeCouncil, resolveBattleTurn } from './battle';
import { tacticalBattleSchema } from './state';
import { openTacticalBattle } from './world';

const readMap = (name: string): OperationalMapResource =>
  JSON.parse(readFileSync(new URL(`../../../../resources/map/${name}.json`, import.meta.url), 'utf8'));

type StrategicSite = Extract<OperationalMapResource['sites'][number], { anchorKey: number }>;
const isStrategic = (site: OperationalMapResource['sites'][number]): site is StrategicSite => 'anchorKey' in site;

function mapWorld(name: string) {
  const { world } = tacticalFixture();
  const map = readMap(name),
    ledger = buildSupplyLedger(map);
  const city = structuredClone(world.cities[1]!);
  world.cities = Object.fromEntries(
    map.sites.filter(isStrategic).map((site) => [
      site.anchorKey,
      {
        ...city,
        cityKey: site.anchorKey,
        name: site.name,
        kind: site.kind,
        level: 'level' in site ? site.level : 3,
        ...site.position,
      },
    ]),
  ) as WorldState['cities'];
  delete world.cityResources;
  const routes = new Map(ledger.routes.map((route) => [`${route.from}:${route.to}`, route]));
  return { world, ledger, routes: [...routes.values()] };
}

// 공격 장수 1과 수비 장수 2가 이끄는 부대를 주어진 수만큼 만든다.
function troops(count: number, side: 'attack' | 'defend'): CampaignUnitState[] {
  const owner = side === 'attack' ? 1 : 2;
  return Array.from({ length: count }, (_, index) => ({
    id: owner * 1000 + index,
    ownerId: owner,
    commanderId: owner,
    troops: 100 + index,
    crewType: 1100,
    train: 100,
    atmos: 100,
  }));
}
function open(world: WorldState, route: SupplyLedger['routes'][number], attack: number, defend: number) {
  world.generals[1]!.cityKey = route.from;
  world.generals[2]!.cityKey = route.to;
  world.cities[route.from]!.nationId = 1;
  world.cities[route.to]!.nationId = 2;
  delete world.campaign!.tactical;
  return openTacticalBattle(world, 100, troops(attack, 'attack'), troops(defend, 'defend'), route.to, testUnits);
}

describe('AC-INT-31-1 전장 배치', () => {
  it.each([
    ['san10', 382],
    ['san10-expanded', 1134],
  ])(
    '%s의 이어진 거점 %i쌍은 부대 수와 관계없이 모두 전장을 연다',
    (name, count) => {
      const { world, ledger, routes } = mapWorld(name);
      expect(routes).toHaveLength(count);
      const failed: string[] = [];
      for (const route of routes) {
        // 전장 칸은 그 길이 정한다. 다른 길의 칸까지 매번 겹쳐 보면 전수 검사가 느려 뺀다.
        world.campaign!.supplyLedger = { ...ledger, routes: [route] };
        for (const [attack, defend] of [
          [1, 0],
          [1, 1],
          [25, 25],
        ] as const)
          try {
            const battle = open(world, route, attack, defend);
            const spots = new Set(battle.units.map((unit) => `${unit.x}:${unit.y}`));
            if (spots.size !== battle.units.length || battle.units.length !== Math.min(40, attack + defend))
              failed.push(`${route.routeId} ${attack}대${defend}: 배치 겹침`);
          } catch (error) {
            failed.push(`${route.routeId} ${attack}대${defend}: ${(error as Error).message}`);
          }
      }
      expect(failed).toEqual([]);
    },
    60_000,
  );

  function shortWorld(size: number) {
    const { world } = tacticalFixture();
    const route = world.campaign!.supplyLedger!.routes[0]!;
    route.segments[0]!.cells = route.segments[0]!.cells.slice(0, size);
    return { world, route };
  }
  it('짧은 길은 같은 입력에서 늘 같은 전장으로 넓히고 저장 형식을 지킨다', () => {
    const { world, route } = shortWorld(2);
    const battle = open(world, route, 8, 6);
    expect(open(world, route, 8, 6)).toEqual(battle);
    expect(() => tacticalBattleSchema.parse(JSON.parse(JSON.stringify(battle)))).not.toThrow();
    const gap = (unit: { x: number; y: number }, exit: { x: number; y: number }) =>
      Math.max(Math.abs(unit.x - exit.x), Math.abs(unit.y - exit.y));
    for (const unit of battle.units) {
      const enemy = unit.side === 'attack' ? 'defend' : 'attack';
      expect(gap(unit, battle.exits[unit.side])).toBeLessThan(gap(unit, battle.exits[enemy]));
    }
    expect(battle.bases).toHaveLength(3);
  });
  it('넓힌 전장에서도 수비 없는 거점을 함락할 수 있다', () => {
    const { world, route } = shortWorld(2);
    let battle = open(world, route, 3, 0);
    for (const unit of battle.units) unit.troops = unit.troopsMax = 3000;
    closeCouncil(battle);
    for (let turn = 0; turn < 30 && battle.phase !== 'ended'; turn++) battle = resolveBattleTurn(battle, [], testUnits);
    expect(battle).toMatchObject({ result: 'attack', reason: '거점 점령' });
  });
  it.each(['RIVER', 'SEA'] as const)('육상 부대는 %s 길에서 여울 전장으로 싸운다', (mode) => {
    const { world, route } = shortWorld(6);
    route.segments[0]!.mode = mode;
    const battle = open(world, route, 1, 1);
    expect(battle.board.terrain).toContain('ford');
    expect(battle.board.terrain).not.toContain(mode.toLowerCase());
    expect(battle.sides.attack.morale).toBe(mode === 'SEA' ? 80 : 100);
  });
  it('부대가 40을 넘으면 병력이 많은 부대부터 세우고 남는 자리는 상대가 쓴다', () => {
    const { world, route } = shortWorld(12);
    const count = (attack: number, defend: number) => {
      const battle = open(world, route, attack, defend);
      return (['attack', 'defend'] as const).map((side) => battle.units.filter((unit) => unit.side === side).length);
    };
    expect(count(30, 30)).toEqual([20, 20]);
    expect(count(5, 50)).toEqual([5, 35]);
    expect(count(50, 5)).toEqual([35, 5]);
    const ids = open(world, route, 30, 30).units.map((unit) => unit.id);
    expect(ids).toContain(1029);
    expect(ids).not.toContain(1000);
  });
});
