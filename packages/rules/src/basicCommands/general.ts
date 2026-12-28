// core2026 81e101f packages/logic/src/actions/turn/general의 che_강행, che_물자조달, che_인재탐색, che_증여,
// che_장수대상임관, che_은퇴, che_내정특기초기화, che_전투특기초기화, che_단련, che_견문을 우리 월드에 맞춰 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { koreanParticle, type LogPart, type Rng } from '@opensamguk/shared';
import { z } from 'zod';
import { BALANCE } from '../balance';
import type { CampaignUnitState } from '../campaign/state';
import { returnToPopulation, takeForce } from '../cityResources/exempt';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { actPart, cityPart, generalPart, logSentence, nationPart, numPart, textPart } from '../commands/logging';
import { developmentCost, DEVELOPMENT_FACTORS } from '../commands/developmentCost';
import { commandFiveStats } from '../commands/statScores';
import { defineCommand, fail, noArgs, ownCity, positive, relation, success, targetGeneral } from '../commands/support';
import type { Actor, CommandDef, CommandResult, Failure } from '../commands/types';
import { forcedMarchPath } from '../commandPaths';
import { equipmentBonus } from '../equipment/stats';
import { LINEAGE_EXITED_YEAR } from '../lineage/config';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import { isWandering } from '../nationLifecycle/state';
import { strategyMonth } from '../nationStrategy/state';
import { battleBusy } from '../tactical/world';
import { commandLeadership, specialtyLeadership } from '../general/combatSpecialty';
import { raiseProficiency } from '../general/proficiency';
import { addStatExperience, pickStat } from '../general/statGrowth';
import { joinExperience, nationJoinFailure } from '../personnel/joining';
import {
  ageOf,
  clearTrait,
  generalTrait,
  traitSlot,
  TRAIT_KIND_NAMES,
  usedTraits,
  addedTraits,
  writeTraitSlot,
  type TraitKind,
} from './growth';
import { addRecruit, averageProficiency, countedGenerals, recruitName, recruitRoom, talentChance } from './recruits';
import { basicEnabled, basicGeneral, joinWaitFailure } from './state';

export const BASIC_GENERAL_RULES = {
  marchRange: 3,
  drillMinimum: 40,
  giftRiceFloor: 500,
  giftUnit: 100,
  giftMaximum: 10_000,
  retireAge: 60,
  youngAge: 20,
  traitResetMonths: 60,
} as const;

const marchGold = (view: WorldView, actor: Actor) => developmentCost(view, actor.tick ?? 0) * DEVELOPMENT_FACTORS.march;

type Change = Omit<CommandResult, 'effects'>;
function defineBasic<A>(spec: Parameters<typeof defineCommand<A>>[0]): CommandDef {
  return defineCommand<A>({
    ...spec,
    check: (view, actor, args) =>
      basicEnabled(view) ? spec.check(view, actor, args) : fail('COMMAND_DISABLED', '이 월드에서 꺼진 명령입니다.'),
  });
}
/** 첫 턴은 준비만 하고 다음에 같은 명령이 오면 실행한다. 사이에 실패한 턴이 있어도 준비는 남는다. */
function twoTurns(
  key: string,
  progress: string,
  change: (state: WorldState, actor: Actor, rng: Rng) => Change,
): (state: WorldState, actor: Actor, args: unknown, rng: Rng) => Change {
  return (state, actor, _args, rng) => {
    const entry = basicGeneral(state, actor.generalId);
    if (entry.prepare?.commandKey !== key) {
      entry.prepare = { commandKey: key };
      return success([actPart(key, progress), textPart(' 중... (1/2)')]);
    }
    delete entry.prepare;
    return change(state, actor, rng);
  };
}
const member = (view: WorldView, actor: Actor): Failure | null => {
  const general = view.generals[actor.generalId]!;
  return general.nationId === null || !view.nations[general.nationId]
    ? fail('NOT_NATION', '국가에 소속되어야 합니다.')
    : null;
};
const bumpCampaign = (state: WorldState) => {
  const campaign = state.campaign!;
  if (campaign.revision === 2_147_483_647) throw new Error('휘하 변경 번호 한도를 넘었습니다.');
  campaign.revision++;
};
/** 장수가 직접 지휘하는 병력. 전장에 나간 부곡은 전투가 끝날 때까지 건드리지 않는다. */
function commandedUnits<T extends DeepReadonly<CampaignUnitState>>(
  view: WorldView,
  units: readonly T[] | undefined,
  id: number,
): T[] {
  return (units ?? []).filter(
    (unit) => unit.commanderId === id && unit.troops > 0 && !battleBusy(view, { unitIds: [unit.id] }),
  );
}

