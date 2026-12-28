import { describe, expect, it } from 'vitest';
import { tacticalFixture, testUnits } from '../../test/tacticalFixture';
import { initialEquipment } from '../equipment/state';
import { TEST_EQUIPMENT_CONFIG } from '../equipment/testFixture';
import { fightingSpecialty } from '../general/combatSpecialty';
import type { WorldState } from '../model/world';
import { closeCouncil, resolveBattleTurn } from './battle';
import type { BattleState } from './state';
import { tacticalBattleReports } from '../campaign/attack';
import { resolveFire } from './environment';
import { attackingForce, recordEncounter, shareCommanderState, unitRicePerTurn } from './traits';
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

  it('저격 도구 하나는 같은 장수가 이끄는 모든 부대가 함께 한 번만 쓴다', () => {
    const { battle } = fight((state) => {
      state.equipment!.generals['1'] = { tool: { key: 'tool_06', charges: 1 } };
    });
    battle.units.push({ ...structuredClone(battle.units[0]!), id: 3, x: 0, y: 5 });
    expect(attackingForce(battle.units[2]!, 2, 100).attackerEquipment).toHaveProperty('snipe');
    const second = exchange(battle).units.find((unit) => unit.id === 3)!;
    expect(second.snipeToolUsed).toBe(true);
    expect(attackingForce(second, 2, 100).attackerEquipment).not.toHaveProperty('snipe');
  });

  it('군량을 더 먹는 명품을 지닌 부대는 그만큼 더 싣는다', () => {
    const plain = fight(() => {}).battle.sides.attack.riceOwners[0]!.remaining;
    const { battle } = fight((state) => {
      state.equipment!.generals['1'] = { horse: 'horse_07_백상' };
    });
    expect(battle.units[0]!.combat.traits!.equipment!.riceFactor).toBeGreaterThan(1);
    const loaded = battle.sides.attack.riceOwners[0]!.remaining;
    expect(loaded).toBe(unitRicePerTurn(battle.units[0]!) * 30);
    expect(loaded).toBeGreaterThan(plain);
  });

  it('부상을 막는 특기를 지닌 장수는 불에 타도 다치지 않는다', () => {
    const burn = (special: string) => {
      let injury = 0;
      for (let seed = 0; seed < 30; seed++) {
        const { battle } = fight((state) => {
          state.generals[1]!.combatSpecial = special;
          state.campaign!.seed = `fire-${seed}`;
        });
        const [unit] = battle.units;
        battle.weather = 'clear';
        battle.burningCells = [{ x: unit!.x, y: unit!.y }];
        resolveFire(battle, []);
        expect(unit!.troops).toBeLessThan(unit!.troopsMax);
        injury += unit!.injury;
      }
      return injury;
    };
    expect(burn('기병')).toBeGreaterThan(0);
    expect(burn('호신')).toBe(0);
  });

  it('정산 보고는 맞붙은 장수끼리의 피해를 한 줄로 모으고 취소한 전투는 남기지 않는다', () => {
    const { world, battle } = fight(() => {});
    const after = exchange(exchange(battle));
    after.phase = 'ended';
    after.result = 'defend';
    world.campaign!.tactical!.battles = [after];
    const before = structuredClone(world);
    settleTacticalBattle(world, after);
    const report = tacticalBattleReports(before, world, after.id, 101);
    const [attacker, defender] = after.units;
    expect(report.generalEngagements).toEqual([
      {
        attackerId: 1,
        defenderId: 2,
        attackerLoss: attacker!.troopsMax - attacker!.troops,
        defenderLoss: defender!.troopsMax - defender!.troops,
        winnerId: null,
      },
    ]);
    expect(tacticalBattleReports(before, world, after.id, 101, true).generalEngagements).toBeUndefined();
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

  it('AC-INT-32-5 여러 부대를 이끄는 장수의 부상과 치료는 모든 부대에 함께 남는다', () => {
    const { world, battle } = fight((state) => {
      state.generals[1]!.injury = 40;
    });
    battle.units.push({ ...structuredClone(battle.units[0]!), id: 3, x: 0, y: 5 });
    const [first, , second] = battle.units as [BattleState['units'][number], unknown, BattleState['units'][number]];
    const meet = (unit: typeof first, attackerInjury: number) => {
      recordEncounter(unit, 'attacker', 2, { attackerInjury } as unknown as Parameters<typeof recordEncounter>[3]);
      shareCommanderState(battle.units, unit);
    };
    const injuries = () => [first, second].map((unit) => attackingForce(unit, 2, 100).attackerInjury);
    meet(first, 55);
    expect(injuries()).toEqual([55, 55]);
    meet(second, 0);
    expect(injuries()).toEqual([0, 0]);
    meet(first, 5);
    end(world, battle, 'defend');
    expect(world.generals[1]!.injury).toBe(5);
  });

  it('AC-INT-32-5 교전과 불로 다치면 같은 장수의 다른 부대도 다친 채 싸운다', () => {
    const sniped = fight((state) => {
      state.equipment!.generals['1'] = { tool: { key: 'tool_06', charges: 1 } };
    }).battle;
    sniped.units.push({ ...structuredClone(sniped.units[1]!), id: 3, x: 0, y: 5 });
    const [, defender, other] = exchange(sniped).units;
    expect(defender!.injury).toBeGreaterThanOrEqual(20);
    expect(other!.injury).toBe(defender!.injury);
    let burned = 0;
    for (let seed = 0; seed < 30; seed++) {
      const { battle } = fight((state) => {
        state.campaign!.seed = `fire-${seed}`;
      });
      battle.units.push({ ...structuredClone(battle.units[0]!), id: 3, x: 0, y: 5 });
      battle.weather = 'clear';
      battle.burningCells = [{ x: battle.units[0]!.x, y: battle.units[0]!.y }];
      resolveFire(battle, []);
      expect(battle.units[2]!.injury).toBe(battle.units[0]!.injury);
      burned += battle.units[0]!.injury;
    }
    expect(burned).toBeGreaterThan(0);
  });

  it('AC-INT-32-5 다른 전투로 나라가 망해 함께 끝난 전투는 전적에 세지 않고 잃은 병력의 주인만 남긴다', () => {
    const { world, battle } = fight(() => {});
    const after = exchange(battle);
    Object.assign(after, { phase: 'ended', result: 'defend', reason: '참가 국가 멸망' });
    world.campaign!.tactical!.battles = [after];
    const before = structuredClone(world);
    settleTacticalBattle(world, after, 100, true);
    const report = tacticalBattleReports(before, world, after.id, 101);
    expect(report.generalEngagements).toBeUndefined();
    expect(report.battleAwards).toEqual([]);
    expect(report.battleLossOwnerIds).toEqual([1, 2]);
  });

  it('AC-INT-32-5 수비병과 싸워 병력을 잃은 부대의 주인도 남긴다', () => {
    const { world, battle } = fight(() => {});
    const after = exchange(battle);
    Object.assign(after, { phase: 'ended', result: 'defend' });
    // 수비병은 주인과 지휘관이 없는 부대다.
    Object.assign(after.units[1]!, { ownerId: null, commanderId: null, sourceId: null });
    after.sides.defend.commanderId = null;
    world.campaign!.tactical!.battles = [after];
    const before = structuredClone(world);
    settleTacticalBattle(world, after);
    const report = tacticalBattleReports(before, world, after.id, 101);
    expect(report.generalEngagements).toEqual([]);
    expect(report.battleLossOwnerIds).toEqual([1]);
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
