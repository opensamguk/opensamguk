// core2026 df6c926의 준비 없는 국가 전략 3종을 D-074 기준으로 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import type { Rng } from '@opensamguk/shared';
import { z } from 'zod';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { protectionEndTick } from '../clock/protection';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { fail, positive, relation, targetGeneral } from '../commands/support';
import type { Actor, CommandDef, CommandResult, Failure } from '../commands/types';
import { readNationStrategy, strategyMonth, type StrategyKey } from './state';

import { nationPhilosophy } from '../personnel/nationPhilosophy';

const WAIT_FACTOR = {
  nation_mobilize: 4,
  nation_rivalry: 16,
  nation_raid: 16,
  nation_desperate: 8,
  nation_flood: 4,
  nation_false_report: 4,
  nation_volunteers: 10,
} as const;
export function strategyMembers(view: WorldView, nationId: number, tick: number): number {
  const year = toGameDate(view.startYear, tick).year;
  return Math.max(
    10,
    Object.values(view.generals).filter(
      (row) => row.nationId === nationId && row.activeFromYear <= year && row.removedAt === undefined,
    ).length,
  );
}
// 국가 성향이 전략 대기를 줄이거나 늘린다. 원작은 준비 턴을 빼기 전의 값에 곱한다.
export function strategyDelay(philosophy: string | undefined, months: number): number {
  const delay = nationPhilosophy(philosophy)?.delay;
  return delay ? Math.round((months * delay[0]) / delay[1]) : months;
}
interface StrategySpec<A> {
  key: StrategyKey;
  name: string;
  minOfficerLevel: number;
  args: z.ZodType<A>;
  check(view: WorldView, actor: Actor, args: A): Failure | null;
  // 실행할 때 얻는 경험과 공헌. 비우면 5다.
  gain?: number;
  // 실행 전에 준비하는 턴 수. 다시 쓰기까지의 대기에서 뺀다.
  preReqTurn?: number;
  change(state: WorldState, actor: Actor, args: A, rng: Rng): Omit<CommandResult, 'effects'>;
}
export function defineStrategy<A>(spec: StrategySpec<A>): CommandDef {
  const check = (view: WorldView, actor: Actor, raw: unknown): Failure | null => {
    const general = targetGeneral(view, actor.generalId);
    if (!general) return fail('NO_ACTOR', '장수가 없습니다.');
    if (general.nationId === null || !view.nations[general.nationId])
      return fail('NOT_NATION', '국가에 소속되어야 합니다.');
    if (view.cities[general.cityKey]?.nationId !== general.nationId)
      return fail('NOT_OWN_CITY', '자기 국가 도시에서만 가능합니다.');
    if (
      !Number.isInteger(general.officerLevel) ||
      general.officerLevel < spec.minOfficerLevel ||
      general.officerLevel > 12
    )
      return fail('NOT_RULER', '지금 맡은 직책으로는 이 전략을 쓸 수 없습니다.');
    const parsed = spec.args.safeParse(raw);
    if (!parsed.success) return fail('BAD_ARGS', '명령에 넣은 값이 맞지 않습니다.');
    const targetFailure = spec.check(view, actor, parsed.data);
    if (targetFailure) return targetFailure;
    const state = readNationStrategy(view.nationStrategy);
    if (!state) return fail('COMMAND_DISABLED', '이 월드에서 꺼진 명령입니다.');
    const current = strategyMonth(actor.tick ?? 0),
      cooldown = state.nations[general.nationId];
    if ((cooldown?.strategicUntil ?? 0) > current) return fail('BAD_STATE', '다음 전략을 쓰려면 더 기다려야 합니다.');
    const remaining = (cooldown?.commands[spec.key] ?? 0) - current;
    return remaining > 0 ? fail('BAD_STATE', `${remaining}개월 더 기다려야 합니다.`) : null;
  };
  return {
    key: spec.key,
    name: spec.name,
    category: 'strategy',
    target: 'nation',
    args: spec.args,
    precheck: check,
    check,
    execute(view, actor, raw, rng) {
      const failure = check(view, actor, raw);
      if (failure) throw new Error(failure.message);
      const state = cloneWorld(view),
        general = state.generals[actor.generalId]!,
        nationId = general.nationId!,
        tick = actor.tick ?? 0,
        current = strategyMonth(tick);
      // 의병처럼 장수 수를 바꾸는 전략도 실행 전 인원으로 대기를 정한다.
      const count = strategyMembers(state, nationId, tick);
      const result = spec.change(state, actor, spec.args.parse(raw), rng);
      const ledger = readNationStrategy(state.nationStrategy)!;
      const cooldown = (ledger.nations[nationId] ??= { strategicUntil: 0, commands: {} });
      const { philosophy } = state.nations[nationId]!;
      // 피장파장은 국가 전체의 전략 기한을 걸지 않고 자기 대기도 늘 8개월이다.
      const { key } = spec;
      if (key !== 'nation_tit_for_tat')
        cooldown.strategicUntil = current + Math.round(9 * (nationPhilosophy(philosophy)?.globalDelay ?? 1));
      cooldown.commands[key] =
        current +
        (key === 'nation_tit_for_tat'
          ? 8
          : strategyDelay(philosophy, Math.round(Math.sqrt(count * WAIT_FACTOR[key]) * 10))) -
        (spec.preReqTurn ?? 0);
      state.nationStrategy = ledger;
      general.experience += spec.gain ?? 5;
      general.dedication += spec.gain ?? 5;
      return { ...result, effects: [{ kind: 'world', state }] };
    },
  };
}

