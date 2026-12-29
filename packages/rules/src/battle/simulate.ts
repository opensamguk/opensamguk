import { criticalDamage, rollBattleTactics, type battleTacticsStats, type PhaseTactic } from './tactics';
import type { HeritageBenefits } from '../heritage/benefits';
import type { CombatSpecialty } from '../general/combatSpecialty';
import type { Rng } from '@opensamguk/shared';
import { proficiencyDamageFactor, type GeneralProficiency } from '../general/proficiency';
import { BALANCE } from '../balance';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { DeepReadonly } from '../model/world';
import type { UnitSetResource } from '../world/resources';
import { applyModifiers, type BattleModifiers } from '../modifiers';
import type { EquipmentBattleEffects } from '../equipment/battle';

export type BattleForce = { crew: number; crewType: number; train: number; atmos: number };
export type BattleInput = {
  attacker: Readonly<BattleForce>;
  defender: Readonly<BattleForce>;
  attackerTech: number;
  defenderTech: number;
  defence?: number;
  openingSkirmish?: boolean;
  siege?: boolean;
  // 수비 쪽이 성문과 성벽이면 병력 자리에 남은 성벽을 넣고 원작 도시 공격식을 쓴다.
  // 사기가 바닥나도 무너질 때까지 피해를 받으며, 지킬 사람이 없으니 반격은 하지 못한다.
  defenderIsStructure?: boolean;
  attackerFirstVolleyUsed?: boolean;
  unitSet: DeepReadonly<UnitSetResource>;
  coefMode?: 'divide' | 'multiply';
  attackerModifiers?: BattleModifiers;
  defenderModifiers?: BattleModifiers;
  recordPhases?: boolean;
  attackerReadiness?: { train?: number; morale?: number } | undefined;
  defenderReadiness?: { train?: number; morale?: number } | undefined;
  attackerProficiency?: Readonly<GeneralProficiency> | undefined;
  defenderProficiency?: Readonly<GeneralProficiency> | undefined;
  attackerSpecialty?: CombatSpecialty | undefined;
  defenderSpecialty?: CombatSpecialty | undefined;
  attackerHeritage?: HeritageBenefits | undefined;
  defenderHeritage?: HeritageBenefits | undefined;
  attackerTactics?: ReturnType<typeof battleTacticsStats>;
  defenderTactics?: ReturnType<typeof battleTacticsStats>;
  attackerEquipment?: EquipmentBattleEffects | undefined;
  defenderEquipment?: EquipmentBattleEffects | undefined;
  attackerInjury?: number;
  defenderInjury?: number;
};

type Unit = DeepReadonly<UnitSetResource['crewTypes'][number]>;
function unit(unitSet: BattleInput['unitSet'], id: number): Unit {
  const result = unitSet.crewTypes.find((u) => u.id === id);
  if (!result) throw new Error('전투 병종이 없습니다.');
  return result;
}
function coefficient(table: Unit['attackCoef'], target: Unit, idFirst: boolean) {
  if (Array.isArray(table)) return 1;
  const values = table as Readonly<Record<string, number>>;
  // 기존 월드는 사용자 병종의 ID 계수도 당시처럼 건너뛴다.
  return (idFirst ? values[String(target.id)] : undefined) ?? values[String(target.armType)] ?? 1;
}
function regionalUnit(unit: Unit) {
  return unit.requirements?.some(
    ({ kind }) => kind === 'regions' || kind === 'legacyCheRegions' || kind === 'cities' || kind === 'citiesWithLevel',
  );
}

// 원작(core2026 WarUnitCity)의 성벽은 수비와 성벽 수치를 (수비 + 성벽 x 9) / 500 + 200으로 줄여 공격과 방어에 함께 쓴다.
const WAR_POWER = 500;
export const fortificationPower = (defence: number, wall: number) => (defence + wall * 9) / 500 + 200;
// 성벽 수비대의 훈련은 시작 해에 60이고 해마다 1씩 올라 110에서 멈춘다.
export const fortificationTrain = (tick: number) =>
  Math.max(60, Math.min(110, 59 + Math.floor(tick / (12 * TICKS_PER_MONTH))));
