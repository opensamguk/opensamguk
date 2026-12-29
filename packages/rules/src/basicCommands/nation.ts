// core2026 81e101f packages/logic/src/actions/turn/nation의 che_필사즉생, che_수몰, che_허보, che_의병모집,
// che_피장파장, che_초토화, che_국호변경, che_국기변경을 우리 월드에 맞춰 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { koreanParticle, type LogPart, type Rng } from '@opensamguk/shared';
import { z } from 'zod';
import { toGameDate } from '../clock/clock';
import { actPart, cityPart, generalPart, logSentence, nationPart, numPart, textPart } from '../commands/logging';
import { fail, positive, noArgs, relation, success, targetGeneral } from '../commands/support';
import type { Actor, CommandDef, CommandResult, Failure } from '../commands/types';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { defineStrategy, strategyDelay, strategyMembers, targetNationFailure } from '../nationStrategy/commands';
import { STRATEGY_KEYS, strategyMonth, type StrategyKey } from '../nationStrategy/state';
import { withPrepare } from '../preparedTurns/withPrepare';
import { refreshSupply } from '../supply';
import { battleBusy } from '../tactical/world';
import { nameWidth, NATION_COLORS, NATION_NAME_WIDTH } from './nationName';
export { nameWidth, NATION_COLORS };
import { isWandering } from '../nationLifecycle/state';
import { addRecruit, averageProficiency, presentGenerals, recruitName, recruitRoom } from './recruits';
import { basicEnabled, basicNation, blockDiplomacy, DIPLOMACY_BLOCK, diplomacyBlockedMonths } from './state';

export const BASIC_NATION_KEYS = [
  'nation_desperate',
  'nation_flood',
  'nation_false_report',
  'nation_volunteers',
  'nation_tit_for_tat',
  'nation_scorch',
  'nation_rename',
  'nation_flag',
] as const;
const basicKeys: ReadonlySet<string> = new Set(BASIC_NATION_KEYS);
/** 수뇌(직책 5~12)가 쓰는 명령이다. 월드에서 꺼졌는지는 명령 검사가 따로 거절한다. */
export function canExecuteBasicNationCommand(_view: object, level: number, key: string): boolean {
  return Number.isInteger(level) && level >= 5 && level <= 12 && basicKeys.has(key);
}
export const BASIC_NATION_RULES = {
  militiaYears: 3,
  counterDelay: 60,
  counterMinimum: 72,
} as const;

const off = (view: WorldView): Failure | null =>
  basicEnabled(view) ? null : fail('COMMAND_DISABLED', '이 월드에서 꺼진 명령입니다.');
const own = <W extends WorldView>(view: W, actor: Actor): W['nations'][number] =>
  view.nations[view.generals[actor.generalId]!.nationId!]!;
const atWar = (view: WorldView, nationId: number) =>
  view.diplomacies.some((row) => row.state === 'WAR' && (row.nationA === nationId || row.nationB === nationId));
const cityArgs = z.strictObject({ cityKey: positive });
const subject = (name: string) => `${koreanParticle(name, '이/가') || '이(가)'} `;
type Reports = NonNullable<CommandResult['reports']>;
/** 명령한 장수를 뺀 그 국가의 모든 장수에게 같은 기록을 보낸다. */
function broadcast(state: WorldState, actor: Actor, nationId: number, parts: readonly LogPart[]): Reports {
  const sentence = logSentence([...parts]);
  return presentGenerals(state, actor.tick ?? 0)
    .filter((row) => row.nationId === nationId && row.id !== actor.generalId)
    .sort((a, b) => a.id - b.id)
    .map((row) => ({ generalId: row.id, ...sentence }));
}
/** 전략을 쓴 장수가 앞에 오는 문장. 자국 장수와 자국 기록에 쓴다. */
const byActor = (state: WorldState, actor: Actor, parts: readonly LogPart[]): LogPart[] => {
  const general = state.generals[actor.generalId]!;
  return [generalPart(general), textPart(subject(general.name)), ...parts];
};