const forcedMarch = defineBasic({
  key: 'forced_march',
  name: '강행',
  category: 'military',
  args: z.strictObject({ cityKey: positive }),
  check(view, actor, { cityKey }) {
    const general = view.generals[actor.generalId]!;
    if (!view.cities[cityKey]) return fail('BAD_TARGET', '없는 도시입니다.');
    if (cityKey === general.cityKey) return fail('BAD_TARGET', '지금 있는 도시입니다.');
    if (!forcedMarchPath(view, general.id, cityKey, actor.tick ?? 0))
      return fail('NOT_ADJACENT', '공백지, 자국 도시, 통행을 허락받은 도시만 지나 3칸 안에 닿아야 합니다.');
    return general.gold < marchGold(view, actor) ? fail('NO_GOLD', '금이 부족합니다.') : null;
  },
  change(state, actor, { cityKey }) {
    const general = state.generals[actor.generalId]!,
      city = state.cities[cityKey]!,
      from = general.cityKey;
    const units = (state.campaign?.units ?? []).filter(
      (unit) =>
        (unit.ownerId === general.id || unit.commanderId === general.id) &&
        state.generals[unit.commanderId]?.cityKey === from,
    );
    for (const unit of units)
      for (const field of ['train', 'atmos'] as const) unit[field] = Math.max(20, unit[field] - 5);
    if (units.length) bumpCampaign(state);
    general.cityKey = cityKey;
    delete general.movePath;
    general.gold -= marchGold(state, actor);
    general.experience += 100;
    addStatExperience(state, general.id, 'leadership', 1);
    const particle = koreanParticle(city.name, '으로/로');
    return success([
      cityPart(city),
      textPart(particle ? `${particle} ` : ' 방면으로 '),
      actPart('forced_march', '강행'),
      textPart('했습니다.'),
    ]);
  },
});

const expLevel = (experience: number) =>
  experience < 1000 ? Math.max(0, Math.trunc(experience / 100)) : Math.trunc(Math.sqrt(experience / 10));
export function procureScore(view: WorldView, generalId: number): number {
  const general = view.generals[generalId]!,
    bonus = equipmentBonus(view, generalId);
  // 부상은 장비를 더하기 전의 능력치에만 곱한다.
  const healthy = Math.max(0, 100 - general.injury) / 100,
    leadership = general.leadership * healthy,
    strength = general.strength * healthy,
    intel = general.intel * healthy;
  const whole = (value: number) => Math.trunc(Math.max(0, Math.min(255, value)));
  return (
    (whole(leadership + bonus.leadership + specialtyLeadership(general)) +
      whole(strength + Math.round(intel / 4) + bonus.strength) +
      whole(intel + Math.round(strength / 4) + bonus.intel)) *
    (1 + Math.min(255, expLevel(general.experience)) / 500)
  );
}
/** 교전 중이거나 선포가 5개월 안에 끝나는 상대와 맞닿은 도시. */
function battleFront(view: WorldView, nationId: number, cityKey: number, tick: number): boolean {
  return view.cities[cityKey]!.connections.some((key) => {
    const owner = view.cities[key]?.nationId ?? null;
    if (owner === null || owner === nationId) return false;
    const state = relation(view, nationId, owner);
    return state?.state === 'WAR' || (state?.state === 'DECLARED' && state.untilTick - tick <= 5 * TICKS_PER_MONTH);
  });
}
const procure = defineBasic({
  key: 'procure',
  name: '물자조달',
  category: 'domestic',
  args: noArgs,
  check(view, actor) {
    const failure = member(view, actor);
    if (failure) return failure;
    if (isWandering(view, view.generals[actor.generalId]!.nationId))
      return fail('BAD_STATE', '방랑 중에는 물자를 조달할 수 없습니다.');
    return ownCity(view, actor);
  },
  change(state, actor, _args, rng) {
    const general = state.generals[actor.generalId]!,
      nation = state.nations[general.nationId!]!,
      resource = rng.next() < 0.5 ? 'gold' : 'rice';
    let score = procureScore(state, general.id) * (0.8 + rng.next() * 0.4);
    const roll = rng.next(),
      outcome = roll <= 0.3 ? 'bad' : roll <= 0.4 ? 'good' : null;
    if (outcome === 'good') score *= 2.2 + rng.next() * 0.8;
    else if (outcome === 'bad') score *= 0.2 + rng.next() * 0.2;
    score = Math.round(score);
    general.experience = Math.round(general.experience + (score * 0.7) / 3);
    general.dedication = Math.round(general.dedication + score / 3);
    let factor = 1;
    if (battleFront(state, nation.id, general.cityKey, actor.tick ?? 0)) {
      const years = toGameDate(state.startYear, actor.tick ?? 0).year - state.startYear;
      // 초반의 수도는 전선이어도 덜 깎인다.
      const scale = nation.capitalCityKey === general.cityKey ? Math.max(0, Math.min(20, years - 5)) * 0.05 : 1;
      factor = scale * BALANCE.FRONT_FACTOR + (1 - scale);
    }
    const gained = Math.trunc(score * factor);
    nation[resource] += gained;
    addStatExperience(state, general.id, pickStat(general, rng), 1);
    const name = resource === 'gold' ? '금' : '쌀';
    return success([
      ...(outcome === null
        ? []
        : ([
            actPart('procure', '조달'),
            textPart('을 '),
            { t: 'tone', v: outcome, parts: [textPart(outcome === 'good' ? '성공' : '실패')] },
            textPart('하여 '),
          ] satisfies LogPart[])),
      textPart(`${name}을 `),
      numPart(gained),
      ...(outcome === null
        ? [textPart(' '), actPart('procure', '조달'), textPart('했습니다.')]
        : [textPart(' 조달했습니다.')]),
    ]);
  },
});