// 원작 기술은 1000마다 병종의 공격과 방어를 25씩 올린다.
const techAbility = (tech: number) => Math.max(0, Math.min(12, Math.floor(tech / 1000))) * 25;
// 원작은 한 국면 위력이 500 + 내 공격 - 상대 방어이고 내 사기를 곱해 상대 훈련으로 나눈다.
// 우리 전투는 피해가 병력에 비례하므로 500을 성에 붙은 공격 병력의 DAMAGE_FACTOR배로 바꿔 양쪽에 똑같이 쓴다.
function siegePower(
  a: BattleForce,
  b: BattleForce,
  input: BattleInput,
  attackingSide: boolean,
  coef: number,
  morale: number,
) {
  const troops = attackingSide ? a : b,
    crewType = unit(input.unitSet, troops.crewType),
    ability = techAbility(input.attackerTech),
    wall = fortificationPower(input.defence ?? 0, (attackingSide ? b : a).crew);
  const attack = attackingSide ? crewType.attack + ability : wall,
    defence = attackingSide ? wall : (crewType.defence + ability) * ((troops.crew * 30) / 7000 + 70) * 0.01;
  let power = WAR_POWER + attack - defence;
  if (power < 100) power = (Math.max(0, power) + 100) / 2;
  const readiness = attackingSide ? input.defenderReadiness : input.attackerReadiness;
  const train = b.train + (readiness?.train ?? 0);
  return ((troops.crew * BALANCE.DAMAGE_FACTOR * power) / WAR_POWER) * coef * (morale / Math.max(20, train));
}
function damage(a: BattleForce, b: BattleForce, input: BattleInput, rng: Rng, attackingSide: boolean, scale = 1) {
  const { unitSet } = input;
  const attacking = unit(unitSet, a.crewType),
    defending = unit(unitSet, b.crewType);
  const multiply = input.coefMode === 'multiply';
  const tech = attackingSide ? input.attackerTech : input.defenderTech;
  const defence = attackingSide ? (input.defence ?? 0) : 0;
  const readiness = attackingSide ? input.attackerReadiness : input.defenderReadiness;
  const train = readiness?.train === undefined ? a.train : Math.max(0, a.train + readiness.train);
  const morale = readiness?.morale === undefined ? a.atmos : Math.max(0, a.atmos + readiness.morale);
  const attackCoef = coefficient(attacking.attackCoef, defending, multiply),
    defenceCoef = coefficient(defending.defenceCoef, attacking, multiply);
  const attackPower = a.crew * (attacking.attack / Math.max(1, defending.defence + defence)) * attackCoef;
  let power =
    (input.defenderIsStructure
      ? siegePower(a, b, input, attackingSide, attackCoef * defenceCoef, morale)
      : (multiply ? attackPower * defenceCoef : attackPower / Math.max(0.01, defenceCoef)) *
        ((50 + train) / 150) *
        ((50 + morale) / 150) *
        (1 + tech / BALANCE.MAX_TECH) *
        BALANCE.DAMAGE_FACTOR) *
    (0.9 + rng.next() * 0.2);
  if (attackingSide && defending.effects?.includes('guard5')) power /= 1.05;
  if (attacking.effects?.includes('cavalryClash') && !defending.effects?.includes('pikeWall'))
    power *= defending.armType === 0 ? 0.9 : attackingSide ? 1.02 : 0.97;
  if (
    defending.effects?.includes('cavalryClash') &&
    !attacking.effects?.includes('pikeWall') &&
    attacking.armType !== 0
  )
    power *= attackingSide ? 1.02 : 0.97;
  const attackTrait = attackingSide ? input.attackerSpecialty : input.defenderSpecialty;
  const defenseTrait = attackingSide ? input.defenderSpecialty : input.attackerSpecialty;
  if (attackTrait && (!attackTrait.regional || regionalUnit(defending))) {
    power *= attackTrait.dealt?.[attackingSide ? 0 : 1] ?? 1;
    if (defending.armType === 0) power *= attackTrait.wallDamage ?? 1;
  }
  if (defenseTrait && (!defenseTrait.regional || regionalUnit(attacking))) {
    power *= defenseTrait.taken?.[attackingSide ? 1 : 0] ?? 1;
  }
  if (input.attackerProficiency || input.defenderProficiency) {
    const attack = attackingSide ? input.attackerProficiency : input.defenderProficiency;
    const defense = attackingSide ? input.defenderProficiency : input.attackerProficiency;
    const armType = attacking.armType === 0 ? 5 : attacking.armType;
    const attackBonus =
      attackTrait?.armType && armType === (attackingSide ? defending.armType : attacking.armType)
        ? (attack?.[attackTrait.armType] ?? 0)
        : 0;
    const defenseBonus =
      defenseTrait?.armType && armType === (attackingSide ? defending.armType : attacking.armType)
        ? (defense?.[defenseTrait.armType] ?? 0)
        : 0;
    power *= proficiencyDamageFactor((attack?.[armType] ?? 0) + attackBonus, (defense?.[armType] ?? 0) + defenseBonus);
  }
  power *= scale;
  const equipment = attackingSide ? input.attackerEquipment : input.defenderEquipment;
  power *= equipment?.damageFactor ?? 1;
  const attackerModifiers = attackingSide ? input.attackerModifiers : input.defenderModifiers;
  const defenderModifiers = attackingSide ? input.defenderModifiers : input.attackerModifiers;
  power = applyModifiers(power, attackerModifiers?.dealt ?? []);
  power = applyModifiers(power, defenderModifiers?.taken ?? []);
  return Math.min(b.crew, Math.max(1, Math.round(power)));
}
function copyForce(force: Readonly<BattleForce>): BattleForce {
  return { crew: force.crew, crewType: force.crewType, train: force.train, atmos: force.atmos };
}