function enemyCity(view: WorldView, actor: Actor, cityKey: number, declared: boolean): Failure | null {
  const city = view.cities[cityKey],
    nation = own(view, actor);
  if (!city) return fail('BAD_TARGET', '없는 도시입니다.');
  if (city.nationId === null || city.nationId === nation.id)
    return fail('BAD_TARGET', '다른 국가의 도시를 골라야 합니다.');
  if (city.kind === 'FIELD') return fail('BAD_TARGET', '전장에는 쓸 수 없습니다.');
  const state = relation(view, nation.id, city.nationId)?.state;
  return state === 'WAR' || (declared && state === 'DECLARED')
    ? null
    : fail('NOT_WAR', declared ? '선포 중이거나 교전 중인 국가에만 쓸 수 있습니다.' : '교전 중인 국가가 아닙니다.');
}

/** 준비 턴 수를 한 번만 적어 준비와 대기 계산이 어긋나지 않게 한다. */
const preparedStrategy = <A>(spec: Parameters<typeof defineStrategy<A>>[0] & { preReqTurn: number }): CommandDef =>
  withPrepare(defineStrategy(spec), { preReqTurn: spec.preReqTurn });

const lastStand = preparedStrategy({
  key: 'nation_desperate',
  name: '필사즉생',
  minOfficerLevel: 5,
  preReqTurn: 2,
  gain: 15,
  args: noArgs,
  check: (view, actor) =>
    off(view) ?? (atWar(view, own(view, actor).id) ? null : fail('NOT_WAR', '전쟁 중이 아닙니다.')),
  change(state, actor) {
    const nation = own(state, actor);
    let changed = 0;
    for (const unit of state.campaign?.units ?? []) {
      if (state.generals[unit.commanderId]?.nationId !== nation.id || Math.min(unit.train, unit.atmos) >= 100) continue;
      // 이미 전장에 든 부곡은 전투가 끝날 때 전장의 수치로 돌아온다.
      if (battleBusy(state, { unitIds: [unit.id] })) continue;
      unit.train = Math.max(unit.train, 100);
      unit.atmos = Math.max(unit.atmos, 100);
      changed++;
    }
    if (changed) {
      if (state.campaign!.revision === 2_147_483_647) throw new Error('휘하 변경 번호 한도를 넘었습니다.');
      state.campaign!.revision++;
    }
    const sentence = logSentence([
      actPart('nation_desperate', '필사즉생'),
      textPart(': 부곡 '),
      numPart(changed),
      textPart('개의 훈련과 사기를 100으로 올렸습니다.'),
    ]);
    const announce = byActor(state, actor, [actPart('nation_desperate', '필사즉생'), textPart('을 발동했습니다.')]);
    return {
      ...success(sentence.parts),
      reports: broadcast(state, actor, nation.id, announce),
      history: [{ nationId: nation.id, ...logSentence(announce) }],
    };
  },
});

const flood = preparedStrategy({
  key: 'nation_flood',
  name: '수몰',
  minOfficerLevel: 5,
  preReqTurn: 2,
  gain: 15,
  args: cityArgs,
  check: (view, actor, { cityKey }) => off(view) ?? enemyCity(view, actor, cityKey, false),
  change(state, actor, { cityKey }) {
    const nation = own(state, actor),
      city = state.cities[cityKey]!;
    city.defence = Math.round(city.defence * 0.2);
    city.wall = Math.round(city.wall * 0.2);
    const act = [cityPart(city), textPart('에 '), actPart('nation_flood', '수몰')],
      announce = byActor(state, actor, [...act, textPart('을 발동했습니다.')]);
    return {
      ...success([...act, textPart('을 발동했습니다.')]),
      reports: [
        ...broadcast(state, actor, nation.id, announce),
        ...broadcast(state, actor, city.nationId!, [...act, textPart('이 발동되었습니다.')]),
      ],
      history: [
        { nationId: nation.id, ...logSentence(announce) },
        {
          nationId: city.nationId!,
          ...logSentence([
            nationPart(nation),
            textPart('의 '),
            ...byActor(state, actor, [textPart('아국의 '), ...act, textPart('을 발동했습니다.')]),
          ]),
        },
      ],
    };
  },
});

