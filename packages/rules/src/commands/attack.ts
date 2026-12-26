import { logPartsToText, type LogPart } from '@opensamguk/shared';
import { logSentence, nationPart, generalPart, cityPart, numPart, textPart } from './logging';
import { commandLog } from './support';
import { commandAttackTargets } from '../commandPaths';
import { captureCounties, damageDomestic } from '../cityAffiliation';
import { useBattleTool } from '../equipment/morale';
import { applyBattleLoot, consumeSnipeTool, equipmentBattleEffects } from '../equipment/battle';
import { battleTacticsStats } from '../battle/tactics';
import { addBattleWin, fightingSpecialty } from '../general/combatSpecialty';
import { TICKS_PER_MONTH } from '../clock/constants';
import { z } from 'zod';
import { nationRestrictions } from '../personnel/nationRestrictions';
import { addGeneralProficiency } from '../general/proficiency';
import { personalityEffects } from '../general/personality';
import { BALANCE } from '../balance';
import { simulateBattle, type BattlePhase } from '../battle/simulate';
import { canDefend } from '../battle/defenders';
import type { CommandResult } from './types';
import type { InitialGeneral } from '../world/bootstrap';
import { refreshSupply } from '../supply';
import { relocateGeneral } from '../general/relocate';
import { defineCommand, fail, positive, relation, removeNation } from './support';
import { collectModifiers, collectModifiersWith, type ModifierProvider } from '../modifiers';
import { recordWarCasualties } from '../monthly/warIncome';
import { recordSiegeContribution, settleCityConflict } from '../battle/cityConflict';

type Force = Pick<InitialGeneral, 'crew' | 'crewType' | 'train' | 'atmos' | 'rice'>;
function feed(force: Force, riceFactor = 1) {
  force.rice = Math.max(0, force.rice - Math.ceil(force.crew * BALANCE.BATTLE_RICE_PER_CREW * riceFactor));
  if (force.rice === 0) force.atmos = Math.max(0, force.atmos - BALANCE.STARVATION_ATMOS_LOSS);
}
export const attack = makeAttack(collectModifiers);

export function createAttackWithProviders(providers: readonly ModifierProvider[]) {
  return makeAttack((view, generalId, context) => collectModifiersWith(providers, view, generalId, context));
}

