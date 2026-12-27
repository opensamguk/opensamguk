import { z } from 'zod';
import { TICKS_PER_MONTH } from '../clock/constants';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { reconcileNationLifecycle } from '../nationLifecycle/operations';
import type { RecordedInput, ReplayState } from '../replay';
import { registerNewGenerals } from '../replayInputs';
import type { InputKindDefinition, RuleFeatureDefinition } from '../ruleRegistry';
import { affairEffects, type AffairEffects } from '../affairs/effects';
import { AFFAIR_KINDS, affairPayloads, decideAffair, isAffairKind } from '../affairs/input';
import { refundOrders, strandedOrders } from '../affairs/lottery';
import { advanceHistory, historyDue } from './history';
import { invasionDenied, raiseInvasion, settleInvasion } from './invasion';
import { dueScenarioEvents, missingLeaders, provideLeaders, raiseCrowd, raiseNpcNations } from './scenario';
import {
  initialWorldEvents,
  INVASION_LEVELS,
  readWorldEvents,
  WORLD_EVENTS_FEATURE,
  worldEventsConfigSchema,
  type WorldEventsState,
} from './state';

/** 엔진이 월 정산 뒤에 사건을 처리한 걸음이다. */
export const EVENTS_STEP_KIND = 'events.step';
/** 통일한 나라의 사람이 이민족을 부른 입력이다. */
export const INVASION_KIND = 'events.invade';
const tick = z.number().int().min(0).max(2_147_483_647);
const stepSchema = z.strictObject({ tick });
export const invasionPayloadSchema = z.strictObject({ level: z.enum(INVASION_LEVELS) });
export const invasionResultSchema = z.strictObject({ tick, winnerNationId: z.number().int().positive() });
const rejectionSchema = z.strictObject({ code: z.string().min(1), message: z.string().min(1) });

/** 이 달에 할 일이 있는지 본다. 없으면 엔진이 걸음을 남기지 않는다. */
export function worldEventsDue(world: WorldView, monthlyTick: number): boolean {
  if (!world.events || monthlyTick < TICKS_PER_MONTH) return false;
  const { invasion } = world.events;
  if (strandedOrders(world).length) return true;
  // 이민족을 부른 달에는 다음 월 정산부터 다시 센다.
  if (invasion && (invasion.won !== null || invasion.startedTick > monthlyTick)) return false;
  const { crowd, nations } = dueScenarioEvents(world, monthlyTick);
  return crowd || nations || invasion !== null || missingLeaders(world).length > 0 || historyDue(world, monthlyTick);
}

/** 월 정산 바로 뒤의 사건을 차례로 처리한다. 원작처럼 부대장을 채운 뒤에 한 번짜리 사건을 치른다. */
export function advanceWorldEvents(
  world: WorldView,
  monthlyTick: number,
): { state: WorldState; effects: AffairEffects } {
  if (!world.events) throw new Error('켜지 않은 월드의 사건입니다.');
  let state = cloneWorld(world);
  const out = affairEffects();
  refundOrders(state, out);
  // 이민족을 부른 달에는 돌려줄 것만 돌려주고 다음 월 정산부터 센다.
  const { invasion } = state.events!;
  if (invasion && (invasion.won !== null || invasion.startedTick > monthlyTick)) return { state, effects: out };
  state = advanceHistory(state, monthlyTick, out);
  provideLeaders(state, monthlyTick);
  const due = dueScenarioEvents(state, monthlyTick);
  if (due.crowd) raiseCrowd(state, monthlyTick, out);
  if (due.nations) raiseNpcNations(state, monthlyTick, out);
  if (state.events!.invasion?.won === null) settleInvasion(state, out);
  // 이민족과의 싸움이 끝나면 추첨할 턴도 끝난다. 아직 못 받은 유니크 값을 돌려준다.
  if (state.events!.invasion && state.events!.invasion.won !== null) refundOrders(state, out, true);
  return { state: reconcileNationLifecycle(state, monthlyTick), effects: out };
}

export function decideInvasion(
  world: WorldView,
  winnerNationId: number | null,
  generalId: number,
  payload: unknown,
  at: number,
): { ok: true; state: WorldState; news: string[] } | { ok: false; code: string; message: string } {
  const input = invasionPayloadSchema.safeParse(payload);
  if (!input.success) return { ok: false, code: 'BAD_INPUT', message: '이민족의 난이도를 고르세요.' };
  const message = invasionDenied(world, winnerNationId, generalId);
  if (message) return { ok: false, code: 'BAD_STATE', message };
  const out = { news: [] as string[] };
  const state = raiseInvasion(world, input.data.level, at, out);
  return { ok: true, state: reconcileNationLifecycle(state, at), news: out.news };
}

function withNewGenerals(replay: ReplayState, state: WorldState): ReplayState {
  const next = { ...replay, state, turns: { ...replay.turns }, revisions: { ...replay.revisions } };
  registerNewGenerals(replay.state, next);
  return next;
}