const falseReport = preparedStrategy({
  key: 'nation_false_report',
  name: '허보',
  minOfficerLevel: 5,
  preReqTurn: 1,
  gain: 10,
  args: cityArgs,
  check: (view, actor, { cityKey }) => off(view) ?? enemyCity(view, actor, cityKey, true),
  change(state, actor, { cityKey }, rng) {
    const nation = own(state, actor),
      city = state.cities[cityKey]!,
      enemyId = city.nationId!;
    const havens = Object.values(state.cities)
      .filter((row) => row.nationId === enemyId && row.supplied)
      .map((row) => row.cityKey)
      .sort((a, b) => a - b);
    const inside = presentGenerals(state, actor.tick ?? 0)
      .filter((row) => row.nationId === enemyId && row.cityKey === cityKey)
      .filter((row) => !battleBusy(state, { generalIds: [row.id] }))
      .sort((a, b) => a.id - b.id);
    const ids = new Set(inside.map((row) => row.id));
    // 남의 부곡을 맡은 부장은 부곡 주인과 함께 움직이므로 따로 흩지 않는다.
    const led = new Set(
      (state.campaign?.units ?? [])
        .filter((unit) => unit.ownerId !== unit.commanderId && ids.has(unit.ownerId))
        .map((unit) => unit.commanderId),
    );
    const reports: Reports = [];
    for (const general of havens.length ? inside.filter((row) => !led.has(row.id)) : []) {
      let next = rng.pick(havens);
      if (next === cityKey) next = rng.pick(havens);
      reports.push({
        generalId: general.id,
        ...logSentence([
          textPart('상대의 '),
          actPart('nation_false_report', '허보'),
          textPart('에 당했다! '),
          cityPart(state.cities[next]!),
          textPart(next === cityKey ? '에 그대로 머물렀습니다.' : ' 방면으로 이동했습니다.'),
        ]),
      });
      if (next === cityKey) continue;
      const moving = state.generals[general.id]!;
      moving.cityKey = next;
      delete moving.movePath;
    }
    const moved = reports.filter((row) => state.generals[row.generalId]!.cityKey !== cityKey).length;
    const act = [cityPart(city), textPart('에 '), actPart('nation_false_report', '허보')],
      announce = byActor(state, actor, [...act, textPart('를 발동했습니다.')]);
    return {
      ...success([...act, textPart('를 발동했습니다. 장수 '), numPart(moved), textPart('명이 흩어졌습니다.')]),
      reports: [...broadcast(state, actor, nation.id, announce), ...reports],
      history: [
        { nationId: nation.id, ...logSentence(announce) },
        {
          nationId: enemyId,
          ...logSentence([
            nationPart(nation),
            textPart('의 '),
            ...byActor(state, actor, [textPart('아국의 '), ...act, textPart('를 발동했습니다.')]),
          ]),
        },
      ],
    };
  },
});

const militia = preparedStrategy({
  key: 'nation_volunteers',
  name: '의병모집',
  minOfficerLevel: 5,
  preReqTurn: 2,
  gain: 15,
  args: noArgs,
  check(view, actor) {
    const failure = off(view);
    if (failure) return failure;
    if (toGameDate(view.startYear, actor.tick ?? 0).year < view.startYear + BASIC_NATION_RULES.militiaYears)
      return fail('PROTECTED', '처음 3년 동안은 의병을 모집할 수 없습니다.');
    return recruitRoom(view) < 1 ? fail('AT_MAX', '장수가 가득 차 더 늘릴 수 없습니다.') : null;
  },
  change(state, actor, _args, rng) {
    const general = state.generals[actor.generalId]!,
      nation = own(state, actor),
      present = presentGenerals(state, actor.tick ?? 0),
      members = present.filter((row) => row.nationId === nation.id),
      settled = Object.keys(state.nations)
        .map(Number)
        .filter((id) => !isWandering(state, id));
    const average =
      present.filter((row) => row.nationId !== null && settled.includes(row.nationId)).length / settled.length;
    const count = Math.min(recruitRoom(state), 3 + Math.round(average / 8));
    const mean = (field: 'experience' | 'dedication') =>
      Math.trunc(members.reduce((sum, row) => sum + row[field], 0) / members.length) || 2000;
    const base = {
      origin: 'volunteer',
      nationId: nation.id,
      cityKeys: [general.cityKey],
      age: 20,
      lifespan: 10,
      experience: mean('experience'),
      dedication: mean('dedication'),
      kinds: [5, 5, 0],
      proficiency: averageProficiency(members),
      // 스무 살이라 다음 1월에 바로 특기를 얻는다.
      traitAges: [19, 19],
    } as const;
    const announce = byActor(state, actor, [actPart('nation_volunteers', '의병모집'), textPart('을 발동했습니다.')]);
    const reports = broadcast(state, actor, nation.id, announce);
    // 이름을 모두 정한 뒤 한 명씩 만든다.
    const names: string[] = [];
    while (names.length < count) names.push(recruitName(state, rng, names));
    for (const name of names) addRecruit(state, actor, { ...base, name }, rng);
    const sentence = logSentence([
      cityPart(state.cities[general.cityKey]!),
      textPart('에서 '),
      actPart('nation_volunteers', '의병모집'),
      textPart('으로 '),
      numPart(names.length),
      textPart('명이 모였습니다.'),
    ]);
    return {
      ...success(sentence.parts),
      reports,
      history: [
        { nationId: nation.id, ...logSentence(announce) },
        { nationId: nation.id, ...sentence },
      ],
    };
  },
});