export type BattlePhase = {
  kind: 'volley' | 'hold' | 'exchange';
  opponent?: string;
  attackerLoss: number;
  defenderLoss: number;
  attackerEvaded?: boolean;
  defenderEvaded?: boolean;
  attackerCritical?: boolean;
  defenderCritical?: boolean;
  attackerTactic?: PhaseTactic;
  defenderTactic?: PhaseTactic;
  attackerSniped?: boolean;
  defenderSniped?: boolean;
  // 이 단계에 발동한 전투 특기
  attackerTraits?: string[];
  defenderTraits?: string[];
};
type BattleResult = {
  attacker: BattleForce;
  defender: BattleForce;
  attackerFirstVolleyFired?: true;
  attackerInjury?: number;
  defenderInjury?: number;
  // 장비로 저격했다. 특기 저격은 도구를 쓰지 않아 여기에 넣지 않는다.
  attackerSniped?: true;
  defenderSniped?: true;
  phases?: BattlePhase[];
};

export function simulateBattle(input: BattleInput, rng: Rng): BattleResult {
  const { unitSet } = input;
  const attacker = copyForce(input.attacker),
    defender = copyForce(input.defender);
  const canFight = () =>
    attacker.crew > 0 &&
    defender.crew > 0 &&
    attacker.atmos > 0 &&
    (defender.atmos > 0 || input.defenderIsStructure === true);
  const result: BattleResult = { attacker, defender, ...(input.recordPhases ? { phases: [] } : {}) };
  if (!canFight()) return result;
  const attackerSnipe = rollSnipe(input.attackerSpecialty, input.attackerEquipment, rng);
  const defenderSnipe = rollSnipe(input.defenderSpecialty, input.defenderEquipment, rng);
  const snipes = {
    ...(attackerSnipe ? { attackerSniped: true } : {}),
    ...(defenderSnipe ? { defenderSniped: true } : {}),
  };
  if (attackerSnipe) {
    if (attackerSnipe === input.attackerEquipment?.snipe) result.attackerSniped = true;
    attacker.atmos = Math.min(100, attacker.atmos + attackerSnipe.morale);
    if (input.defenderInjury !== undefined && !input.defenderSpecialty?.injuryImmune)
      result.defenderInjury = snipeInjury(input.defenderInjury, attackerSnipe.injury, rng);
  }
  if (defenderSnipe) {
    if (defenderSnipe === input.defenderEquipment?.snipe) result.defenderSniped = true;
    defender.atmos = Math.min(100, defender.atmos + defenderSnipe.morale);
    if (input.attackerInjury !== undefined && !input.attackerSpecialty?.injuryImmune)
      result.attackerInjury = snipeInjury(input.attackerInjury, defenderSnipe.injury, rng);
  }
  const aUnit = unit(unitSet, attacker.crewType),
    bUnit = unit(unitSet, defender.crewType);
  const sortieVolley = unitSet.firstVolleyScope === 'sortie';
  const attackerFires = aUnit.effects?.includes('firstVolley') && !(sortieVolley && input.attackerFirstVolleyUsed);
  const defenderFires = bUnit.effects?.includes('firstVolley') && !(sortieVolley && input.siege);
  if (attackerFires || defenderFires) {
    const toDefender = attackerFires ? damage(attacker, defender, input, rng, true, 2 / 3) : 0,
      toAttacker = defenderFires ? damage(defender, attacker, input, rng, false, 2 / 3) : 0;
    attacker.crew -= toAttacker;
    defender.crew -= toDefender;
    result.phases?.push({ kind: 'volley', attackerLoss: toAttacker, defenderLoss: toDefender, ...snipes });
    if (sortieVolley && attackerFires) result.attackerFirstVolleyFired = true;
    if (input.openingSkirmish) return result;
  }
  let held = false;
  let phases = input.openingSkirmish
    ? 1
    : BALANCE.BATTLE_PHASES +
      (input.attackerEquipment?.extraPhases ?? 0) +
      (input.attackerSpecialty?.attackPhases ?? 0);
  const charging =
    !input.openingSkirmish &&
    input.attackerSpecialty?.charge &&
    bUnit.armType !== 0 &&
    coefficient(aUnit.attackCoef, bUnit, input.coefMode === 'multiply') >= 1;
  let attackerRages = 0,
    defenderRages = 0;
  for (let phase = 0; phase < phases && canFight(); phase++) {
    const openingSnipes = phase === 0 && !attackerFires && !defenderFires ? snipes : {};
    if (bUnit.effects?.includes('hold') && !held && rng.next() < (defender.train + defender.atmos) / 400) {
      held = true;
      result.phases?.push({ kind: 'hold', attackerLoss: 0, defenderLoss: 0, ...openingSnipes });
      continue;
    }
    const attackerIntimidates = phase === 0 ? input.attackerSpecialty?.intimidate : undefined;
    const defenderIntimidates = phase === 0 ? input.defenderSpecialty?.intimidate : undefined;
    const attackerTactic = rollBattleTactics(
      defenderIntimidates ? undefined : input.attackerTactics,
      aUnit,
      bUnit,
      input.attackerSpecialty,
      input.defenderSpecialty,
      input.attackerHeritage,
      input.defenderHeritage,
      phase === 0,
      rng,
      input.attackerEquipment,
      input.defenderEquipment,
    );
    const defenderTactic = rollBattleTactics(
      attackerIntimidates ? undefined : input.defenderTactics,
      bUnit,
      aUnit,
      input.defenderSpecialty,
      input.attackerSpecialty,
      input.defenderHeritage,
      input.attackerHeritage,
      phase === 0,
      rng,
      input.defenderEquipment,
      input.attackerEquipment,
      false,
    );
    const reflectedByAttacker = reflectedTactic(defenderTactic, input.attackerSpecialty, input.attackerEquipment, rng);
    const reflectedByDefender = reflectedTactic(attackerTactic, input.defenderSpecialty, input.defenderEquipment, rng);
    const attackerTacticDamage = (reflectedByDefender ? 1 : attackerTactic.dealt) * (reflectedByAttacker?.dealt ?? 1);
    const defenderTacticDamage = (reflectedByAttacker ? 1 : defenderTactic.dealt) * (reflectedByDefender?.dealt ?? 1);
    const attackerTacticLog = reflectedByAttacker?.tactic ?? (reflectedByDefender ? undefined : attackerTactic.tactic);
    const defenderTacticLog = reflectedByDefender?.tactic ?? (reflectedByAttacker ? undefined : defenderTactic.tactic);
    const attackerAvoidBonus =
      (input.attackerSpecialty?.avoid ?? 0) + equipmentEvasion(attacker, input.attackerEquipment);
    const defenderAvoidBonus =
      (input.defenderSpecialty?.avoid ?? 0) + equipmentEvasion(defender, input.defenderEquipment);
    const attackerCanAvoid = aUnit.effects?.includes('avoid');
    const defenderCanAvoid = bUnit.effects?.includes('avoid');
    const attackerHeritageAvoid =
      ((input.attackerHeritage?.evasion ?? 0) - (input.defenderHeritage?.opponentEvasion ?? 0)) / 100;
    const defenderHeritageAvoid =
      ((input.defenderHeritage?.evasion ?? 0) - (input.attackerHeritage?.opponentEvasion ?? 0)) / 100;
    let avoidAttacker =
      !defenderTactic.ignoresEvasion &&
      !defenderIntimidates &&
      (attackerCanAvoid || attackerAvoidBonus + attackerHeritageAvoid > 0) &&
      rng.next() < (attackerCanAvoid ? aUnit.avoid / 100 : 0) + attackerAvoidBonus + attackerHeritageAvoid;
    let avoidDefender =
      !attackerTactic.ignoresEvasion &&
      !attackerIntimidates &&
      (defenderCanAvoid || defenderAvoidBonus + defenderHeritageAvoid > 0) &&
      rng.next() < (defenderCanAvoid ? bUnit.avoid / 100 : 0) + defenderAvoidBonus + defenderHeritageAvoid;
    // 격노는 상대의 필살이나 회피에 되받아치고 그 회피를 무른다.
    const attackerRage =
      input.attackerSpecialty?.rage && (defenderTactic.critical || (avoidDefender && rng.next() < 0.25));
    const defenderRage =
      input.defenderSpecialty?.rage && (attackerTactic.critical || (avoidAttacker && rng.next() < 0.25));
    if (attackerRage) avoidDefender = false;
    if (defenderRage) avoidAttacker = false;
    const fury = attackerRage && !input.openingSkirmish && rng.next() < 0.5;
    if (fury) phases++;
    const attackerRageDamage =
      (1 + 0.2 * attackerRages) * (attackerRage ? criticalDamage(input.attackerSpecialty, rng) : 1);
    const defenderRageDamage =
      (1 + 0.2 * defenderRages) * (defenderRage ? criticalDamage(input.defenderSpecialty, rng) : 1);
    if (attackerRage) attackerRages++;
    if (defenderRage) defenderRages++;
    const attackerHeal = input.attackerSpecialty?.heal;
    const defenderHeal = input.defenderSpecialty?.heal;
    const attackerHeals = attackerHeal !== undefined && rng.next() < attackerHeal;
    const defenderHeals = defenderHeal !== undefined && rng.next() < defenderHeal;
    if (attackerHeals && (result.attackerInjury ?? input.attackerInjury ?? 0) > 0) result.attackerInjury = 0;
    if (defenderHeals && (result.defenderInjury ?? input.defenderInjury ?? 0) > 0) result.defenderInjury = 0;
    const attackerTraits = [
      ...(attackerIntimidates ? ['위압'] : []),
      ...(attackerRage ? [fury ? '진노' : '격노'] : []),
      ...(attackerHeals ? ['치료'] : []),
    ];
    const defenderTraits = [
      ...(defenderIntimidates ? ['위압'] : []),
      ...(defenderRage ? ['격노'] : []),
      ...(defenderHeals ? ['치료'] : []),
    ];
    // 양쪽 피해는 같은 페이즈 시작 상태로 계산하고 동시에 적용한다.
    const attackerDamage = damage(
      attacker,
      defender,
      input,
      rng,
      true,
      (avoidDefender ? 1 / 6 : 1) *
        attackerTacticDamage *
        defenderTactic.opposing *
        attackerRageDamage *
        (defenderHeals ? 0.7 : 1),
    );
    // 사기가 바닥난 성벽은 반격하지 못한다.
    const defenderDamage =
      defender.atmos > 0
        ? damage(
            defender,
            attacker,
            input,
            rng,
            false,
            (avoidAttacker ? 1 / 6 : 1) *
              defenderTacticDamage *
              attackerTactic.opposing *
              defenderRageDamage *
              (attackerHeals ? 0.7 : 1),
          )
        : 0;
    const toDefender = defenderIntimidates ? 0 : attackerDamage;
    const toAttacker = attackerIntimidates ? 0 : defenderDamage;
    attacker.crew -= toAttacker;
    defender.crew -= toDefender;
    result.phases?.push({
      kind: 'exchange',
      attackerLoss: toAttacker,
      defenderLoss: toDefender,
      ...openingSnipes,
      ...(avoidAttacker ? { attackerEvaded: true } : {}),
      ...(avoidDefender ? { defenderEvaded: true } : {}),
      ...(attackerTactic.critical ? { attackerCritical: true } : {}),
      ...(defenderTactic.critical ? { defenderCritical: true } : {}),
      ...(attackerTacticLog ? { attackerTactic: attackerTacticLog } : {}),
      ...(defenderTacticLog ? { defenderTactic: defenderTacticLog } : {}),
      ...(attackerTraits.length ? { attackerTraits } : {}),
      ...(defenderTraits.length ? { defenderTraits } : {}),
    });
    attacker.atmos = Math.max(0, attacker.atmos - BALANCE.BATTLE_ATMOS_LOSS - (defenderIntimidates ?? 0));
    defender.atmos = Math.max(0, defender.atmos - BALANCE.BATTLE_ATMOS_LOSS - (attackerIntimidates ?? 0));
    // 매 단계 사기가 줄어 언젠가는 한쪽이 물러난다.
    if (charging && phase === phases - 1) phases++;
  }
  if (!input.openingSkirmish) {
    const attackerWound = battleEndInjury(
      result.attackerInjury ?? input.attackerInjury,
      input.attackerSpecialty,
      input.attackerEquipment,
      rng,
    );
    const defenderWound = battleEndInjury(
      result.defenderInjury ?? input.defenderInjury,
      input.defenderSpecialty,
      input.defenderEquipment,
      rng,
    );
    if (attackerWound !== undefined) result.attackerInjury = attackerWound;
    if (defenderWound !== undefined) result.defenderInjury = defenderWound;
  }
  return result;
}

