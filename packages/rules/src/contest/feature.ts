import { z } from 'zod';
import type { RecordedInput, ReplayState } from '../replay';
import type { InputKindDefinition, RuleFeatureDefinition } from '../ruleRegistry';
import type { WorldView } from '../model/world';
import { auctionLot, auctionPay } from '../auction/resource';
import {
  CONTEST_ADMIN_KINDS,
  CONTEST_INPUT_KINDS,
  contestPayloadSchemas,
  contestRejectionSchema,
  contestResultSchema,
  decideContestInput,
  isContestInputKind,
} from './actions';
import { CONTEST_FEATURE, contestId, contestQuantity, readContestConfig } from './config';
import { contestEffects } from './effects';
import { closeAffairs } from '../affairs/lottery';
import { advanceContests, closeContests, settleContests } from './settle';
import { initialContestState, readContestState, type ContestState } from './state';

/** 엔진이 때가 된 경기와 마감을 처리한 걸음이다. */
export const CONTEST_STEP_KIND = 'contest.step';
const stepSchema = z.strictObject({ tick: contestQuantity });

export function validateContestRecord(input: RecordedInput): void {
  if (!isContestInputKind(input.kind)) throw new Error('토너먼트, 베팅, 경매 입력 종류를 확인하세요.');
  contestId.parse(input.sequence);
  contestQuantity.parse(input.tick);
  if (input.status === 'REJECTED') {
    contestRejectionSchema.parse(input.result);
    return;
  }
  if (CONTEST_ADMIN_KINDS.includes(input.kind) !== (input.generalId === null))
    throw new Error('입력을 보낸 장수를 확인하세요.');
  contestPayloadSchemas[input.kind].parse(input.payload);
  if (contestResultSchema.parse(input.result).tick !== input.tick) throw new Error('입력과 결과의 시각이 다릅니다.');
}
export function validateContestStep(input: RecordedInput): void {
  contestId.parse(input.sequence);
  if (
    input.status !== 'APPLIED' ||
    input.generalId !== null ||
    stepSchema.parse(input.payload).tick !== contestQuantity.parse(input.tick) ||
    stepSchema.parse(input.result).tick !== input.tick
  )
    throw new Error('경기 진행 기록이 올바르지 않습니다.');
}

// 생성 기록에 자료가 있는 월드에서만 켜진다. 이 기능이 생기기 전 월드는 상태와 해시가 그대로다.
export const contestFeature: RuleFeatureDefinition = {
  key: CONTEST_FEATURE,
  requires: [],
  conflicts: [],
  checkOrigin({ initial, data }) {
    if (Object.hasOwn(initial, 'contest')) throw new Error('토너먼트와 경매는 빈 상태에서 시작합니다.');
    if (data !== undefined) readContestConfig(data);
  },
  initReplayState(replay, { initial, data }) {
    if (data === undefined) return replay;
    return {
      ...replay,
      state: { ...replay.state, contest: initialContestState(readContestConfig(data), initial.seed) },
    };
  },
  checkArchive({ inputs }) {
    for (const input of inputs)
      if (isContestInputKind(input.kind)) validateContestRecord(input);
      else if (input.kind === CONTEST_STEP_KIND) validateContestStep(input);
  },
  settleMonthly({ settled, tick }) {
    if (!settled.state.contest) return { replay: settled, effects: contestEffects() };
    const { state, effects } = settleContests(settled.state, tick);
    return { replay: { ...settled, state }, effects };
  },
};

export const contestInputKinds: readonly InputKindDefinition[] = [
  ...CONTEST_INPUT_KINDS.map((kind): InputKindDefinition => ({
    kind,
    feature: CONTEST_FEATURE,
    route: 'queued',
    apply(replay, input) {
      validateContestRecord(input);
      if (input.status === 'REJECTED') return replay;
      if (input.generalId !== null && !replay.state.generals[input.generalId]?.userId)
        throw new Error('입력의 사람 장수가 없습니다.');
      const outcome = decideContestInput(replay.state, input.generalId, kind, input.payload, input.tick!);
      if (!outcome.ok || outcome.result.targetId !== contestResultSchema.parse(input.result).targetId)
        throw new Error('토너먼트, 베팅, 경매 입력을 재현하지 못했습니다.');
      return { ...replay, state: outcome.state };
    },
  })),
  {
    kind: CONTEST_STEP_KIND,
    feature: CONTEST_FEATURE,
    route: 'direct',
    directTick: true,
    apply(replay, input) {
      validateContestStep(input);
      if (!replay.state.contest) throw new Error('켜지 않은 월드의 경기 진행 기록입니다.');
      return { ...replay, state: advanceContests(replay.state, input.tick!).state };
    },
  },
];

/** 종료 해시는 맡은 돈을 모두 돌려준 상태로 만든다. 꺼진 월드는 받은 값을 그대로 돌려준다. */
export function closeReplayContests(replay: ReplayState): ReplayState {
  const affairs = closeAffairs(replay.state);
  if (affairs) replay = { ...replay, state: affairs.state };
  const closed = closeContests(replay.state, replay.monthlyTick);
  return closed ? { ...replay, state: closed.state } : replay;
}

interface ContestWorldRecord {
  replayFormat: number;
  replayOrigin: unknown;
  monthlyTick: number;
  contestState: unknown;
}
const originSchema = z.object({
  version: z.literal(3),
  initial: z.object({ seed: z.string().min(1) }),
  featureData: z.record(z.string(), z.unknown()).optional(),
});
/** 저장 행을 읽는다. 생성 기록에 없는 월드는 undefined이고, 있으면 설정, 시드, 월 시각을 맞춰 본다. */
export function readStoredContest(world: ContestWorldRecord): ContestState | undefined {
  const origin = world.replayFormat === 3 ? originSchema.parse(world.replayOrigin) : null;
  const data = origin?.featureData?.[CONTEST_FEATURE];
  if (data === undefined) {
    if (world.contestState != null) throw new Error('켜지 않은 월드에 토너먼트 상태가 있습니다.');
    return undefined;
  }
  const state = readContestState(world.contestState);
  if (
    JSON.stringify(state.config) !== JSON.stringify(readContestConfig(data)) ||
    state.seed !== origin!.initial.seed ||
    state.monthlyTick !== world.monthlyTick
  )
    throw new Error('토너먼트와 경매의 설정, 시드, 월 정산 시각이 월드와 다릅니다.');
  return state;
}

/** 맡아 둔 금과 쌀의 합이다. 장수의 자원과 더해 돈이 새로 생기거나 사라지지 않았는지 볼 때 쓴다. */
export function contestHoldings(world: WorldView): { gold: number; rice: number } {
  const total = { gold: 0, rice: 0 };
  for (const row of world.contest?.tournament.open?.participants ?? []) total.gold += row.fee;
  for (const row of world.contest?.tournament.open?.bets ?? []) total.gold += row.amount;
  for (const row of world.contest?.auction.open ?? []) {
    if (row.host) total[auctionLot(row.kind)] += row.amount;
    if (row.highest) total[auctionPay(row.kind)] += row.highest.amount;
  }
  return total;
}