export const COUNTER_TARGETS = STRATEGY_KEYS.filter((key) => key !== 'nation_tit_for_tat');
const STRATEGY_NAMES: Readonly<Record<StrategyKey, string>> = {
  nation_mobilize: '백성동원',
  nation_rivalry: '이호경식',
  nation_raid: '급습',
  nation_desperate: '필사즉생',
  nation_flood: '수몰',
  nation_false_report: '허보',
  nation_volunteers: '의병모집',
  nation_tit_for_tat: '피장파장',
};
const counter = preparedStrategy({
  key: 'nation_tit_for_tat',
  name: '피장파장',
  minOfficerLevel: 5,
  preReqTurn: 1,
  gain: 10,
  args: z.strictObject({
    nationId: positive,
    strategy: z.enum(COUNTER_TARGETS as [StrategyKey, ...StrategyKey[]]),
  }),
  check(view, actor, args) {
    const failure = off(view) ?? targetNationFailure(view, actor, args.nationId);
    if (failure) return failure;
    const nation = own(view, actor),
      state = relation(view, nation.id, args.nationId)?.state;
    if (state !== 'WAR' && state !== 'DECLARED')
      return fail('NOT_WAR', '선포 중이거나 교전 중인 국가에만 쓸 수 있습니다.');
    const until = view.nationStrategy?.nations[nation.id]?.commands[args.strategy] ?? 0;
    return until > strategyMonth(actor.tick ?? 0) ? fail('BAD_STATE', '그 전략은 아직 쓸 수 없습니다.') : null;
  },
  change(state, actor, args) {
    const nation = own(state, actor),
      target = state.nations[args.nationId]!,
      ledger = state.nationStrategy!,
      tick = actor.tick ?? 0,
      current = strategyMonth(tick);
    const theirs = (ledger.nations[target.id] ??= { strategicUntil: 0, commands: {} }),
      ours = (ledger.nations[nation.id] ??= { strategicUntil: 0, commands: {} });
    theirs.commands[args.strategy] =
      Math.max(theirs.commands[args.strategy] ?? 0, current) + BASIC_NATION_RULES.counterDelay;
    ours.commands[args.strategy] =
      current +
      Math.max(
        strategyDelay(nation.philosophy, Math.round(Math.sqrt(strategyMembers(state, nation.id, tick) * 2) * 10)),
        BASIC_NATION_RULES.counterMinimum,
      );
    const name = STRATEGY_NAMES[args.strategy];
    const strategy = [actPart(args.strategy, name), textPart(' 전략의 '), actPart('nation_tit_for_tat', '피장파장')],
      announce = byActor(state, actor, [
        nationPart(target),
        textPart('에 '),
        ...strategy,
        textPart('을 발동했습니다.'),
      ]);
    return {
      ...success([nationPart(target), textPart('에 '), ...strategy, textPart('을 발동했습니다.')]),
      reports: [
        ...broadcast(state, actor, nation.id, announce),
        ...broadcast(state, actor, target.id, [textPart('아국에 '), ...strategy, textPart('이 발동되었습니다.')]),
      ],
      history: [
        { nationId: nation.id, ...logSentence(announce) },
        {
          nationId: target.id,
          ...logSentence([
            nationPart(nation),
            textPart('의 '),
            ...byActor(state, actor, [textPart('아국에 '), ...strategy, textPart('을 발동했습니다.')]),
          ]),
        },
      ],
    };
  },
});