const searchTalent = defineBasic({
  key: 'scout_talent',
  name: '인재탐색',
  category: 'strategy',
  args: noArgs,
  check(view, actor) {
    if (recruitRoom(view) < 1) return fail('AT_MAX', '장수가 가득 차 더 늘릴 수 없습니다.');
    return view.generals[actor.generalId]!.gold < developmentCost(view, actor.tick ?? 0) * DEVELOPMENT_FACTORS.scout
      ? fail('NO_GOLD', '금이 부족합니다.')
      : null;
  },
  change(state, actor, _args, rng) {
    const general = state.generals[actor.generalId]!,
      found = rng.next() < talentChance(state, actor.tick ?? 0);
    general.gold -= developmentCost(state, actor.tick ?? 0) * DEVELOPMENT_FACTORS.scout;
    general.experience += found ? 200 : 100;
    general.dedication += found ? 300 : 70;
    if (!found) {
      addStatExperience(state, general.id, pickStat(general, rng), 1);
      return success([actPart('scout_talent', '인재'), textPart('를 찾지 못했습니다.')]);
    }
    const age = rng.int(20, 25),
      lifespan = rng.int(10, 50);
    const recruit = addRecruit(
      state,
      actor,
      {
        origin: 'scout',
        name: recruitName(state, rng),
        nationId: null,
        cityKeys: Object.values(state.cities)
          .filter((city) => city.kind !== 'PASS' && city.kind !== 'FIELD')
          .map((city) => city.cityKey)
          .sort((a, b) => a - b),
        age,
        lifespan,
        experience: age * 100,
        dedication: age * 100,
        kinds: [6, 6, 3],
        proficiency: averageProficiency(countedGenerals(state, actor.tick ?? 0)),
        traitAges: [Math.round((80 - age) / 12) + age, Math.round((80 - age) / 6) + age],
      },
      rng,
    );
    addStatExperience(state, general.id, pickStat(general, rng), 3);
    return success([
      generalPart(recruit),
      textPart(`${koreanParticle(recruit.name, '이/가') === '이' ? '이라는' : '라는'} `),
      actPart('scout_talent', '인재'),
      textPart('를 찾아냈습니다!'),
    ]);
  },
});

/** 100 단위로 반올림하고 100과 10,000 사이로 맞춘다. */
export const giftAmount = (amount: number) =>
  Math.max(
    BASIC_GENERAL_RULES.giftUnit,
    Math.min(
      BASIC_GENERAL_RULES.giftMaximum,
      Math.round(amount / BASIC_GENERAL_RULES.giftUnit) * BASIC_GENERAL_RULES.giftUnit,
    ),
  );
