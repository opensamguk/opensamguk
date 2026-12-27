import { actPart, cityPart, numPart, textPart, destination } from './logging';
import { commandMoveTargets, applyMoveStep } from '../commandPaths';
import { z } from 'zod';
import { addGeneralProficiency } from '../general/proficiency';
import { BALANCE } from '../balance';
import { defineCommand, fail, noArgs, ownCity, positive, success } from './support';
import { drillGain, mixDrill, recruitCost } from './statScores';
import { commandLeadership, recruitedForce } from '../general/combatSpecialty';
import { relocateGeneral } from '../general/relocate';
import { returnToPopulation } from '../cityResources/exempt';
import { crewContext, crewTypeFailure } from '../world/crewRequirements';

export const recruitArgs = z.strictObject({ amount: positive, crewType: positive });

const recruits = (forced: boolean) =>
  defineCommand({
    key: forced ? 'conscript' : 'recruit',
    name: forced ? '징병' : '모병',
    category: 'military',
    args: recruitArgs,
    check(view, actor, args) {
      const failure = ownCity(view, actor);
      if (failure) return failure;
      const general = view.generals[actor.generalId]!;
      const city = view.cities[general.cityKey]!;
      if (city.kind === 'FIELD') return fail('BAD_TARGET', '전장에서는 병사를 모집할 수 없습니다.');
      const unit = actor.unitSet?.crewTypes.find((unit) => unit.id === args.crewType && unit.armType > 0);
      if (!unit) return fail('NO_UNIT_SET', '모집할 수 없는 병종입니다.');
      const requirement = crewTypeFailure(unit, crewContext(view, actor));
      if (requirement) return requirement;
      if (general.crew > 0 && general.crewType !== args.crewType)
        return fail('BAD_STATE', '소집해제를 해야 병종을 바꿀 수 있습니다.');
      if (general.crew + args.amount > commandLeadership(general) * BALANCE.CREW_PER_LEADERSHIP)
        return fail('AT_MAX', '통솔할 수 있는 병력을 넘습니다.');
      if (recruitedForce(general, forced).usesPopulation && city.population < args.amount)
        return fail('NO_POPULATION', '도시 인구가 부족합니다.');
      const cost = recruitCost(view, general, args.amount, unit.cost, forced, unit.armType);
      if (general.gold < cost) return fail('NO_GOLD', '금이 부족합니다.');
      return null;
    },
    change(state, actor, args) {
      const general = state.generals[actor.generalId]!;
      const city = state.cities[general.cityKey]!;
      const unit = actor.unitSet!.crewTypes.find((unit) => unit.id === args.crewType)!;
      general.gold -= recruitCost(state, general, args.amount, unit.cost, forced, unit.armType);
      const { drill, usesPopulation } = recruitedForce(general, forced);
      for (const field of ['train', 'atmos'] as const)
        general[field] = mixDrill(general.crew, general[field], args.amount, drill);
      general.crew += args.amount;
      general.crewType = args.crewType;
      if (usesPopulation) city.population -= args.amount;
      if (forced) addGeneralProficiency(general, unit.armType, args.amount);
      if (forced) city.trust = Math.max(0, city.trust - BALANCE.CONSCRIPT_TRUST_LOSS);
      return success([
        { t: 'crew', id: unit.id, name: unit.name },
        textPart(' '),
        numPart(args.amount),
        textPart('명을 '),
        actPart(forced ? 'conscript' : 'recruit', forced ? '징병' : '모병'),
        textPart('했습니다. 병력은 '),
        numPart(general.crew),
        textPart('명입니다.'),
      ]);
    },
  });
const drill = (morale: boolean) =>
  defineCommand({
    key: morale ? 'morale' : 'train',
    name: morale ? '사기진작' : '훈련',
    category: 'military',
    args: noArgs,
    check(view, actor) {
      const failure = ownCity(view, actor);
      if (failure) return failure;
      const general = view.generals[actor.generalId]!;
      if (general.crew <= 0) return fail('NO_CREW', '병력이 없습니다.');
      if (general[morale ? 'atmos' : 'train'] >= 100) return fail('AT_MAX', '이미 최대치입니다.');
      return general.gold < BALANCE.DRILL_COST ? fail('NO_GOLD', '금이 부족합니다.') : null;
    },
    change(state, actor) {
      const general = state.generals[actor.generalId]!;
      general.gold -= BALANCE.DRILL_COST;
      const field = morale ? 'atmos' : 'train';
      const before = general[field];
      general[field] = Math.min(100, before + drillGain(state, general, morale, general.crew));
      const armType = actor.unitSet?.crewTypes.find((unit) => unit.id === general.crewType)?.armType;
      if (armType !== undefined) addGeneralProficiency(general, armType, general[field] - before);
      return success([
        actPart(morale ? 'morale' : 'train', morale ? '사기진작' : '훈련'),
        textPart('했습니다. 이제 '),
        numPart(general[field]),
        textPart('입니다.'),
      ]);
    },
  });