interface OfficeSpec<A> {
  key: (typeof BASIC_NATION_KEYS)[number];
  name: string;
  args: z.ZodType<A>;
  check(view: WorldView, actor: Actor, args: A): Failure | null;
  change(state: WorldState, actor: Actor, args: A, rng: Rng): Omit<CommandResult, 'effects'>;
}
// 전략 대기를 쓰지 않는 수뇌 명령이다.
function defineOffice<A>(spec: OfficeSpec<A>): CommandDef {
  const check = (view: WorldView, actor: Actor, raw: unknown): Failure | null => {
    const general = targetGeneral(view, actor.generalId);
    if (!general) return fail('NO_ACTOR', '장수가 없습니다.');
    const nation = general.nationId === null ? undefined : view.nations[general.nationId];
    if (!nation) return fail('NOT_NATION', '국가에 소속되어야 합니다.');
    if (!canExecuteBasicNationCommand(view, general.officerLevel, spec.key))
      return fail('NOT_RULER', '수뇌만 실행할 수 있습니다.');
    const parsed = spec.args.safeParse(raw);
    if (!parsed.success) return fail('BAD_ARGS', '명령에 넣은 값이 맞지 않습니다.');
    const failure = off(view);
    if (failure) return failure;
    const city = view.cities[general.cityKey];
    if (city?.nationId !== nation.id) return fail('NOT_OWN_CITY', '자기 국가 도시에서만 가능합니다.');
    if (!city.supplied) return fail('NO_SUPPLY', '보급이 끊긴 도시입니다.');
    return spec.check(view, actor, parsed.data);
  };
  return {
    key: spec.key,
    name: spec.name,
    category: 'nation',
    target: 'nation',
    args: spec.args,
    precheck: check,
    check,
    execute(view, actor, raw, rng) {
      const failure = check(view, actor, raw);
      if (failure) throw new Error(failure.message);
      const state = cloneWorld(view);
      return { ...spec.change(state, actor, spec.args.parse(raw), rng), effects: [{ kind: 'world', state }] };
    },
  };
}

/** 초토화로 국고에 돌아오는 금과 쌀. 두 자원이 같은 값이다. */
export function scorchRefund(city: WorldView['cities'][number]): number {
  let amount = city.population / 5;
  for (const field of ['agriculture', 'commerce', 'security'] as const) {
    const max = city[`${field}Max`];
    if (max > 0) amount *= (city[field] - max * 0.5) / max + 0.8;
  }
  return Math.max(0, Math.floor(amount));
}
const scorch = withPrepare(
  defineOffice({
    key: 'nation_scorch',
    name: '초토화',
    args: cityArgs,
    check(view, actor, { cityKey }) {
      const nation = own(view, actor),
        city = view.cities[cityKey];
      if (!city) return fail('BAD_TARGET', '없는 도시입니다.');
      if (city.nationId !== nation.id) return fail('BAD_TARGET', '자국 도시에만 쓸 수 있습니다.');
      if (city.kind === 'PASS' || city.kind === 'FIELD') return fail('BAD_TARGET', '도시에만 쓸 수 있습니다.');
      if (nation.capitalCityKey === cityKey) return fail('BAD_TARGET', '수도는 초토화할 수 없습니다.');
      if (!city.supplied) return fail('NO_SUPPLY', '보급이 끊긴 도시입니다.');
      if (diplomacyBlockedMonths(view, nation.id, strategyMonth(actor.tick ?? 0)) > 0)
        return fail('BAD_STATE', '외교 제한 기간이 남아 있습니다.');
      return atWar(view, nation.id) ? fail('BAD_STATE', '평시에만 할 수 있습니다.') : null;
    },
    change(state, actor, { cityKey }) {
      const general = state.generals[actor.generalId]!,
        nation = own(state, actor),
        city = state.cities[cityKey]!,
        refund = scorchRefund(city);
      nation.gold += refund;
      nation.rice += refund;
      for (const field of ['population', 'agriculture', 'commerce', 'security', 'defence', 'wall'] as const)
        city[field] = Math.max(
          Math.round(city[`${field}Max`] * 0.1),
          Math.round(city[field] * (field === 'wall' ? 0.5 : 0.2)),
        );
      city.trust = Math.max(50, city.trust);
      city.nationId = null;
      blockDiplomacy(state, nation.id, actor.tick ?? 0, DIPLOMACY_BLOCK.scorch);
      for (const row of Object.values(state.generals))
        if (row.nationId === nation.id && row.officerLevel >= 5) row.experience = Math.round(row.experience * 0.9);
      general.experience += 15;
      general.dedication += 15;
      refreshSupply(state);
      const particle = koreanParticle(city.name, '을/를') || '을(를)';
      const sentence = logSentence([
        cityPart(city),
        textPart(`${particle} `),
        actPart('nation_scorch', '초토화'),
        textPart('했습니다. 금과 쌀을 각각 '),
        numPart(refund),
        textPart(' 거두었습니다.'),
      ]);
      return { ...success(sentence.parts), history: [{ nationId: nation.id, ...sentence }] };
    },
  }),
  { preReqTurn: 2 },
);