const nationArgs = z.strictObject({ nationId: positive });
export const mutableDiplomacy = (state: WorldState, own: number, target: number) =>
  state.diplomacies.find((row) => row.nationA === Math.min(own, target) && row.nationB === Math.max(own, target))!;
export const targetNationFailure = (view: WorldView, actor: Actor, nationId: number) =>
  !view.nations[nationId] || view.generals[actor.generalId]!.nationId === nationId
    ? fail('BAD_TARGET', '다른 국가를 골라야 합니다.')
    : null;
/** 급습이 당기는 개전 때다. 전쟁 보호가 끝나는 때보다 앞당기지 못한다. */
const raidOpensAt = (view: WorldView, actor: Actor) => Math.max(actor.tick ?? 0, protectionEndTick(view));
const nationRecord = (state: WorldState, actor: Actor, nationId: number, name: string) => {
  const ownId = state.generals[actor.generalId]!.nationId!,
    text = `${name}: ${state.nations[ownId]!.name} → ${state.nations[nationId]!.name}`;
  return {
    logs: [{ kind: 'success' as const, text }],
    history: [ownId, nationId].map((id) => ({ nationId: id, text })),
  };
};

export const nationStrategyCommands: readonly CommandDef[] = [
  defineStrategy({
    key: 'nation_mobilize',
    name: '백성동원',
    minOfficerLevel: 5,
    args: z.strictObject({ cityKey: positive }),
    check(view, actor, { cityKey }) {
      const city = view.cities[cityKey];
      if (!city) return fail('BAD_TARGET', '없는 도시입니다.');
      return city.nationId === view.generals[actor.generalId]!.nationId
        ? null
        : fail('BAD_TARGET', '자국 도시에만 쓸 수 있습니다.');
    },
    change(state, actor, { cityKey }) {
      const city = state.cities[cityKey]!;
      city.defence = Math.max(city.defence, Math.round(city.defenceMax * 0.8));
      city.wall = Math.max(city.wall, Math.round(city.wallMax * 0.8));
      return {
        logs: [{ kind: 'success', text: `백성동원: ${city.name} 수비 ${city.defence}, 성벽 ${city.wall}` }],
        history: [{ nationId: state.generals[actor.generalId]!.nationId!, text: `백성동원: ${city.name}` }],
      };
    },
  }),
  defineStrategy({
    key: 'nation_rivalry',
    name: '이호경식',
    minOfficerLevel: 11,
    args: nationArgs,
    check(view, actor, { nationId }) {
      const failure = targetNationFailure(view, actor, nationId);
      if (failure) return failure;
      const diplomacy = relation(view, view.generals[actor.generalId]!.nationId!, nationId);
      return diplomacy?.state === 'WAR' || diplomacy?.state === 'DECLARED'
        ? null
        : fail('NOT_WAR', '선포 중이거나 전쟁 중인 국가에만 쓸 수 있습니다.');
    },
    change(state, actor, { nationId }) {
      const diplomacy = mutableDiplomacy(state, state.generals[actor.generalId]!.nationId!, nationId);
      diplomacy.untilTick = (diplomacy.state === 'WAR' ? (actor.tick ?? 0) : diplomacy.untilTick) + TICKS_PER_MONTH;
      diplomacy.state = 'DECLARED';
      return nationRecord(state, actor, nationId, '이호경식');
    },
  }),
  defineStrategy({
    key: 'nation_raid',
    name: '급습',
    minOfficerLevel: 11,
    args: nationArgs,
    check(view, actor, { nationId }) {
      const failure = targetNationFailure(view, actor, nationId);
      if (failure) return failure;
      const diplomacy = relation(view, view.generals[actor.generalId]!.nationId!, nationId);
      if (diplomacy?.state !== 'DECLARED' || diplomacy.untilTick - (actor.tick ?? 0) < TICKS_PER_MONTH)
        return fail('NOT_WAR', '선포 기간이 1개월 이상 남은 국가에만 쓸 수 있습니다.');
      return diplomacy.untilTick - raidOpensAt(view, actor) >= TICKS_PER_MONTH
        ? null
        : fail('PROTECTED', '초반 보호 기간이 끝나기 전으로는 개전을 앞당길 수 없습니다.');
    },
    change(state, actor, { nationId }) {
      mutableDiplomacy(state, state.generals[actor.generalId]!.nationId!, nationId).untilTick = raidOpensAt(
        state,
        actor,
      );
      return nationRecord(state, actor, nationId, '급습');
    },
  }),
];
