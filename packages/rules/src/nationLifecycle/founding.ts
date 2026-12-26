// core2026 81e101f packages/logic/src/actions/turn/general/che_거병.ts, che_건국.ts를 우리 월드에 맞춰 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { koreanParticle } from '@opensamguk/shared';
import { z } from 'zod';
import { BALANCE } from '../balance';
import { nameWidth, NATION_NAME_WIDTH } from '../basicCommands/nationName';
import { basicEnabled, basicNation, blockDiplomacy, DIPLOMACY_BLOCK, joinWaitFailure } from '../basicCommands/state';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { actPart, cityPart, generalPart, logSentence, nationPart, textPart } from '../commands/logging';
import { commandMeta, defineCommand, fail, noArgs, success } from '../commands/support';
import type { Actor, Failure } from '../commands/types';
import type { WorldView } from '../model/world';
import { nationPhilosophyNames } from '../personnel/nationPhilosophy';
import { nationRestrictions } from '../personnel/nationRestrictions';
import { refreshSupply } from '../supply';

export const FOUNDING = {
  /** 시작 뒤 이 햇수까지만 거병하고 건국할 수 있다. */
  openingYears: 3,
  members: 2,
  cityLevels: [5, 6] as readonly number[],
  color: '#330000',
  rice: 2000,
  strategyMonths: 12,
  uprisingGrowth: 100,
  foundGrowth: 1000,
} as const;

/** 거병한 뒤 아직 건국하지 않은 방랑군. */
export const isUprising = (world: Pick<WorldView, 'nationLifecycle'>, nationId: number | null): boolean =>
  nationId !== null && world.nationLifecycle?.nations[String(nationId)]?.uprising === true;

export const inOpening = (world: Pick<WorldView, 'startYear'>, tick: number): boolean =>
  toGameDate(world.startYear, tick).year < world.startYear + FOUNDING.openingYears;

/** 나라를 세울 수 있는 빈 도시. 소도시와 중도시뿐이다. */
export function foundableCity(world: WorldView, cityKey: number): boolean {
  const city = world.cities[cityKey];
  return (
    city !== undefined &&
    city.kind !== 'PASS' &&
    city.kind !== 'FIELD' &&
    city.nationId === null &&
    FOUNDING.cityLevels.includes(city.level)
  );
}

function periodFailure(world: WorldView, actor: Actor): Failure | null {
  const tick = actor.tick ?? 0;
  if (Math.floor(tick / TICKS_PER_MONTH) < (world.presetRules?.protection.foundUntilMonths ?? 0))
    return fail('PROTECTED', '초반 보호 기간에는 건국하거나 거병할 수 없습니다.');
  return inOpening(world, tick)
    ? null
    : fail('PROTECTED', `시작 뒤 ${FOUNDING.openingYears}년 안에만 거병하고 건국할 수 있습니다.`);
}

/** 방랑군 이름은 장수 이름이다. 같은 이름의 나라가 있으면 '군'과 번호를 붙인다. */
function uprisingName(world: WorldView, name: string): string {
  const used = new Set(Object.values(world.nations).map((nation) => nation.name));
  let candidate = name;
  for (let n = 1; used.has(candidate); n++) candidate = `${name}군${n === 1 ? '' : n}`;
  return candidate;
}