const gift = defineBasic({
  key: 'gift',
  name: '증여',
  category: 'personal',
  args: z.strictObject({ generalId: positive, resource: z.enum(['gold', 'rice']), amount: positive }),
  check(view, actor, args) {
    const failure = ownCity(view, actor);
    if (failure) return failure;
    if (args.generalId === actor.generalId) return fail('BAD_TARGET', '자신에게는 증여할 수 없습니다.');
    const general = view.generals[actor.generalId]!,
      target = targetGeneral(view, args.generalId);
    if (!target || target.nationId !== general.nationId || target.activeFromYear === LINEAGE_EXITED_YEAR)
      return fail('BAD_TARGET', '같은 국가의 장수에게만 증여할 수 있습니다.');
    return args.resource === 'rice' && general.rice < BASIC_GENERAL_RULES.giftRiceFloor
      ? fail('NO_RICE', '쌀이 부족합니다.')
      : null;
  },
  change(state, actor, args) {
    const general = state.generals[actor.generalId]!,
      target = state.generals[args.generalId]!,
      floor = args.resource === 'rice' ? BASIC_GENERAL_RULES.giftRiceFloor : 0,
      amount = Math.min(giftAmount(args.amount), Math.max(0, general[args.resource] - floor)),
      name = args.resource === 'gold' ? '금' : '쌀';
    general[args.resource] -= amount;
    target[args.resource] += amount;
    general.experience += 70;
    general.dedication += 100;
    addStatExperience(state, general.id, 'leadership', 1);
    return {
      ...success([
        generalPart(target),
        textPart(`에게 ${name} `),
        numPart(amount),
        textPart('을 '),
        actPart('gift', '증여'),
        textPart('했습니다.'),
      ]),
      reports: [
        {
          generalId: target.id,
          ...logSentence([
            generalPart(general),
            textPart(`에게서 ${name} `),
            numPart(amount),
            textPart('을 '),
            actPart('gift', '증여'),
            textPart(' 받았습니다.'),
          ]),
        },
      ],
    };
  },
});

const joinGeneral = defineBasic({
  key: 'join_general',
  name: '장수 따라 임관',
  category: 'strategy',
  args: z.strictObject({ generalId: positive }),
  check(view, actor, args) {
    if (view.generals[actor.generalId]!.nationId !== null) return fail('BAD_STATE', '재야 장수만 임관할 수 있습니다.');
    const tick = actor.tick ?? 0,
      waiting = joinWaitFailure(view, actor.generalId, tick);
    if (waiting) return waiting;
    const target = args.generalId === actor.generalId ? undefined : targetGeneral(view, args.generalId);
    if (!target || target.nationId === null || !view.nations[target.nationId])
      return fail('BAD_TARGET', '국가에 소속된 장수를 골라야 합니다.');
    return nationJoinFailure(view, target.nationId, tick, actor.generalId);
  },
  change(state, actor, args) {
    const general = state.generals[actor.generalId]!,
      target = state.generals[args.generalId]!,
      nation = state.nations[target.nationId!]!;
    general.experience += joinExperience(state, nation.id, actor.tick ?? 0);
    general.cityKey = target.cityKey;
    delete general.movePath;
    general.nationId = nation.id;
    general.officerLevel = 1;
    if (state.commandMeta) delete state.commandMeta.offers[general.id];
    return success([nationPart(nation), textPart('에 '), actPart('join_general', '임관'), textPart('했습니다.')]);
  },
});

/** 부곡은 지휘 장수의 통솔 상한을 넘겨 저장할 수 없다. 넘치는 병력은 번호가 큰 부곡부터 그 도시로 돌려보낸다. */
export function releaseExcess(state: WorldState, general: InitialGeneral): void {
  const units = (state.campaign?.units ?? []).filter((unit) => unit.commanderId === general.id);
  let excess =
    units.reduce((sum, unit) => sum + unit.troops, 0) - commandLeadership(general) * BALANCE.CREW_PER_LEADERSHIP;
  if (excess <= 0) return;
  const city = state.cities[general.cityKey]!;
  for (const unit of units.sort((a, b) => b.id - a.id)) {
    const released = Math.min(unit.troops, excess);
    const exempt = takeForce(unit, released);
    excess -= released;
    if (city.nationId === general.nationId) returnToPopulation(city, released - exempt);
  }
  state.campaign!.units = state.campaign!.units.filter((unit) => unit.troops > 0);
  bumpCampaign(state);
}