function makeAttack(collect: typeof collectModifiers) {
  return defineCommand({
    key: 'attack',
    name: '출병',
    category: 'military',
    args: z.strictObject({ cityKey: positive }),
    check(view, actor, args) {
      if (Math.floor((actor.tick ?? 0) / TICKS_PER_MONTH) < (view.presetRules?.protection.peaceMonths ?? 0))
        return fail('PROTECTED', '초반 보호 기간에는 출병할 수 없습니다.');
      const g = view.generals[actor.generalId]!;
      if (g.nationId === null) return fail('NOT_NATION', '국가에 소속되어야 합니다.');
      if (nationRestrictions(view.nations[g.nationId]).warBlocked)
        return fail('PROTECTED', '국가가 출병을 금지했습니다.');
      const from = view.cities[g.cityKey],
        target = view.cities[args.cityKey];
      if (!target || target.nationId === g.nationId) return fail('BAD_TARGET', '자국 도시에는 출병할 수 없습니다.');
      if (from?.nationId !== g.nationId) return fail('NOT_OWN_CITY', '자국 도시에서 출병해야 합니다.');
      if (!from.supplied) return fail('NO_SUPPLY', '보급이 끊긴 도시입니다.');
      const path = commandAttackTargets(view, g.id).find((row) => row.cityKey === target.cityKey);
      if (!path) return fail('NOT_ADJACENT', '길이 이어진 도시가 아닙니다.');
      if (path.blockedBy !== null)
        return fail('BLOCKED_BY_COUNTY', `${view.cities[path.blockedBy]!.name}의 수비대가 길을 막고 있습니다.`);
      if (target.nationId !== null && relation(view, g.nationId, target.nationId)?.state !== 'WAR')
        return fail('NOT_WAR', '교전 중인 국가가 아닙니다.');
      if (g.crew <= 0 || g.atmos <= 0) return fail('NO_CREW', '출병할 병력이나 사기가 부족합니다.');
      if (!actor.unitSet?.crewTypes.some((u) => u.id === 1000)) return fail('NO_UNIT_SET', '성벽 병종이 없습니다.');
      const forces = [
        g,
        ...Object.values(view.generals).filter(
          (d) => d.cityKey === target.cityKey && d.nationId === target.nationId && d.crew > 0,
        ),
      ];
      return forces.every((d) => actor.unitSet!.crewTypes.some((u) => u.id === d.crewType))
        ? null
        : fail('NO_UNIT_SET', '전투 병종이 없습니다.');
    },
    change(state, actor, args, rng) {
      const g = state.generals[actor.generalId]!,
        city = state.cities[args.cityKey]!;
      if (city.state != null) {
        city.state = 43;
        city.stateTerm = 3;
      }
      const attackingNation = g.nationId!,
        defendingNation = city.nationId;
      const aTech = state.nations[attackingNation]!.tech,
        bTech = defendingNation === null ? 0 : state.nations[defendingNation]!.tech;
      const defenders = Object.values(state.generals)
        .filter(
          (d) =>
            defendingNation !== null &&
            d.nationId === defendingNation &&
            d.cityKey === city.cityKey &&
            canDefend(d.crew, d.train, d.atmos, d.defenseThreshold) &&
            d.activeFromYear <= state.startYear + Math.floor((actor.tick ?? 0) / (12 * 10000)),
        )
        .sort((a, b) => b.crew - a.crew || a.id - b.id);
      const reports: NonNullable<CommandResult['reports']> = [];
      const battleAwards: NonNullable<CommandResult['battleAwards']> = [];
      const battleOutcomes: NonNullable<CommandResult['battleOutcomes']> = [];
      const generalEngagements: NonNullable<CommandResult['generalEngagements']> = [];
      const rounds: LogPart[][] = [];
      const attackPhases: BattlePhase[] = [];
      let attackerFirstVolleyUsed = false;
      const wallFirst =
        defenders.length > 0 &&
        city.wall > 0 &&
        actor.unitSet!.crewTypes.find((unit) => unit.id === g.crewType)?.effects?.includes('wallFirst');
      const fightWall = (openingSkirmish = false) => {
        const attackerEquipment = equipmentBattleEffects(state, g.id);
        const wall: Force = { crew: city.wall, crewType: 1000, train: 100, atmos: 100, rice: 0 };
        feed(g, attackerEquipment?.riceFactor);
        useBattleTool(state, g.id, g);
        const battle = simulateBattle(
          {
            attacker: g,
            attackerEquipment,
            attackerInjury: g.injury,
            attackerReadiness: personalityEffects(g.personality),
            attackerProficiency: g.proficiency,
            attackerSpecialty: fightingSpecialty(g),
            attackerHeritage: g.heritageBenefits,
            attackerTactics: battleTacticsStats(g),
            defender: wall,
            recordPhases: actor.recordBattleStats === true,
            attackerTech: aTech,
            defenderTech: bTech,
            defence: city.defence,
            openingSkirmish,
            siege: !openingSkirmish,
            attackerFirstVolleyUsed,
            unitSet: actor.unitSet!,
            coefMode: 'multiply',
            attackerModifiers: {
              dealt: collect(state, g.id, { stage: 'battle.dealt', commandKey: 'attack' }),
              taken: collect(state, g.id, { stage: 'battle.taken', commandKey: 'attack' }),
            },
          },
          rng,
        );
        attackerFirstVolleyUsed ||= battle.attackerFirstVolleyFired === true;
        consumeSnipeTool(state, g.id, battle.attackerSniped);
        recordWarCasualties(state, g.cityKey, city.cityKey, g.crew - battle.attacker.crew);
        Object.assign(g, battle.attacker);
        if (battle.attackerInjury !== undefined) g.injury = battle.attackerInjury;
        const wallDamage = city.wall - battle.defender.crew;
        addGeneralProficiency(g, 5, wallDamage);
        city.wall = battle.defender.crew;
        recordSiegeContribution(city, attackingNation, wallDamage);
        const name = openingSkirmish ? '성벽 선제 교전' : '성벽 교전';
        for (const phase of battle.phases ?? []) attackPhases.push({ ...phase, opponent: '성벽' });
        rounds.push([textPart(`${name}: 공격 `), numPart(g.crew), textPart('명, 성벽 '), numPart(city.wall)]);
      };
      if (wallFirst) fightWall(true);
      let cleared = g.crew > 0 && g.atmos > 0;
      for (const defender of cleared ? defenders : []) {
        const attackerEquipment = equipmentBattleEffects(state, g.id);
        const defenderEquipment = equipmentBattleEffects(state, defender.id);
        feed(g, attackerEquipment?.riceFactor);
        feed(defender, defenderEquipment?.riceFactor);
        useBattleTool(state, g.id, g);
        useBattleTool(state, defender.id, defender);
        const battle = simulateBattle(
          {
            attacker: g,
            attackerEquipment,
            defenderEquipment,
            attackerInjury: g.injury,
            defenderInjury: defender.injury,
            attackerReadiness: personalityEffects(g.personality),
            attackerProficiency: g.proficiency,
            attackerSpecialty: fightingSpecialty(g),
            attackerHeritage: g.heritageBenefits,
            attackerTactics: battleTacticsStats(g),
            defender,
            defenderReadiness: personalityEffects(defender.personality),
            defenderProficiency: defender.proficiency,
            defenderSpecialty: fightingSpecialty(defender),
            defenderHeritage: defender.heritageBenefits,
            defenderTactics: battleTacticsStats(defender),
            recordPhases: actor.recordBattleStats === true,
            attackerTech: aTech,
            defenderTech: bTech,
            attackerFirstVolleyUsed,
            unitSet: actor.unitSet!,
            coefMode: 'multiply',
            attackerModifiers: {
              dealt: collect(state, g.id, { stage: 'battle.dealt', commandKey: 'attack' }),
              taken: collect(state, g.id, { stage: 'battle.taken', commandKey: 'attack' }),
            },
            defenderModifiers: {
              dealt: collect(state, defender.id, { stage: 'battle.dealt', commandKey: 'attack' }),
              taken: collect(state, defender.id, { stage: 'battle.taken', commandKey: 'attack' }),
            },
          },
          rng,
        );
        attackerFirstVolleyUsed ||= battle.attackerFirstVolleyFired === true;
        consumeSnipeTool(state, g.id, battle.attackerSniped);
        consumeSnipeTool(state, defender.id, battle.defenderSniped);
        const attackerLoss = g.crew - battle.attacker.crew;
        const defenderLoss = defender.crew - battle.defender.crew;
        recordWarCasualties(state, g.cityKey, city.cityKey, attackerLoss + defenderLoss);
        const arms = actor.unitSet!.crewTypes;
        addGeneralProficiency(g, arms.find((type) => type.id === g.crewType)!.armType, defenderLoss);
        addGeneralProficiency(
          defender,
          arms.find((type) => type.id === defender.crewType)!.armType,
          attackerLoss * 0.8,
        );
        Object.assign(g, battle.attacker);
        Object.assign(defender, battle.defender);
        if (battle.attackerInjury !== undefined) g.injury = battle.attackerInjury;
        if (battle.defenderInjury !== undefined) defender.injury = battle.defenderInjury;
        const attackerSurvives = g.crew > 0 && g.atmos > 0;
        const defenderSurvives = defender.crew > 0 && defender.atmos > 0;
        generalEngagements.push({
          attackerId: g.id,
          defenderId: defender.id,
          attackerLoss,
          defenderLoss,
          winnerId: attackerSurvives === defenderSurvives ? null : attackerSurvives ? g.id : defender.id,
        });
        if (attackerSurvives && !defenderSurvives) {
          battleAwards.push({ generalId: g.id, wins: 1, captures: 0 });
          addBattleWin(g);
          battleOutcomes.push({ winnerId: g.id, loserId: defender.id });
        } else if (!attackerSurvives && defenderSurvives) {
          battleAwards.push({ generalId: defender.id, wins: 1, captures: 0 });
          addBattleWin(defender);
          battleOutcomes.push({ winnerId: defender.id, loserId: g.id });
        }
        const loot = applyBattleLoot(state, g, defender, rng);
        const parts: LogPart[] = [
          generalPart(g),
          textPart(' 대 '),
          generalPart(defender),
          textPart(': 공격 '),
          numPart(g.crew),
          textPart('명, 수비 '),
          numPart(defender.crew),
          textPart(`명${loot ? `, ${loot}` : ''}`),
        ];
        rounds.push(parts);
        for (const phase of battle.phases ?? []) attackPhases.push({ ...phase, opponent: defender.name });
        reports.push({
          generalId: defender.id,
          defenderId: defender.id,
          cityKey: city.cityKey,
          text: logPartsToText(parts),
          parts: [...parts],
          ...(battle.phases?.length ? { phases: battle.phases } : {}),
        });
        if (g.crew <= 0 || g.atmos <= 0 || (defender.crew > 0 && defender.atmos > 0)) {
          cleared = false;
          break;
        }
      }
      if (cleared && (!wallFirst || city.wall > 0)) fightWall();
      const captured = cleared && city.wall === 0 && g.crew > 0 && g.atmos > 0;
      const history: NonNullable<CommandResult['history']> = [];
      if (captured) {
        battleAwards.push({ generalId: g.id, wins: 0, captures: 1 });
        city.nationId = settleCityConflict(state, city, attackingNation, history);
        captureCounties(state, city.cityKey);
        city.defence = 0;
        damageDomestic(city);
        city.trust = Math.max(0, city.trust - BALANCE.CAPTURE_TRUST_LOSS);
        if (city.nationId === attackingNation) relocateGeneral(g, city.cityKey);
        let relocated: NonNullable<CommandResult['history']>[number] | undefined;
        if (defendingNation !== null) {
          const nation = state.nations[defendingNation]!;
          const remaining = Object.values(state.cities)
            .filter((c) => c.nationId === defendingNation && c.kind !== 'PASS' && c.kind !== 'FIELD')
            .sort((a, b) => b.population - a.population || a.cityKey - b.cityKey);
          if (!remaining.length) {
            removeNation(state, defendingNation);
            history.push({
              nationId: defendingNation,
              ...logSentence([nationPart(nation), textPart(' 멸망, 소속 장수는 재야가 됨')]),
            });
          } else if (nation.capitalCityKey === city.cityKey) {
            const capital = remaining[0]!;
            nation.capitalCityKey = capital.cityKey;
            relocated = {
              nationId: defendingNation,
              ...logSentence([nationPart(nation), textPart(' 수도 함락, '), cityPart(capital), textPart(' 천도')]),
            };
          }
        }
        refreshSupply(state);
        if (relocated) history.push(relocated);
      }
      const summaryParts: LogPart[] = [
        generalPart(g),
        textPart(' '),
        cityPart(city),
        textPart(` ${captured ? '점령' : '점령 실패'}: 병력 `),
        numPart(g.crew),
        textPart('명'),
      ];

      for (const report of reports) {
        report.parts!.push(textPart(`, ${captured ? '점령' : '수비 유지'}`));
        report.text = logPartsToText(report.parts!);
      }
      if (actor.recordBattleStats)
        reports.push({
          generalId: g.id,
          cityKey: city.cityKey,
          ...logSentence([...summaryParts]),
          ...(attackPhases.length ? { phases: attackPhases } : {}),
        });
      history.push({
        nationId: attackingNation,
        ...logSentence([...rounds.flatMap((line) => [...line, textPart('; ')]), ...summaryParts]),
      });
      if (defendingNation !== null) history.push({ nationId: defendingNation, ...logSentence(summaryParts) });
      return {
        logs: [...rounds, summaryParts].map((parts) => commandLog(parts)),
        reports,
        history,
        battleAwards,
        ...(actor.recordBattleStats ? { generalEngagements } : {}),
        battleOutcomes,
        attackTarget: { cityKey: args.cityKey, defendingNationId: defendingNation },
        ...(captured && city.nationId !== attackingNation
          ? { cityTransfer: { cityKey: city.cityKey, fromNationId: attackingNation, toNationId: city.nationId! } }
          : {}),
      };
    },
  });
}