function checkRecord(input: RecordedInput): void {
  z.number().int().positive().parse(input.sequence);
  if (input.kind === EVENTS_STEP_KIND) {
    if (
      input.status !== 'APPLIED' ||
      input.generalId !== null ||
      stepSchema.parse(input.payload).tick !== tick.parse(input.tick) ||
      stepSchema.parse(input.result).tick !== input.tick
    )
      throw new Error('월드 사건 기록이 올바르지 않습니다.');
  } else if (input.status === 'REJECTED') rejectionSchema.parse(input.result);
  else if (isAffairKind(input.kind)) {
    z.number().int().positive().parse(input.generalId);
    affairPayloads[input.kind].parse(input.payload);
    if (z.looseObject({ tick }).parse(input.result).tick !== input.tick)
      throw new Error('장수 신상 입력과 결과의 시각이 다릅니다.');
  } else {
    z.number().int().positive().parse(input.generalId);
    invasionPayloadSchema.parse(input.payload);
    if (invasionResultSchema.parse(input.result).tick !== input.tick)
      throw new Error('이민족 입력과 결과의 시각이 다릅니다.');
  }
}

// 생성 기록에 자료가 있는 월드에서만 켜진다. 이 기능이 생기기 전 월드는 상태와 해시가 그대로다.
export const worldEventsFeature: RuleFeatureDefinition = {
  key: WORLD_EVENTS_FEATURE,
  requires: ['lineage-v1', 'turn-commands-v1', 'troop-v1'],
  conflicts: [],
  checkOrigin({ initial, data }) {
    if (Object.hasOwn(initial, 'events')) throw new Error('월드 사건은 빈 상태에서 시작합니다.');
    if (data !== undefined) worldEventsConfigSchema.parse(data);
  },
  initReplayState(replay, { initial, data }) {
    if (data === undefined) return replay;
    const events = initialWorldEvents(worldEventsConfigSchema.parse(data), initial.seed);
    return { ...replay, state: { ...replay.state, events } };
  },
  checkArchive({ inputs }) {
    for (const input of inputs)
      if (input.kind === EVENTS_STEP_KIND || input.kind === INVASION_KIND || isAffairKind(input.kind))
        checkRecord(input);
  },
};

export const worldEventsInputKinds: readonly InputKindDefinition[] = [
  {
    kind: EVENTS_STEP_KIND,
    feature: WORLD_EVENTS_FEATURE,
    route: 'direct',
    directTick: true,
    apply(replay, input) {
      checkRecord(input);
      if (input.tick !== replay.monthlyTick) throw new Error('월드 사건의 시각이 월 정산과 다릅니다.');
      return withNewGenerals(replay, advanceWorldEvents(replay.state, input.tick!).state);
    },
  },
  {
    kind: INVASION_KIND,
    feature: WORLD_EVENTS_FEATURE,
    route: 'queued',
    apply(replay, input) {
      checkRecord(input);
      if (input.status === 'REJECTED') return replay;
      const { winnerNationId } = invasionResultSchema.parse(input.result);
      const outcome = decideInvasion(replay.state, winnerNationId, input.generalId!, input.payload, input.tick!);
      if (!outcome.ok) throw new Error('이민족 소환을 재현하지 못했습니다.');
      return withNewGenerals(replay, outcome.state);
    },
  },
  ...Object.values(AFFAIR_KINDS).map((kind): InputKindDefinition => ({
    kind,
    feature: WORLD_EVENTS_FEATURE,
    route: 'queued',
    apply(replay, input, context) {
      checkRecord(input);
      if (input.status === 'REJECTED') return replay;
      const outcome = decideAffair(replay, input.generalId, kind, input.payload, {
        tick: input.tick!,
        unitSet: context?.unitSet,
      });
      const recorded = input.result as Record<string, unknown>;
      // 엔진은 주인 이름처럼 규칙이 모르는 값을 결과에 더할 수 있다.
      if (!outcome.ok || Object.entries(outcome.result).some(([key, value]) => recorded[key] !== value))
        throw new Error('장수 신상 입력을 재현하지 못했습니다.');
      return outcome.replay;
    },
  })),
];

const originSchema = z.object({
  version: z.literal(3),
  initial: z.object({ seed: z.string().min(1) }),
  featureData: z.record(z.string(), z.unknown()).optional(),
});
/** 저장 행을 읽는다. 생성 기록에 없는 월드는 undefined이고, 있으면 설정과 시드를 맞춰 본다. */
export function readStoredWorldEvents(world: {
  replayFormat: number;
  replayOrigin: unknown;
  eventState: unknown;
}): WorldEventsState | undefined {
  const origin = world.replayFormat === 3 ? originSchema.parse(world.replayOrigin) : null;
  const data = origin?.featureData?.[WORLD_EVENTS_FEATURE];
  if (data === undefined) {
    if (world.eventState != null) throw new Error('켜지 않은 월드에 사건 상태가 있습니다.');
    return undefined;
  }
  const state = readWorldEvents(world.eventState);
  if (
    JSON.stringify(state.config) !== JSON.stringify(worldEventsConfigSchema.parse(data)) ||
    state.seed !== origin!.initial.seed
  )
    throw new Error('월드 사건의 설정이나 시드가 월드와 다릅니다.');
  return state;
}