const retire = defineBasic({
  key: 'retire',
  name: '은퇴',
  category: 'personal',
  args: noArgs,
  check: (view, actor) =>
    ageOf(view, actor.generalId, actor.tick ?? 0) < BASIC_GENERAL_RULES.retireAge
      ? fail('BAD_STATE', `나이가 ${BASIC_GENERAL_RULES.retireAge}세 이상이어야 합니다.`)
      : null,
  change: twoTurns('retire', '은퇴 수행', (state, actor) => {
    const general = state.generals[actor.generalId]!,
      year = toGameDate(state.startYear, actor.tick ?? 0).year,
      born = year - BASIC_GENERAL_RULES.youngAge;
    for (const stat of ['leadership', 'strength', 'intel'] as const)
      general[stat] = Math.max(10, Math.round(general[stat] * 0.85));
    for (const stat of ['politics', 'charm'] as const)
      if (general[stat] !== undefined) general[stat] = Math.max(10, Math.round(general[stat] * 0.85));
    // 가문 정산이 해마다 생년으로 나이를 다시 세므로 생년과 몰년도 함께 옮긴다.
    general.deathYear += born - general.birthYear;
    general.birthYear = born;
    general.age = BASIC_GENERAL_RULES.youngAge;
    general.injury = 0;
    general.experience = Math.round(general.experience * 0.5);
    general.dedication = Math.round(general.dedication * 0.5);
    for (const kind of ['domestic', 'war'] as const) {
      // 특기가 없는 장수는 다음 1월에 바로 얻는다.
      writeTraitSlot(state, general.id, kind, { ...traitSlot(state, general.id, kind), nextAge: 0 });
    }
    if (general.proficiency)
      general.proficiency = Object.fromEntries(
        Object.entries(general.proficiency).map(([arm, value]) => [arm, Math.round(value * 0.5)]),
      );
    releaseExcess(state, general);
    const particle = koreanParticle(general.name, '이/가') || '이(가)';
    return {
      ...success([textPart('나이가 들어 '), actPart('retire', '은퇴'), textPart('하고 자손에게 자리를 물려줍니다.')]),
      ...(general.nationId === null
        ? {}
        : {
            history: [
              {
                nationId: general.nationId,
                ...logSentence([
                  generalPart(general),
                  textPart(`${particle} `),
                  actPart('retire', '은퇴'),
                  textPart('하고 그 자손이 유지를 이어받았습니다.'),
                ]),
              },
            ],
          }),
    };
  }),
});

const resetTrait = (kind: TraitKind): CommandDef => {
  const key = kind === 'domestic' ? 'reset_domestic_trait' : 'reset_war_trait',
    label = TRAIT_KIND_NAMES[kind],
    name = `${label} 특기 초기화`;
  return defineBasic({
    key,
    name,
    category: 'personal',
    args: noArgs,
    check(view, actor) {
      if (generalTrait(view.generals[actor.generalId]!, kind) === null)
        return fail('BAD_STATE', `${label} 특기가 없습니다.`);
      // 전투 특기가 바뀌면 통솔 상한이 내려가 전장에 나간 병력을 덜게 된다.
      if (kind === 'war' && battleBusy(view, { generalIds: [actor.generalId] })) return fail('BATTLE_BUSY', '전투 중');
      const remaining = traitSlot(view, actor.generalId, kind).resetFrom - strategyMonth(actor.tick ?? 0);
      return remaining > 0 ? fail('BAD_STATE', `${remaining}개월 더 기다려야 합니다.`) : null;
    },
    change: twoTurns(key, '새로운 적성을 찾는', (state, actor) => {
      const general = state.generals[actor.generalId]!,
        { used } = traitSlot(state, general.id, kind),
        tick = actor.tick ?? 0;
      writeTraitSlot(state, general.id, kind, {
        used: usedTraits(used, generalTrait(general, kind), kind, addedTraits(state)),
        nextAge: ageOf(state, actor.generalId, tick) + 1,
        // 준비한 한 턴은 대기에서 뺀다.
        resetFrom: strategyMonth(tick) + BASIC_GENERAL_RULES.traitResetMonths - 1,
      });
      // 징병 특기를 잃으면 통솔 상한이 내려간다.
      clearTrait(general, kind);
      releaseExcess(state, general);
      return success([textPart('새로운 '), actPart(key, `${label} 특기`), textPart('를 얻을 준비가 되었습니다.')]);
    }),
  });
};

