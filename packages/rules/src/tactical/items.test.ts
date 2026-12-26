import { describe, expect, it } from 'vitest';
import { tacticalFixture, testUnits } from '../../test/tacticalFixture';
import { initialEquipment } from '../equipment/state';
import { TEST_EQUIPMENT_CONFIG } from '../equipment/testFixture';
import { fightingSpecialty } from '../general/combatSpecialty';
import type { WorldState } from '../model/world';
import { closeCouncil, resolveBattleTurn } from './battle';
import type { BattleState } from './state';
import { attackingForce, recordEncounter } from './traits';
import { openTacticalBattle, settleTacticalBattle } from './world';

const config = {
  ...TEST_EQUIPMENT_CONFIG,
  treatmentTool: true,
  moraleTool: true,
  rareEquipment: true,
  rareTools: true,
  fullRareEquipment: true,
} as const;

function fight(change: (world: WorldState) => void) {
  const { world } = tacticalFixture();
  world.campaign!.tactical!.battles = [];
  world.equipment = initialEquipment(config);
  change(world);
  const battle = openTacticalBattle(
    world,
    200,
    world.campaign!.units.slice(0, 1),
    world.campaign!.units.slice(1),
    2,
    testUnits,
  );
  closeCouncil(battle);
  battle.units[1]!.x = battle.units[0]!.x + 1;
  battle.units[1]!.y = battle.units[0]!.y;
  return { world, battle };
}
const exchange = (battle: BattleState) =>
  resolveBattleTurn(
    battle,
    [
      { unitId: 1, action: { kind: 'attack', target: 2 } },
      { unitId: 2, action: { kind: 'hold' } },
    ],
    testUnits,
  );
function end(world: WorldState, battle: BattleState, result: 'attack' | 'defend') {
  battle.phase = 'ended';
  battle.result = result;
  world.campaign!.tactical!.battles = [battle];
  settleTacticalBattle(world, battle);
}

describe('AC-INT-32-5 전장의 특기, 명품, 도구', () => {
  it('무쌍은 쌓은 승리의 로그만큼 피해를 늘리고 받는 피해를 줄인다', () => {
    const at = (battleWins: number) => fightingSpecialty({ special: '무쌍', battleWins })!;
    expect(at(0)).toMatchObject({ dealt: [1.05, 1.05], taken: [0.98, 0.98] });
    expect(at(5)).toMatchObject({ dealt: [1.05, 1.05], taken: [0.98, 0.98] });
    expect(at(10).dealt![0]).toBeCloseTo(1.1);
    expect(at(10).taken![0]).toBeCloseTo(0.96);
    expect(at(40).dealt![1]).toBeCloseTo(1.2);
    expect(at(40).taken![1]).toBeCloseTo(0.92);
    expect(fightingSpecialty({ special: '기병', battleWins: 40 })).toEqual(fightingSpecialty({ special: '기병' }));
  });

  it('총대장이 이기면 승리를 세고 취소한 전투는 세지 않는다', () => {
    const won = tacticalFixture();
    end(won.world, won.battle, 'defend');
    expect(won.world.generals[2]!.battleWins).toBe(1);
    expect(won.world.generals[1]).not.toHaveProperty('battleWins');
    const cancelled = tacticalFixture();
    cancelled.battle.phase = 'ended';
    cancelled.battle.result = 'defend';
    settleTacticalBattle(cancelled.world, cancelled.battle, 100, true);
    expect(cancelled.world.generals[2]).not.toHaveProperty('battleWins');
  });

  it('저격 도구는 처음 맞붙을 때 한 번 쓰고 부상을 정산 때 남긴다', () => {
    const { world, battle } = fight((state) => {
      state.equipment!.generals['1'] = { tool: { key: 'tool_06', charges: 1 } };
    });
    const first = exchange(battle);
    const [attacker, defender] = first.units as [BattleState['units'][number], BattleState['units'][number]];
    expect(attacker).toMatchObject({ met: [2], snipeToolUsed: true });
    expect(defender.injury).toBeGreaterThanOrEqual(20);
    expect(first.records.at(-1)!.events.find((event) => event.kind === 'attack')!.text).toContain('저격');
    expect(attackingForce(attacker, 2, 100).attackerEquipment).not.toHaveProperty('snipe');
    expect(attackingForce(attacker, 9, 100).attackerEquipment).not.toHaveProperty('snipe');
    expect(world.equipment!.generals['1']!.tool).toBeDefined();
    end(world, first, 'defend');
    expect(world.generals[2]!.injury).toBe(defender.injury);
    expect(world.equipment!.generals['1']?.tool).toBeUndefined();
  });

  it('사기 도구는 싸운 장수만 쓰고, 싸우지 않은 전투에서는 남는다', () => {
    const drink = (state: WorldState) => {
      state.equipment!.generals['1'] = { tool: { key: 'tool_02', charges: 1 } };
    };
    const idle = fight(drink);
    end(idle.world, idle.battle, 'defend');
    expect(idle.world.equipment!.generals['1']!.tool!.key).toBe('tool_02');
    const used = fight(drink);
    expect(attackingForce(used.battle.units[0]!, 2, 60).attacker.atmos).toBe(90);
    const after = exchange(used.battle);
    end(used.world, after, 'defend');
    expect(used.world.equipment!.generals['1']?.tool).toBeUndefined();
  });

  it('치료한 장수는 전투 전의 부상까지 낫고 다시 다치면 그만큼만 남는다', () => {
    const { world, battle } = fight((state) => {
      state.generals[1]!.injury = 40;
      state.generals[1]!.special = '의술';
    });
    const unit = battle.units[0]!;
    const result = (attackerInjury: number) => ({ attackerInjury }) as unknown as Parameters<typeof recordEncounter>[3];
    expect(attackingForce(unit, 2, 100).attackerInjury).toBe(40);
    expect(recordEncounter(unit, 'attacker', 2, result(0))).toEqual([`${unit.generalName} 부상 치료`]);
    expect(attackingForce(unit, 2, 100).attackerInjury).toBe(0);
    expect(recordEncounter(unit, 'attacker', 2, result(15))).toEqual([`${unit.generalName} 부상`]);
    end(world, battle, 'defend');
    expect(world.generals[1]!.injury).toBe(15);
  });

  it('약탈 도구를 지닌 장수는 맞붙은 상대의 금과 쌀을 빼앗고 총량은 그대로다', () => {
    let looted = 0;
    for (let seed = 0; seed < 12; seed++) {
      const { world, battle } = fight((state) => {
        state.equipment!.generals['1'] = { tool: { key: 'tool_07', charges: 1 } };
        state.campaign!.seed = `loot-${seed}`;
        for (const id of [1, 2]) state.generals[id]!.gold = 10_000;
      });
      const after = exchange(battle);
      const total = () => world.generals[1]!.gold + world.generals[2]!.gold;
      const before = total();
      end(world, after, 'defend');
      expect(total()).toBe(before);
      if (world.generals[1]!.gold > 10_000) {
        looted++;
        expect(after.frames.at(-1)!.events.some((event) => event.text.includes('약탈'))).toBe(true);
      }
      expect(world.equipment!.generals['1']!.tool!.key).toBe('tool_07');
    }
    expect(looted).toBeGreaterThan(0);
  });
});