function rollSnipe(specialty: CombatSpecialty | undefined, equipment: EquipmentBattleEffects | undefined, rng: Rng) {
  for (const snipe of [specialty?.snipe, equipment?.snipe]) if (snipe && rng.next() < snipe.chance) return snipe;
}

function battleEndInjury(
  injury: number | undefined,
  specialty: CombatSpecialty | undefined,
  equipment: EquipmentBattleEffects | undefined,
  rng: Rng,
) {
  if (specialty?.injuryImmune) return;
  if (injury !== undefined && equipment && !equipment.protectsFromBattleInjury && rng.next() < 0.05)
    return snipeInjury(injury, [10, 80], rng);
}

function equipmentEvasion(force: BattleForce, equipment: EquipmentBattleEffects | undefined) {
  const leadership = equipment?.evasionLeadership;
  return leadership ? Math.min(0.5, Math.max(0, (1 - force.crew / (100 * leadership)) * 0.5)) : 0;
}

function snipeInjury(injury: number, [min, max]: readonly [number, number], rng: Rng) {
  return Math.max(injury, Math.min(80, injury + rng.int(min, max)));
}

function reflectedTactic(
  tactic: ReturnType<typeof rollBattleTactics>,
  specialty: CombatSpecialty | undefined,
  equipment: EquipmentBattleEffects | undefined,
  rng: Rng,
) {
  if (!tactic.tactic?.success) return;
  const reflected = [specialty?.counterTactics, equipment?.counterTactics].some(
    (chance) => chance && rng.next() < chance,
  );
  if (reflected) return { dealt: tactic.dealt, tactic: { name: `반계(${tactic.tactic.name})`, success: true } };
}