/** 황제가 된 국가. 황제국마다 국호와 국기를 한 번씩 바꿀 수 있다. */
const isEmpire = (view: WorldView, nationId: number) => view.governance?.throne.emperorNationId === nationId;
const rename = defineOffice({
  key: 'nation_rename',
  name: '국호변경',
  args: z.strictObject({
    name: z
      .string()
      .min(1)
      // 기록 조각에 담을 수 없는 글자만 막는다.
      .regex(/^[^<>\r\n]*$/u)
      .refine((value) => nameWidth(value) <= NATION_NAME_WIDTH, '국호는 전각 9자, 반각 18자 이하여야 합니다.'),
  }),
  check(view, actor, { name }) {
    const nation = own(view, actor);
    if (!isEmpire(view, nation.id) || view.nationStrategy!.basic!.nations[String(nation.id)]?.renamed)
      return fail('BAD_STATE', '더는 바꿀 수 없습니다.');
    return Object.values(view.nations).some((row) => row.name === name)
      ? fail('BAD_STATE', '같은 국호를 쓰는 곳이 이미 있습니다.')
      : null;
  },
  change(state, actor, { name }) {
    const general = state.generals[actor.generalId]!,
      nation = own(state, actor),
      before = nationPart(nation);
    nation.name = name;
    basicNation(state, nation.id).renamed = true;
    general.experience += 5;
    general.dedication += 5;
    const sentence = logSentence([
      before,
      textPart(`${koreanParticle(before.t === 'nation' ? before.name : '', '이/가') || '이(가)'} `),
      actPart('nation_rename', '국호'),
      textPart('를 '),
      nationPart(nation),
      textPart(`${koreanParticle(name, '으로/로') || '(으)로'} 바꿨습니다.`),
    ]);
    return { ...success(sentence.parts), history: [{ nationId: nation.id, ...sentence }] };
  },
});
const recolor = defineOffice({
  key: 'nation_flag',
  name: '국기변경',
  args: z.strictObject({ color: z.enum(NATION_COLORS) }),
  check(view, actor) {
    const nation = own(view, actor),
      row = view.nationStrategy!.basic!.nations[String(nation.id)];
    return row?.founded || (isEmpire(view, nation.id) && !row?.recolored)
      ? null
      : fail('BAD_STATE', '더는 바꿀 수 없습니다.');
  },
  change(state, actor, { color }) {
    const general = state.generals[actor.generalId]!,
      nation = own(state, actor);
    nation.color = color;
    const row = basicNation(state, nation.id);
    delete row.founded;
    if (isEmpire(state, nation.id)) row.recolored = true;
    general.experience += 5;
    general.dedication += 5;
    const sentence = logSentence([
      generalPart(general),
      textPart(`${koreanParticle(general.name, '이/가') || '이(가)'} `),
      nationPart(nation),
      textPart('의 '),
      actPart('nation_flag', '국기'),
      textPart('를 바꿨습니다.'),
    ]);
    return { ...success(sentence.parts), history: [{ nationId: nation.id, ...sentence }] };
  },
});

export const basicNationCommands: readonly CommandDef[] = [
  lastStand,
  flood,
  falseReport,
  militia,
  counter,
  scorch,
  rename,
  recolor,
];