const drill = defineBasic({
  key: 'drill',
  name: '단련',
  category: 'military',
  args: noArgs,
  check(view, actor) {
    const failure = member(view, actor);
    if (failure) return failure;
    const units = commandedUnits(view, view.campaign?.units, actor.generalId);
    if (!units.length) return fail('NO_CREW', '병력이 없습니다.');
    if (units.some((unit) => !actor.unitSet?.crewTypes.some((row) => row.id === unit.crewType)))
      return fail('NO_UNIT_SET', '이 병종의 정보를 찾지 못했습니다.');
    if (!units.some((unit) => unit.train >= BASIC_GENERAL_RULES.drillMinimum))
      return fail('BAD_STATE', '훈련이 부족합니다.');
    if (!units.some((unit) => Math.min(unit.train, unit.atmos) >= BASIC_GENERAL_RULES.drillMinimum))
      return fail('BAD_STATE', '사기가 부족합니다.');
    const general = view.generals[actor.generalId]!,
      cost = developmentCost(view, actor.tick ?? 0) * DEVELOPMENT_FACTORS.drill;
    if (general.gold < cost) return fail('NO_GOLD', '금이 부족합니다.');
    return general.rice < cost ? fail('NO_RICE', '쌀이 부족합니다.') : null;
  },
  change(state, actor, _args, rng) {
    const general = state.generals[actor.generalId]!,
      units = commandedUnits(state, state.campaign?.units, general.id).filter(
        (unit) => Math.min(unit.train, unit.atmos) >= BASIC_GENERAL_RULES.drillMinimum,
      );
    const roll = rng.next(),
      multiplier = roll < 0.34 ? 3 : roll < 0.67 ? 2 : 1;
    const gains = new Map<number, number>();
    for (const unit of units) {
      const arm = actor.unitSet!.crewTypes.find((row) => row.id === unit.crewType)!.armType;
      const score = Math.round((unit.troops * unit.train * unit.atmos) / 20 / 10000) * multiplier;
      gains.set(arm, (gains.get(arm) ?? 0) + score);
    }
    const rows = [...gains].sort((a, b) => a[0] - b[0]);
    for (const [arm, score] of rows) raiseProficiency(general, arm, score);
    general.experience = Math.round(general.experience + units.reduce((sum, unit) => sum + unit.troops, 0) / 400);
    const cost = developmentCost(state, actor.tick ?? 0) * DEVELOPMENT_FACTORS.drill;
    general.gold -= cost;
    general.rice -= cost;
    addStatExperience(state, general.id, pickStat(general, rng), 1);
    return success([
      actPart('drill', '단련'),
      ...(multiplier === 2
        ? [textPart('으로 ')]
        : ([
            textPart('이 '),
            {
              t: 'tone',
              v: multiplier === 3 ? 'good' : 'bad',
              parts: [textPart(multiplier === 3 ? '일취월장' : '지지부진')],
            },
            textPart('하여 '),
          ] satisfies LogPart[])),
      ...rows.flatMap(([arm, score], index) => [
        textPart(`${index ? ', ' : ''}${actor.unitSet!.armTypes[String(arm)] ?? '병종'} 숙련도가 `),
        numPart(score),
      ]),
      textPart(' 향상되었습니다.'),
    ]);
  },
});