export const uprising = defineCommand({
  key: 'uprising',
  name: '거병',
  category: 'strategy',
  args: noArgs,
  check(world, actor) {
    const general = world.generals[actor.generalId]!;
    if (!world.nationLifecycle) return fail('BAD_STATE', '이 월드에서는 거병할 수 없습니다.');
    if (general.nationId !== null) return fail('BAD_STATE', '재야 장수만 거병할 수 있습니다.');
    return periodFailure(world, actor) ?? joinWaitFailure(world, general.id, actor.tick ?? 0);
  },
  change(state, actor) {
    const general = state.generals[actor.generalId]!,
      city = state.cities[general.cityKey]!,
      tick = actor.tick ?? 0,
      month = Math.floor(tick / TICKS_PER_MONTH),
      meta = commandMeta(state),
      id = meta.nextNationId++;
    state.nations[id] = {
      id,
      name: uprisingName(state, general.name),
      color: FOUNDING.color,
      gold: 0,
      rice: FOUNDING.rice,
      description: '',
      tech: 0,
      philosophy: '',
      level: 0,
      capitalCityKey: null,
      isNpc: general.userId === null,
      financeRates: { taxPercent: 20, salaryPercent: 100 },
      restrictions: { ...nationRestrictions(undefined), warMonth: month },
      diplomaticAidUntilMonth: month + DIPLOMACY_BLOCK.found,
    };
    state.nationLifecycle!.nations[String(id)] = { sinceTick: tick, uprising: true };
    blockDiplomacy(state, id, tick, DIPLOMACY_BLOCK.found);
    if (state.nationStrategy)
      state.nationStrategy.nations[String(id)] = { strategicUntil: month + FOUNDING.strategyMonths, commands: {} };
    general.nationId = id;
    general.officerLevel = BALANCE.RULER_LEVEL;
    general.experience += FOUNDING.uprisingGrowth;
    general.dedication += FOUNDING.uprisingGrowth;
    delete meta.offers[general.id];
    const history = logSentence([
      generalPart(general),
      textPart(`${koreanParticle(general.name, '이/가') || '이(가)'} `),
      cityPart(city),
      textPart('에서 '),
      actPart('uprising', '거병'),
    ]);
    return {
      ...success([cityPart(city), textPart('에서 '), actPart('uprising', '거병'), textPart('했습니다.')]),
      history: [{ nationId: id, ...history }],
    };
  },
});

const found = defineCommand({
  key: 'found',
  name: '건국',
  category: 'strategy',
  args: z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .regex(/^[^<>\r\n]*$/u)
      .refine((value) => nameWidth(value) <= NATION_NAME_WIDTH, '국호는 전각 9자, 반각 18자 이하여야 합니다.'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    philosophy: z.enum(nationPhilosophyNames()).optional(),
  }),
  check(world, actor, args) {
    const general = world.generals[actor.generalId]!;
    if (!isUprising(world, general.nationId))
      return fail('BAD_STATE', '거병한 방랑군만 건국할 수 있습니다. 먼저 거병하세요.');
    if (general.officerLevel !== BALANCE.RULER_LEVEL) return fail('NOT_RULER', '방랑군의 군주만 건국할 수 있습니다.');
    const failure = periodFailure(world, actor) ?? joinWaitFailure(world, general.id, actor.tick ?? 0);
    if (failure) return failure;
    if ((actor.tick ?? 0) < TICKS_PER_MONTH) return fail('PROTECTED', '다음 달부터 건국할 수 있습니다.');
    const members = Object.values(world.generals).filter(
      (row) => row.nationId === general.nationId && row.removedAt === undefined,
    ).length;
    if (members < FOUNDING.members)
      return fail('BAD_STATE', `소속 장수가 ${FOUNDING.members}명 이상이어야 합니다. 임관할 장수를 모으세요.`);
    if (!foundableCity(world, general.cityKey))
      return fail('BAD_TARGET', '빈 소도시나 중도시에서만 건국할 수 있습니다.');
    return Object.values(world.nations).some((nation) => nation.id !== general.nationId && nation.name === args.name)
      ? fail('BAD_STATE', '같은 이름의 국가가 있습니다.')
      : null;
  },
  change(state, actor, args) {
    const general = state.generals[actor.generalId]!,
      nation = state.nations[general.nationId!]!,
      city = state.cities[general.cityKey]!;
    Object.assign(nation, {
      name: args.name,
      color: args.color,
      philosophy: args.philosophy ?? '',
      level: 1,
      capitalCityKey: city.cityKey,
    });
    city.nationId = nation.id;
    delete state.nationLifecycle!.nations[String(nation.id)];
    if (basicEnabled(state)) basicNation(state, nation.id).founded = true;
    general.experience += FOUNDING.foundGrowth;
    general.dedication += FOUNDING.foundGrowth;
    refreshSupply(state);
    const history = logSentence([
      generalPart(general),
      textPart(`${koreanParticle(general.name, '이/가') || '이(가)'} `),
      cityPart(city),
      textPart('에 '),
      nationPart(nation),
      textPart(' '),
      actPart('found', '건국'),
    ]);
    return {
      ...success([
        nationPart(nation),
        textPart(`${koreanParticle(nation.name, '을/를') || '을(를)'} `),
        actPart('found', '건국'),
        textPart('했습니다.'),
      ]),
      history: [{ nationId: nation.id, ...history }],
    };
  },
});

export const foundingCommands = [found, uprising] as const;