export const militaryCommands = [
  recruits(false),
  recruits(true),
  drill(false),
  drill(true),
  defineCommand({
    key: 'move',
    name: '이동',
    category: 'military',
    args: z.strictObject({ cityKey: positive }),
    check(view, actor, args) {
      const general = view.generals[actor.generalId]!;
      const city = view.cities[args.cityKey];
      if (!city) return fail('BAD_TARGET', '도시가 없습니다.');
      if (actor.warp) {
        if (general.userId !== null) return fail('BAD_ARGS', 'NPC만 한 번에 옮길 수 있습니다.');
        if (general.nationId === null || city.nationId !== general.nationId || !city.supplied)
          return fail('BAD_TARGET', '보급이 이어진 자국 도시로만 옮길 수 있습니다.');
        return city.cityKey === general.cityKey ? fail('BAD_STATE', '이미 그 도시에 있습니다.') : null;
      }
      if (general.movePath?.length) return null;
      return commandMoveTargets(view, general.id, actor.tick).some((target) => target.cityKey === city.cityKey)
        ? null
        : fail('NOT_ADJACENT', '그 도시로 가는 길이 없습니다.');
    },
    change(state, actor, args) {
      const general = state.generals[actor.generalId]!;
      if (actor.warp) {
        relocateGeneral(general, args.cityKey);
        return success(destination(state.cities[args.cityKey]!, '이동'));
      }
      const step = applyMoveStep(state, general.id, args.cityKey, actor.tick ?? 0);
      const reached = state.cities[step.destination]!;
      // 여러 칸 이동은 한 턴에 한 칸씩 간다. 경로 주인이 바뀌면 그 자리에서 멈춘다.
      if (step.blocked)
        return success([
          cityPart(reached),
          textPart('에서 '),
          actPart('move', '이동'),
          textPart(' 중단, 앞길의 주인이 바뀌었습니다.'),
        ]);
      return success([
        ...destination(reached, '이동'),
        ...(step.remaining.length
          ? [textPart(' '), cityPart(state.cities[args.cityKey]!), textPart('까지 이동 중입니다.')]
          : []),
      ]);
    },
  }),
  defineCommand({
    key: 'return',
    name: '귀환',
    category: 'military',
    args: noArgs,
    check(view, actor) {
      const general = view.generals[actor.generalId]!;
      const nation = general.nationId === null ? undefined : view.nations[general.nationId];
      if (!nation) return fail('NOT_NATION', '국가에 소속되어야 합니다.');
      const target = nation.capitalCityKey === null ? undefined : view.cities[nation.capitalCityKey];
      if (target?.nationId !== nation.id) return fail('BAD_TARGET', '돌아갈 수도가 없습니다.');
      return general.cityKey === target.cityKey ? fail('BAD_STATE', '이미 수도에 있습니다.') : null;
    },
    change(state, actor) {
      const general = state.generals[actor.generalId]!;
      relocateGeneral(general, state.nations[general.nationId!]!.capitalCityKey!);
      return success(destination(state.cities[general.cityKey]!, '귀환'));
    },
  }),
  defineCommand({
    key: 'dismiss',
    name: '소집해제',
    category: 'military',
    args: noArgs,
    check: (view, actor) => (view.generals[actor.generalId]!.crew > 0 ? null : fail('NO_CREW', '병력이 없습니다.')),
    change(state, actor) {
      const general = state.generals[actor.generalId]!;
      const city = state.cities[general.cityKey]!;
      if (city.nationId === general.nationId && recruitedForce(general, false).usesPopulation)
        returnToPopulation(city, general.crew);
      general.crew = 0;
      general.train = 0;
      general.atmos = 0;
      return success([actPart('dismiss', '소집해제'), textPart('했습니다.')]);
    },
  }),
];