interface Scene {
  weight?: number;
  texts: readonly string[];
  experience: number;
  stat?: 'leadership' | 'strength' | 'intel';
  gold?: number;
  rice?: number;
  wound?: true;
  heavyWound?: true;
}
export const TRAVEL_SCENES: readonly Scene[] = [
  {
    experience: 30,
    texts: [
      '아무 일도 일어나지 않았습니다.',
      '명사와 설전을 벌였으나 망신만 당했습니다.',
      '동네 장사에게 힘겨루기를 걸었다가 보기 좋게 나가떨어졌습니다.',
    ],
  },
  {
    experience: 60,
    texts: ['주점에서 사람들과 어울려 술을 마셨습니다.', '위기에 빠진 사람을 구해 주었습니다.'],
  },
  {
    experience: 60,
    stat: 'leadership',
    weight: 2,
    texts: ['백성들에게 현인의 가르침을 들려주었습니다.', '어느 집에서 달아난 가축을 찾아 주었습니다.'],
  },
  {
    experience: 60,
    stat: 'strength',
    weight: 2,
    texts: ['동네 장사와 힘겨루기를 해서 멋지게 이겼습니다.', '어느 집의 무너진 울타리를 고쳐 주었습니다.'],
  },
  {
    experience: 60,
    stat: 'intel',
    weight: 2,
    texts: ['어느 명사와 설전을 벌여 상대의 말문을 막았습니다.', '거리에서 글 모르는 아이들을 모아 글을 가르쳤습니다.'],
  },
  { experience: 30, gold: 300, texts: ['지나가던 행인에게 금 300을 받았습니다.'] },
  { experience: 30, rice: 300, texts: ['지나가던 행인에게 쌀 300을 받았습니다.'] },
  {
    experience: 30,
    gold: -200,
    texts: ['산적을 만나 금 200을 빼앗겼습니다.', '돈 200을 빌려주었다가 떼였습니다.'],
  },
  { experience: 30, rice: -200, texts: ['쌀 200을 빌려주었다가 떼였습니다.'] },
  { experience: 30, wound: true, texts: ['호랑이에게 물려 다쳤습니다.', '곰에게 할퀴어 다쳤습니다.'] },
  { experience: 60, wound: true, texts: ['위기에 빠진 사람을 구하다가 다쳤습니다.'] },
  {
    experience: 30,
    heavyWound: true,
    texts: ['호랑이에게 물려 크게 다쳤습니다.', '곰에게 할퀴어 크게 다쳤습니다.'],
  },
  { experience: 60, wound: true, heavyWound: true, texts: ['위기에 빠진 사람을 구하다가 죽을 뻔했습니다.'] },
  { experience: 60, stat: 'strength', gold: 300, texts: ['산적과 싸워 금 300을 빼앗았습니다.'] },
  {
    experience: 60,
    stat: 'strength',
    rice: 300,
    texts: ['호랑이를 잡아 고기 300을 얻었습니다.', '곰을 잡아 고기 300을 얻었습니다.'],
  },
  { experience: 60, stat: 'intel', gold: 300, texts: ['돈을 빌려주었다가 이자 300을 받았습니다.'] },
  { experience: 60, stat: 'intel', rice: 300, texts: ['쌀을 빌려주었다가 이자 300을 받았습니다.'] },
];
const travel = defineBasic({
  key: 'travel',
  name: '견문',
  category: 'personal',
  args: noArgs,
  check: () => null,
  change(state, actor, _args, rng) {
    const general = state.generals[actor.generalId]!;
    let roll = rng.next() * TRAVEL_SCENES.reduce((sum, row) => sum + (row.weight ?? 1), 0);
    const scene = TRAVEL_SCENES.find((row) => (roll -= row.weight ?? 1) < 0) ?? TRAVEL_SCENES[0]!;
    const text = rng.pick(scene.texts);
    general.experience += scene.experience;
    if (scene.stat) addStatExperience(state, general.id, scene.stat, 2);
    general.gold = Math.max(0, general.gold + (scene.gold ?? 0));
    general.rice = Math.max(0, general.rice + (scene.rice ?? 0));
    const wound = (scene.wound ? rng.int(10, 20) : 0) + (scene.heavyWound ? rng.int(20, 50) : 0);
    if (wound) general.injury = Math.min(80, general.injury + wound);
    return success([actPart('travel', '견문'), textPart(` 중에 ${text}`)]);
  },
});

export const basicGeneralCommands: readonly CommandDef[] = [
  forcedMarch,
  procure,
  searchTalent,
  gift,
  joinGeneral,
  retire,
  resetTrait('domestic'),
  resetTrait('war'),
  drill,
  travel,
];
export const basicStatScore = (view: WorldView, id: number): number => {
  const stats = commandFiveStats(view, view.generals[id]!);
  return stats ? Math.round((stats.leadership + stats.strength + stats.intel) / 3) : 0;
};
