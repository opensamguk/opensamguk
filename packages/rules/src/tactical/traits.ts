import { z } from 'zod';
import { BALANCE } from '../balance';
import { recordSiegeContribution } from '../battle/cityConflict';
import { rngFor } from '@opensamguk/shared';
import type { BattleInput, simulateBattle } from '../battle/simulate';
import { battleTacticsStats } from '../battle/tactics';
import { combatSpecialty, combatSpecialtyKey } from '../general/combatSpecialty';
import { applyBattleLoot, equipmentBattleEffects, equipmentBattleEffectsSchema } from '../equipment/battle';
import { battleToolBoost, consumeBattleTool } from '../equipment/morale';
import { personalityEffects } from '../general/personality';
import { addGeneralProficiency } from '../general/proficiency';
import { heritageBenefitsSchema } from '../heritage/benefits';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import { recordWarCasualties } from '../monthly/warIncome';
import type { BattleState, BattleUnitState } from './state';

/** 한 턴에 먹는 군량이다. 싣는 양과 먹는 양을 같은 값으로 센다. */
export const unitRicePerTurn = (unit: DeepReadonly<BattleUnitState>) =>
  Math.ceil(unit.troops * BALANCE.BATTLE_RICE_PER_CREW * (unit.combat.traits?.equipment?.riceFactor ?? 1));

const n = z.number().int().nonnegative();
// 전장을 열 때의 장수 전투 자질이다. 전투 도중 장수가 바뀌어도 같은 값으로 재생한다.
// 이 값이 없는 옛 전투는 자질 없이 이어 간다.
export const combatTraitsSchema = z.object({
  armType: n,
  stats: z.object({ leadership: n, strength: n, intel: n }).optional(),
  proficiency: z.record(z.string(), n).optional(),
  specialty: z.string().optional(),
  heritage: heritageBenefitsSchema.optional(),
  readiness: z.object({ train: z.number().optional(), morale: z.number().optional() }).optional(),
  // 전장을 열 때의 승리 수, 부상, 명품 효과와 지닌 전투 도구
  wins: n.optional(),
  injury: n.max(100).optional(),
  equipment: equipmentBattleEffectsSchema.optional(),
  tool: z.object({ key: z.string(), morale: n.optional(), train: n.optional() }).optional(),
  snipeTool: z.string().optional(),
});
type CombatTraits = z.infer<typeof combatTraitsSchema>;

export function combatTraits(
  armType: number,
  general: DeepReadonly<InitialGeneral> | null,
  world: WorldView,
): CombatTraits {
  if (!general) return { armType };
  const equipment = equipmentBattleEffects(world, general.id);
  const boost = battleToolBoost(world, general.id);
  const tool = world.equipment?.generals[String(general.id)]?.tool?.key;
  const specialty = combatSpecialtyKey(general);
  const { train, morale } = personalityEffects(general.personality) ?? {};
  return {
    armType,
    stats: battleTacticsStats(general),
    ...(general.proficiency ? { proficiency: { ...general.proficiency } } : {}),
    ...(specialty ? { specialty } : {}),
    ...(general.battleWins ? { wins: general.battleWins } : {}),
    injury: general.injury,
    ...(equipment ? { equipment } : {}),
    ...(tool && boost ? { tool: { key: tool, ...boost } } : {}),
    ...(tool === 'tool_06' && equipment?.snipe ? { snipeTool: tool } : {}),
    ...(general.heritageBenefits ? { heritage: { ...general.heritageBenefits } } : {}),
    ...(train === undefined && morale === undefined
      ? {}
      : { readiness: { ...(train === undefined ? {} : { train }), ...(morale === undefined ? {} : { morale }) } }),
  };
}

// 이 상대와 처음 맞붙는지에 따라 저격과 부상 판정을 걸러 낸다. 도구로 하는 저격은 전투에 한 번뿐이다.
function fighting(unit: BattleUnitState, opponentId: number, sideMorale: number) {
  const traits = unit.combat.traits;
  const morale = Math.min(100, sideMorale + (traits?.tool?.morale ?? 0));
  const train = Math.min(100, unit.train + (traits?.tool?.train ?? 0));
  if (!traits) return { morale, train };
  const met = unit.met?.includes(opponentId) ?? false;
  let specialty = combatSpecialty(traits.specialty, traits.wins);
  if (met && specialty?.snipe) {
    const { snipe, ...rest } = specialty;
    void snipe;
    specialty = rest;
  }
  let equipment = traits.equipment;
  if (equipment) {
    const { snipe, ...rest } = equipment;
    const spent = traits.snipeTool && unit.snipeToolUsed;
    equipment = {
      ...rest,
      ...(snipe && !met && !spent ? { snipe } : {}),
      ...(met ? { protectsFromBattleInjury: true as const } : {}),
    };
  }
  return { morale, train, traits, specialty, equipment, injury: currentInjury(unit) };
}

function currentInjury(unit: BattleUnitState) {
  const before = unit.healed ? 0 : (unit.combat.traits?.injury ?? 0);
  return Math.min(80, before + unit.injury);
}

export function attackingForce(
  unit: BattleUnitState,
  opponentId: number,
  sideMorale: number,
): Pick<BattleInput, 'attacker'> & Partial<BattleInput> {
  const { morale, train, traits, specialty, equipment, injury } = fighting(unit, opponentId, sideMorale);
  const attacker = { crew: unit.troops, crewType: unit.crewType, train, atmos: morale };
  if (!traits) return { attacker };
  return {
    attacker,
    attackerProficiency: traits.proficiency,
    attackerSpecialty: specialty,
    attackerHeritage: traits.heritage,
    attackerReadiness: traits.readiness as BattleInput['attackerReadiness'],
    attackerEquipment: equipment,
    ...(traits.injury === undefined ? {} : { attackerInjury: injury }),
    ...(traits.stats ? { attackerTactics: traits.stats } : {}),
  };
}

export function defendingForce(
  unit: BattleUnitState,
  opponentId: number,
  sideMorale: number,
): Pick<BattleInput, 'defender'> & Partial<BattleInput> {
  const { attacker, ...rest } = attackingForce(unit, opponentId, sideMorale);
  return {
    defender: attacker,
    ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key.replace(/^attacker/, 'defender'), value])),
  };
}

type Side = 'attacker' | 'defender';
/** 교전 하나가 끝난 뒤 저격, 부상, 치료를 부대에 남기고 전투 기록에 붙일 말을 돌려준다. */
export function recordEncounter(
  unit: BattleUnitState,
  side: Side,
  opponentId: number,
  result: ReturnType<typeof simulateBattle>,
): string[] {
  const notes: string[] = [];
  const traits = unit.combat.traits;
  if (result.phases?.some((phase) => phase[`${side}Sniped`])) notes.push(`${unit.generalName} 저격`);
  if (result[`${side}Sniped`] && traits?.snipeTool) unit.snipeToolUsed = true;
  const injury = result[`${side}Injury`];
  if (injury !== undefined && traits?.injury !== undefined) {
    // 앞선 부상보다 가벼워졌으면 도중에 치료한 것이다. 치료한 뒤 다시 다쳤을 수도 있다.
    if (injury < currentInjury(unit)) {
      unit.healed = true;
      unit.injury = injury;
      notes.push(`${unit.generalName} 부상 치료`);
    } else if (injury > currentInjury(unit)) {
      unit.injury = injury - (unit.healed ? 0 : traits.injury);
      notes.push(`${unit.generalName} 부상`);
    }
  }
  if (traits && !unit.met?.includes(opponentId)) unit.met = [...(unit.met ?? []), opponentId];
  return notes;
}

// 전투를 마칠 때 한 번 처리한다. 실제로 싸운 장수만 도구를 쓰고, 맞붙은 장수끼리 약탈한다.
export function settleBattleItems(state: WorldState, battle: BattleState): string[] {
  const alive = (id: number | null) => {
    const general = id === null ? undefined : state.generals[id];
    return general && general.removedAt === undefined ? general : undefined;
  };
  const loot: string[] = [];
  const done = new Set<string>();
  for (const unit of battle.units.filter((row) => row.side === 'attack')) {
    const attacker = alive(unit.commanderId);
    if (!attacker) continue;
    for (const target of battle.units.filter((row) => row.side === 'defend' && unit.met?.includes(row.id))) {
      const defender = alive(target.commanderId);
      const pair = `${unit.commanderId}:${target.commanderId}`;
      if (!defender || done.has(pair)) continue;
      done.add(pair);
      const rng = rngFor(battle.seed, 'tactical', battle.rulesVersion, battle.id, pair, 'loot');
      const text = applyBattleLoot(state, attacker, defender, rng);
      if (text) loot.push(text);
    }
  }
  const used = new Set<number>();
  for (const unit of battle.units) {
    const general = alive(unit.commanderId);
    if (!general || !unit.met?.length || used.has(general.id)) continue;
    const held = state.equipment?.generals[general.id]?.tool?.key;
    const spent = unit.combat.traits?.tool?.key ?? (unit.snipeToolUsed ? unit.combat.traits?.snipeTool : undefined);
    if (!spent || held !== spent) continue;
    used.add(general.id);
    consumeBattleTool(state, general.id);
  }
  return loot;
}

/** 장수의 몸과 지닌 저격 도구는 하나뿐이다. 한 부대에서 다치거나 낫거나 도구를 쓰면 같은 장수가 이끄는 부대에 모두 옮긴다. */
export function shareCommanderState(units: readonly BattleUnitState[], unit: BattleUnitState) {
  if (unit.commanderId === null) return;
  for (const other of units) {
    if (other === unit || other.commanderId !== unit.commanderId) continue;
    other.injury = unit.injury;
    if (unit.healed) other.healed = true;
    if (unit.snipeToolUsed) other.snipeToolUsed = true;
  }
}

export function recordInflicted(unit: BattleUnitState, damage: number, siege = false) {
  if (!unit.combat.traits || damage <= 0) return;
  const key = siege ? 'siegeDamage' : 'inflicted';
  unit[key] = (unit[key] ?? 0) + damage;
}

// 즉시 해결하는 출병과 같은 전쟁 사상자, 병종 숙련, 공성 기여를 전장 정산에 한 번 반영한다.
export function settleBattleGrowth(state: WorldState, battle: BattleState) {
  const units = battle.units.filter((unit) => unit.combat.traits);
  if (!units.length) return;
  const casualties = units.reduce((sum, unit) => sum + unit.troopsMax - unit.troops, 0);
  const source = units.find((unit) => unit.side === 'attack')?.originCityKey;
  if (source !== undefined && state.cities[source])
    recordWarCasualties(state, source, battle.targetCityKey, casualties);
  for (const unit of units) {
    const general = unit.commanderId === null ? undefined : state.generals[unit.commanderId];
    if (!general || general.removedAt !== undefined) continue;
    addGeneralProficiency(
      general,
      unit.combat.traits!.armType,
      (unit.inflicted ?? 0) * (unit.side === 'attack' ? 1 : 0.8),
    );
    addGeneralProficiency(general, 5, unit.siegeDamage ?? 0);
  }
  const siegeDamage = units.reduce((sum, unit) => sum + (unit.siegeDamage ?? 0), 0);
  if (siegeDamage && battle.sides.attack.nationId !== null)
    recordSiegeContribution(state.cities[battle.targetCityKey]!, battle.sides.attack.nationId, siegeDamage);
}
