import { commandLogLines, nationCommandLogLines } from './logParts';
import { publicMapConfig } from '@opensamguk/shared';
import { processTacticalStep } from './tacticalBattle';
import { worldClock } from './world/truce';
import { persistPublicMap } from './publicMap';
import type { Prisma, PrismaClient } from '@opensamguk/db';
import {
  nextActionSequence,
  notifyWorld,
  enqueueNotifications,
  TURN_TRANSACTION,
  type RealtimeSignal,
} from '@opensamguk/db';
import { commandNotifications, enqueueReachedDates, troopLossNotifications } from './notifications';
import {
  checkpointClock,
  contestDueTick,
  monthlyDate,
  toGameDate,
  seasonOutcome,
  runGeneralTurn,
  advanceHeritageTurnTime,
  unitSetSchema,
  TICKS_PER_MONTH,
  assertSlotSet,
  isPolicyKey,
  isPolicyMode,
  completePersonnelStep,
  updateResidenceAnchors,
  logisticsCommandMovements,
  reputationTurnEvents,
  type WorldState,
  BALANCE,
  isAffairsMonth,
} from '@opensamguk/rules';
import { appendNationHistory, persistCommandReports, commandRealtimeSignals } from './commandPersistence';
import { databaseNow, keepLease, lockLease, type Lease } from './lease';
import { loadWorld, loadWorldAfterCapabilityCheck } from './worldLoader';
import { persistEffects, shiftTurns, persistCityLandTurns } from './persist';
import { persistMonthly, loadReplayState } from './monthly';
import { hashState } from '@opensamguk/shared/node';
import { processInputs, processPendingInput } from './inputs';
import { checkWorldReplay, type WorldLoadContext } from './features';
import { loadPersonnelTurnContext, persistPersonnelPacket } from './ruleFeatures';
import { appendLogisticsMovements } from './logisticsState';
import { persistAffairEffects } from './affairs/effects';
import { persistContestClose } from './contest/state';
import { processContestStep } from './contest/step';
import { processWorldEventsStep } from './worldEvents/step';
import { engineResolver, persistExt, verifyWorldExt } from './extState';
import { assertWorldCapabilities } from './capsGate';
import { processAdminInputs } from './admin/executor';
import { observeCommittedStep, type CommitMetricCandidate, type CommitMetricSink } from './metrics';
import { enqueuePactOffer } from './treatyInput';
import { preparePendingReset, type PendingResetPreparation } from './admin/reset';
import { PgHeritageRepository } from './heritage/repository';
import { creditHeritageSeason } from './heritage/service';
import { appendReputationEvents } from './reputationState';
import {
  finalNationSummaries,
  persistSeasonArchive,
  seasonTraitDistribution,
  seasonWinnerSummary,
} from './seasonArchive';

export const CLOCK_CHECKPOINT_MS = 5_000;
export const ENGINE_BATCH_STEPS = 64;
export const ENGINE_BATCH_MS = 250;
type WorldStatus = Prisma.WorldGetPayload<Record<string, never>>['status'];
async function policyBaseline(tx: Prisma.TransactionClient, world: Prisma.WorldGetPayload<Record<string, never>>) {
  if (world.replayFormat === 3 || world.policyFromSequence !== null) return undefined;
  const human = await tx.general.findFirst({
    where: { worldId: world.id, userId: { not: null } },
    select: { id: true },
  });
  return human ? world.clockTick : undefined;
}
export interface PollBatch {
  executions: TurnExecution[];
  more: boolean;
  status: WorldStatus;
}
type TurnHooks = {
  beforeCommit?: (tx: Prisma.TransactionClient) => Promise<void>;
  elapsedNow?: () => number;
  publicMapNow?: () => number;
  commitMetricSink?: CommitMetricSink;
};
export interface TurnExecution {
  generalId: number;
  tick: number;
  commandKey: string;
}
interface StepResult {
  status: WorldStatus;
  tick: number;
  state: WorldState | null;
  execution: TurnExecution | null;
  checkpointed: boolean;
  progressed: boolean;
  resetEvent?: Prisma.InputEventGetPayload<Record<string, never>> | undefined;
  quiet?: QuietWorld;
}
/** 할 일이 없다고 확인한 월드. 월드 행의 판이 같고 깨울 때가 오지 않았으면 전체 단계를 다시 돌릴 까닭이 없다. */
interface QuietWorld {
  status: WorldStatus;
  version: string;
  /** 진행 중인 월드에서 다음 장수 턴, 월 경계, 경기 가운데 가장 이른 tick. 멈춘 월드는 null이다. */
  wake: { clock: ReturnType<typeof worldClock>; tick: number } | null;
}

/** 월드 행을 잠근 트랜잭션 안에서만 부른다. xmin은 행이 바뀔 때마다 달라진다. */
async function quietWorld(
  tx: Prisma.TransactionClient,
  world: Prisma.WorldGetPayload<Record<string, never>>,
  running: { clock: ReturnType<typeof worldClock>; boundary: number; year: number } | null,
): Promise<QuietWorld> {
  const [row] = await tx.$queryRaw<Array<{ version: string }>>`
    SELECT xmin::text AS version FROM "World" WHERE id = ${world.id}`;
  const quiet = { status: world.status, version: row!.version };
  if (!running) return { ...quiet, wake: null };
  const next = await tx.general.aggregate({
    where: { worldId: world.id, removedAt: null, activeFromYear: { lte: running.year } },
    _min: { nextTurnTick: true },
  });
  const contest = world.contestState as unknown as Parameters<typeof contestDueTick>[0] | null;
  const ticks = [running.boundary, next._min.nextTurnTick, contest && contestDueTick(contest)];
  return { ...quiet, wake: { clock: running.clock, tick: Math.min(...ticks.filter((tick) => tick !== null)) } };
}

export class TurnLoop {
  private highWaterTick = 0;
  private committedState: WorldState | null = null;
  private extVerified = false;
  private busy = false;
  private quiet: QuietWorld | null = null;
  private replayChecked = false;
  /** 사건을 이미 살핀 월 정산 시각. 같은 달에 다시 묻지 않는다. 판정은 저장된 번호로 하므로 엔진을 다시 켜도 같다. */
  private eventsCheckedTick = -1;
  private readonly elapsedNow: () => number;
  private nextCheckpointAt: number;
  private readonly mapConfig = publicMapConfig(process.env);

  constructor(
    private readonly db: PrismaClient,
    readonly lease: Lease,
    private readonly hooks: TurnHooks = {},
  ) {
    this.elapsedNow = hooks.elapsedNow ?? (() => performance.now());
    this.nextCheckpointAt = this.elapsedNow() + CLOCK_CHECKPOINT_MS;
  }

  get state(): WorldState | null {
    return this.committedState && structuredClone(this.committedState);
  }

  async advanceTo(tick: number, signal?: AbortSignal): Promise<TurnExecution[]> {
    if (!Number.isSafeInteger(tick) || tick < 0 || tick > 2_147_483_647 - TICKS_PER_MONTH) {
      throw new Error('진행할 tick이 올바르지 않습니다.');
    }
    return (await this.drain(tick, signal)).executions;
  }

  async poll(signal?: AbortSignal): Promise<PollBatch> {
    if (this.quiet && !this.busy && (await this.stillQuiet(this.quiet)))
      return { executions: [], status: this.quiet.status, more: false };
    return this.drain(undefined, signal);
  }

  /**
   * 전체 단계는 월드 행의 큰 JSON과 모든 도시를 읽어 검사한다. 쉬는 월드에서 0.1초마다 되풀이하면 엔진 하나가 코어
   * 0.3개를 쓴다. 그래서 할 일이 없던 월드는 실행권, 행의 판, 대기 입력, 시계만 질의 하나로 본다.
   * 하나라도 다르면 전체 단계로 넘긴다. 5초마다 하는 시계 저장도 전체 단계다.
   */
  private async stillQuiet({ version, wake }: QuietWorld): Promise<boolean> {
    if (wake && this.elapsedNow() >= this.nextCheckpointAt) return false;
    const { worldId, ownerId, fencingToken } = this.lease;
    const [row] = await this.db.$queryRaw<Array<{ now: Date }>>`
      SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
      FROM "World" w JOIN "EngineLease" l ON l."worldId" = w.id
      WHERE w.id = ${worldId} AND w.xmin::text = ${version}
        AND l."ownerId" = ${ownerId} AND l."fencingToken" = ${fencingToken}
        AND l."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM "InputEvent" e WHERE e."worldId" = w.id AND e.status = 'PENDING')`;
    if (!row) return false;
    if (!wake) return true;
    const tick = checkpointClock(wake.clock, row.now.getTime(), this.highWaterTick).clockTick;
    if (tick >= wake.tick) return false;
    this.highWaterTick = tick;
    return true;
  }

  private async drain(target: number | undefined, signal?: AbortSignal): Promise<PollBatch> {
    if (this.busy) throw new Error('이미 턴을 실행 중입니다.');
    this.busy = true;
    try {
      const executions: TurnExecution[] = [];
      const started = this.elapsedNow();
      let steps = 0;
      let status: WorldStatus = 'PREOPEN';
      while (!signal?.aborted) {
        const result = await this.step(target, signal);
        status = result.status;
        this.quiet = result.quiet ?? null;
        // 실패한 트랜잭션의 메모리 사본은 여기까지 오지 못한다.
        if (result.state) this.committedState = result.state;
        this.highWaterTick = Math.max(this.highWaterTick, result.tick);
        if (result.checkpointed) this.nextCheckpointAt = this.elapsedNow() + CLOCK_CHECKPOINT_MS;
        if (result.execution) executions.push(result.execution);
        if (!result.progressed) break;
        steps++;
        if (target === undefined && (steps >= ENGINE_BATCH_STEPS || this.elapsedNow() - started >= ENGINE_BATCH_MS))
          return { executions, status, more: true };
      }
      return { executions, status, more: false };
    } finally {
      this.busy = false;
    }
  }

  private async step(target: number | undefined, signal?: AbortSignal) {
    const first = await this.transactionStep(target, signal);
    if (!first.resetEvent) return first;
    const preparation = await preparePendingReset(this.db, this.lease, first.resetEvent, signal);
    return this.transactionStep(target, signal, preparation);
  }

  private async transactionStep(
    target: number | undefined,
    signal?: AbortSignal,
    resetPreparation?: PendingResetPreparation,
  ): Promise<StepResult> {
    const { worldId } = this.lease;
    const signals: RealtimeSignal[] = [];
    let metric: CommitMetricCandidate | undefined;
    let eventsCheckedTick = this.eventsCheckedTick;
    const result = await this.db.$transaction(async (tx) => {
      const hold = await lockLease(tx, this.lease);
      // 일시정지·재개와 턴 commit이 같은 월드 행에서 직렬화된다.
      const [world] = await tx.$queryRaw<Prisma.WorldGetPayload<Record<string, never>>[]>`
          SELECT * FROM "World" WHERE id = ${worldId} FOR UPDATE`;
      if (!world) throw new Error('잠글 월드가 없습니다.');
      if (world.replayFormat === 3 && !this.replayChecked) checkWorldReplay(world);
      const capabilities = await assertWorldCapabilities(tx, world);
      if (!this.extVerified) await verifyWorldExt(tx, world);
      // 방금 지난 월 정산에 딸린 사건을 관리자 입력까지 포함한 다른 모든 일보다 먼저 처리한다.
      // 정산 직후 멈춘 월드도 같다. 멈춘 동안의 입력이 번호를 쓰면 그 달을 이미 살핀 것으로 보기 때문이다.
      if (
        (world.status === 'RUNNING' || world.status === 'PAUSED') &&
        world.eventState &&
        this.eventsCheckedTick !== world.monthlyTick
      ) {
        const events = await processWorldEventsStep(tx, world);
        if (events) {
          if (events.ended) {
            const closed = await tx.world.updateMany({
              where: { id: worldId, status: world.status, clockRevision: world.clockRevision },
              data: { status: 'ENDED', endedAt: await databaseNow(tx), clockRevision: { increment: 1 } },
            });
            if (closed.count !== 1) throw new Error('월드 시계가 바뀌어 저장을 취소했습니다.');
          }
          await this.hooks.beforeCommit?.(tx);
          signal?.throwIfAborted();
          await keepLease(tx, this.lease, hold);
          return {
            tick: world.clockTick,
            state: events.state,
            execution: null,
            checkpointed: false,
            progressed: true,
            status: events.ended ? ('ENDED' as const) : world.status,
          };
        }
        eventsCheckedTick = world.monthlyTick;
      }
      const adminClock =
        world.replayFormat === 3
          ? await processAdminInputs(tx, world, this.highWaterTick, resetPreparation, signal, (signal) =>
              signals.push(signal),
            )
          : null;
      if (adminClock) {
        const deferred = adminClock.deferred;
        if (!deferred) await this.hooks.beforeCommit?.(tx);
        signal?.throwIfAborted();
        await keepLease(tx, this.lease, hold);
        return {
          ...adminClock,
          state: null,
          execution: null,
          checkpointed: !deferred,
          progressed: !deferred,
          resetEvent: adminClock.resetEvent,
        };
      }
      const baselineActiveTick = await policyBaseline(tx, world);
      if (world.status !== 'RUNNING') {
        const deferInputs =
          world.replayFormat === 3 &&
          world.status === 'PAUSED' &&
          world.monthlyTick + TICKS_PER_MONTH <= world.clockTick;
        const inputResult = deferInputs
          ? false
          : world.replayFormat === 3
            ? await processInputs(
                tx,
                world,
                // 밀린 달을 남기고 끝난 월드의 입력도 다음 월 정산 앞에 놓는다.
                world.status === 'ENDED'
                  ? Math.min(world.clockTick, world.monthlyTick + TICKS_PER_MONTH - 1)
                  : world.clockTick,
                undefined,
                (signal) => signals.push(signal),
              )
            : await processPendingInput(tx, world, world.clockTick, baselineActiveTick);
        const progressed = inputResult === true;
        // 이민족을 부르면 끝난 월드가 다시 움직인다.
        const { status } = progressed
          ? await tx.world.findUniqueOrThrow({ where: { id: worldId }, select: { status: true } })
          : world;
        if (progressed) await this.hooks.beforeCommit?.(tx);
        signal?.throwIfAborted();
        await keepLease(tx, this.lease, hold);
        return {
          tick: world.clockTick,
          state: null,
          execution: null,
          checkpointed: false,
          progressed,
          status,
          ...(progressed || target !== undefined ? {} : { quiet: await quietWorld(tx, world, null) }),
        };
      }
      const now = (await databaseNow(tx)).getTime();
      const clock = worldClock(world);
      const checkpoint = checkpointClock(clock, now, this.highWaterTick);
      const boundary = world.monthlyTick + TICKS_PER_MONTH;
      const year = monthlyDate(world.startYear, boundary).year;
      const accelerated = target === undefined && world.clockMode === 'ACCELERATED';
      const earliest = accelerated
        ? await tx.general.findFirst({
            where: { worldId, removedAt: null, activeFromYear: { lte: year } },
            orderBy: [{ nextTurnTick: 'asc' }, { id: 'asc' }],
          })
        : null;
      const tick =
        target ??
        (accelerated
          ? Math.max(world.clockTick, Math.min(boundary, earliest?.nextTurnTick ?? boundary))
          : checkpoint.clockTick);
      if (tick < world.clockTick) throw new Error('이미 저장된 시계보다 뒤로 진행할 수 없습니다.');
      if (tick > 2_147_483_647 - TICKS_PER_MONTH) throw new Error('게임 tick 저장 범위를 넘었습니다.');
      const catchUp = world.replayFormat === 3 && boundary <= tick;
      // 때가 된 경기와 마감을 입력, 장수 턴, 월 정산보다 먼저 처리한다.
      if (world.contestState) {
        const contest = await processContestStep(tx, world, tick);
        if (contest) {
          await this.hooks.beforeCommit?.(tx);
          signal?.throwIfAborted();
          await keepLease(tx, this.lease, hold);
          return {
            tick: world.clockTick,
            state: contest,
            execution: null,
            checkpointed: false,
            progressed: true,
            status: world.status,
          };
        }
      }
      const inputResult = catchUp
        ? false
        : world.replayFormat === 3
          ? await processInputs(tx, world, tick, undefined, (signal) => signals.push(signal))
          : await processPendingInput(tx, world, tick, baselineActiveTick);
      if (inputResult !== false) {
        const state = await loadWorld(tx, worldId);
        await this.hooks.beforeCommit?.(tx);
        signal?.throwIfAborted();
        await keepLease(tx, this.lease, hold);
        return {
          tick,
          state,
          execution: null,
          checkpointed: false,
          progressed: inputResult === true,
          status: world.status,
        };
      }
      const loadContext: WorldLoadContext = {};
      let loadedState: WorldState | undefined;
      if (!catchUp && world.campaignState) {
        loadedState = await loadWorldAfterCapabilityCheck(tx, world, capabilities, loadContext);
        const tactical = await processTacticalStep(tx, world, new Date(now), undefined, loadedState);
        if (tactical) {
          await persistPublicMap(
            tx,
            this.lease,
            tactical,
            world.clockTick,
            this.hooks.publicMapNow?.() ?? now,
            this.mapConfig,
            { worldId, status: 'RUNNING' },
          );
          const participants = new Set(
            tactical.campaign?.tactical?.battles.flatMap((b) =>
              b.units.flatMap((u) => [u.ownerId, u.commanderId].filter((id): id is number => id !== null)),
            ) ?? [],
          );
          for (const generalId of participants) signals.push({ kind: 'turn.result', target: { generalId } });
          await this.hooks.beforeCommit?.(tx);
          signal?.throwIfAborted();
          await keepLease(tx, this.lease, hold);
          return {
            tick: world.clockTick,
            state: tactical,
            execution: null,
            checkpointed: false,
            progressed: true,
            status: world.status,
          };
        }
      }
      const due = await tx.general.findFirst({
        where: { worldId, removedAt: null, nextTurnTick: { lte: tick }, activeFromYear: { lte: year } },
        orderBy: [{ nextTurnTick: 'asc' }, { id: 'asc' }],
      });
      const monthly = boundary <= tick && (!due || due.nextTurnTick >= boundary);
      const progressed = monthly || due !== null;
      const checkpointed = progressed || target !== undefined || this.elapsedNow() >= this.nextCheckpointAt;
      if (!checkpointed) {
        // 전투는 게임 tick이 아니라 실제 시각과 접속 상태로 움직이므로, 끝나지 않은 전투가 있으면 매번 전체 단계를 돈다.
        const fighting = loadedState?.campaign?.tactical?.battles.some((battle) => !battle.settled) ?? false;
        const quiet = accelerated || fighting ? {} : { quiet: await quietWorld(tx, world, { clock, boundary, year }) };
        return {
          tick,
          state: null,
          execution: null,
          checkpointed: false,
          progressed: false,
          status: world.status,
          ...quiet,
        };
      }
      let execution: TurnExecution | null = null;
      let next: WorldState | null = null;
      let sequence = 0;
      if (monthly) {
        sequence = await nextActionSequence(tx, worldId);
        // 이 달로 월드가 끝나면 환불부터 기수 지급까지 한 번에 잠근 계정만 쓴다.
        next = await persistMonthly(tx, worldId, world.seed, boundary, sequence, () =>
          new PgHeritageRepository(tx).lockWorldAccounts(worldId),
        );
        await enqueueReachedDates(tx, world, boundary);
      } else if (due) {
        sequence = await nextActionSequence(tx, worldId);
        const [actor] = await tx.$queryRaw<Prisma.GeneralGetPayload<Record<string, never>>[]>`
            SELECT * FROM "General" WHERE "worldId" = ${worldId} AND id = ${due.id} FOR UPDATE`;
        if (!actor) throw new Error('잠글 장수가 없습니다.');
        // 예턴 편집은 actor 행 잠금 또는 turnRevision 조건을 함께 사용해야 한다.
        // 전술 처리 결과가 null이면 쓰기가 없으므로 같은 잠금의 적재 사본을 이어 쓴다.
        const state = loadedState ?? (await loadWorldAfterCapabilityCheck(tx, world, capabilities, loadContext));
        const personnelBefore =
          world.replayFormat === 3 ? await loadPersonnelTurnContext(tx, worldId, state, loadContext) : null;
        const slots = await tx.generalTurn.findMany({
          where: { worldId, generalId: due.id },
          orderBy: { slot: 'asc' },
        });
        const command = slots.find((slot) => slot.slot === 0);
        const modern =
          world.replayFormat === 3
            ? true
            : isPolicyMode({ fromSequence: world.policyFromSequence, actionSequence: world.actionSequence });
        if (modern) {
          assertSlotSet(slots);
          if (!isPolicyKey(actor.defaultPolicy)) throw new Error('기본 방침이 올바르지 않습니다.');
        }
        const treatiesHash =
          world.treatyFormat === 1 ? hashState(state.treaties ? { treaties: state.treaties } : {}) : null;
        const court =
          modern &&
          state.generals[due.id]!.officerLevel === BALANCE.RULER_LEVEL &&
          isAffairsMonth(due.nextTurnTick) &&
          actor.nationId !== null
            ? {
                lastActiveTicks: Object.fromEntries(
                  (
                    await tx.general.findMany({
                      where: {
                        worldId,
                        nationId: actor.nationId,
                        userId: { not: null },
                        lastActiveTick: { not: null },
                      },
                      select: { id: true, lastActiveTick: true },
                    })
                  ).map((general) => [general.id, general.lastActiveTick!]),
                ),
                turnTermMinutes: world.turnTermMinutes,
              }
            : undefined;
        const turn = runGeneralTurn(
          state,
          {
            generalId: due.id,
            tick: due.nextTurnTick,
            unitSet: unitSetSchema.parse(world.unitSet),
            recordBattleStats: true,
          },
          {
            commandKey: command?.commandKey ?? 'rest',
            args: command?.args ?? {},
            ...(modern ? { explicit: command!.explicit } : {}),
          },
          world.seed,
          {
            ...(modern ? { policy: actor.defaultPolicy as import('@opensamguk/rules').PolicyKey } : {}),
            ...(modern && actor.lastActiveTick !== null
              ? { activity: { lastActiveTick: actor.lastActiveTick, turnTermMinutes: world.turnTermMinutes } }
              : {}),
            ...(court ? { court } : {}),
            turnRevision: actor.turnRevision,
          },
          loadContext.resolver?.resolver ?? engineResolver(world).resolver,
          ...(personnelBefore ? ([{ offices: personnelBefore.offices! }] as const) : []),
        );
        if (
          treatiesHash !== null &&
          treatiesHash !== hashState(turn.state.treaties ? { treaties: turn.state.treaties } : {})
        )
          throw new Error('턴 실행 중 조약 목록이 바뀌었습니다.');
        const resize = turn.nation && !('code' in turn.nation.result) ? turn.nation.result.cityResize : undefined;
        if (resize) await persistCityLandTurns(tx, worldId, state, resize, actor, slots);
        const commandKey = turn.commandKey;
        const result = turn.result;
        const failed = 'code' in result;
        next = turn.state;
        advanceHeritageTurnTime(next.generals[due.id]!, due.nextTurnTick);
        const personnelPacket = personnelBefore
          ? completePersonnelStep(
              personnelBefore.state,
              personnelBefore.offices!,
              { state: next, ...turn.personnel! },
              due.nextTurnTick,
              next,
            )
          : null;
        const anchors =
          personnelBefore && personnelPacket
            ? updateResidenceAnchors({
                before: personnelBefore.state,
                after: personnelPacket.state,
                anchors: personnelBefore.residenceAnchors!,
                tick: due.nextTurnTick,
                createdHumanId: null,
              })
            : null;
        if (personnelPacket) next = personnelPacket.state;
        signals.push(...commandRealtimeSignals(state, next));
        const consumption = logisticsCommandMovements(state, next);
        const notifications = commandNotifications(world, {
          actor,
          tick: due.nextTurnTick,
          before: state,
          next,
          result,
          ...(turn.nation ? { national: turn.nation.result } : {}),
          modern,
          slots,
        });
        const patients = turn.medicine?.patients.map((id) => state.generals[id]!.name).join(', ');
        const commandLines = [
          ...(turn.medicine?.self ? [{ kind: 'success', text: '의술로 자신의 부상을 고쳤습니다.' }] : []),
          ...(patients ? [{ kind: 'success', text: `의술로 같은 도시에 있는 ${patients}의 부상을 고쳤습니다.` }] : []),
          ...(turn.treatment ? [{ kind: 'success', text: '환약을 써서 부상을 회복했습니다.' }] : []),
          ...commandLogLines(result),
        ];
        const healer = state.generals[due.id]!.name;
        if (turn.medicine)
          await tx.generalLog.createMany({
            data: turn.medicine.patients.map((generalId) => ({
              worldId,
              generalId,
              tick: due.nextTurnTick,
              sequence,
              commandKey: 'medicine',
              // 같은 차례에 그 장수의 인사 기록이 0번부터 붙을 수 있어 뒤 번호를 쓴다.
              ordinal: 1000,
              kind: 'success',
              text: `${healer}의 의술로 부상이 나았습니다.`,
            })),
          });
        // ID 내림차순 커서를 유지하면서 같은 명령의 0번 줄부터 읽는다.
        for (const [ordinal, line] of [...commandLines.entries()].reverse())
          await tx.generalLog.create({
            data: { worldId, generalId: due.id, tick: due.nextTurnTick, sequence, commandKey, ordinal, ...line },
          });
        await persistEffects(
          tx,
          worldId,
          next,
          [{ kind: 'world', state: next }],
          { sequence, tick: due.nextTurnTick },
          state,
          personnelBefore && personnelPacket && anchors
            ? () =>
                persistPersonnelPacket(
                  tx,
                  worldId,
                  personnelBefore,
                  personnelPacket,
                  anchors,
                  {
                    tick: due.nextTurnTick,
                    sequence,
                  },
                  loadContext,
                )
            : undefined,
          capabilities.kind === 'registry' ? capabilities.armyTypes : undefined,
          failed ? undefined : result.cityTransfer,
        );
        await persistExt(tx, worldId, state.ext, next.ext);
        await appendReputationEvents(
          tx,
          worldId,
          reputationTurnEvents({
            before: state,
            after: next,
            generalId: due.id,
            tick: due.nextTurnTick,
            commandKey,
            result,
          }),
        );
        // 이 턴으로 통일되면 아래의 유산 이동부터 기수 지급까지 한 번에 잠근 계정만 쓴다.
        if (seasonOutcome(next, { endYear: world.endYear }))
          await new PgHeritageRepository(tx).lockWorldAccounts(worldId);
        if (turn.affairs)
          await persistAffairEffects(tx, worldId, turn.affairs, { sequence, tick: due.nextTurnTick }, commandKey);
        await appendLogisticsMovements(tx, worldId, consumption, { sequence, tick: due.nextTurnTick });
        if (!failed) await persistCommandReports(tx, worldId, due.nextTurnTick, due.id, result);
        if (turn.nation) {
          const national = turn.nation.result;
          const nationId = turn.nation.nationId;
          if (!('code' in national)) await persistCommandReports(tx, worldId, due.nextTurnTick, due.id, national);
          if (!('code' in national) && national.pactOffer)
            await enqueuePactOffer(tx, worldId, due.id, national.pactOffer, sequence);
          if ('code' in national || !national.history?.some((entry) => entry.nationId === nationId)) {
            const name =
              (loadContext.resolver?.resolver ?? engineResolver(world).resolver).get(turn.nation.commandKey)?.name ??
              '국가 명령';
            for (const log of nationCommandLogLines(turn.nation.commandKey, name, national))
              await appendNationHistory(tx, worldId, due.nextTurnTick, nationId, log.text, undefined, log.parts);
          }
        }
        await shiftTurns(tx, worldId, due.id, { ...world, actionSequence: sequence }, slots);
        const updated = await tx.general.updateMany({
          where: { worldId, id: due.id, nextTurnTick: due.nextTurnTick, turnRevision: actor.turnRevision },
          data: { nextTurnTick: next.generals[due.id]!.nextTurnTick, turnRevision: { increment: 1 } },
        });
        if (updated.count !== 1) throw new Error('예턴이 변경되어 턴 저장을 취소했습니다.');
        // 부곡이 없는 월드의 출병은 맞붙은 장수만 적으므로 둘을 합쳐 본다.
        const lossOwnerIds = [result, turn.nation?.result].flatMap((outcome) =>
          outcome && !('code' in outcome)
            ? [
                ...(outcome.battleLossOwnerIds ?? []),
                ...(outcome.generalEngagements ?? []).flatMap((row) => [row.attackerId, row.defenderId]),
              ]
            : [],
        );
        await enqueueNotifications(tx, [
          ...notifications,
          ...troopLossNotifications(world, state, next, lossOwnerIds, due.nextTurnTick),
        ]);
        execution = { generalId: due.id, tick: due.nextTurnTick, commandKey };
      }
      const endedTick = monthly ? boundary : due?.nextTurnTick;
      const date = monthly ? monthlyDate(world.startYear, boundary) : toGameDate(world.startYear, endedTick ?? tick);
      const outcome =
        // 이민족과 싸우는 동안에는 이미 확정한 통일 결과를 다시 내지 않는다.
        next && sequence > world.outcomeFromSequence && !next.events?.invasion
          ? seasonOutcome(next, {
              endYear: world.endYear,
              ...(monthly ? { settled: date } : {}),
            })
          : null;
      const savedTick = outcome ? Math.max(world.clockTick, endedTick!) : tick;
      const endedAt = outcome ? await databaseNow(tx) : null;
      if (outcome) {
        // 결과가 정해진 뒤 맡아 둔 금과 쌀을 돌려준다. 승패 판정에는 쓰지 않는다.
        if (world.contestState) next = (await persistContestClose(tx, worldId, { tick: endedTick!, sequence })) ?? next;
        const winner = outcome.winnerNationId === null ? null : next!.nations[outcome.winnerNationId]!;
        const finalStateHash = hashState(await loadReplayState(tx, worldId));
        await tx.worldResult.create({
          data: {
            worldId,
            ...outcome,
            winnerName: winner?.name ?? null,
            winnerColor: winner?.color ?? null,
            finalNations: finalNationSummaries(
              next!,
              date.year,
              Object.values(next!.nations).map(({ id }) => id),
            ),
            traitDistribution: seasonTraitDistribution(next!, date.year),
            ...(winner
              ? {
                  winnerSummary: seasonWinnerSummary(next!, winner.id, {
                    seed: world.seed,
                    tick: endedTick!,
                    year: date.year,
                  }),
                }
              : {}),
            endedYear: date.year,
            endedMonth: date.month,
            endedTick: endedTick!,
            endedSequence: sequence,
            remainingNations: Object.keys(next!.nations).length,
            finalStateHash,
            endedAt: endedAt!,
          },
        });
        await persistSeasonArchive(tx, worldId, date.year);
        await creditHeritageSeason(new PgHeritageRepository(tx), {
          worldId,
          ...outcome,
          generals: Object.values(next!.generals),
          endedSequence: sequence,
          finalStateHash,
        });
      }
      const saved = await tx.world.updateMany({
        where: { id: worldId, status: 'RUNNING', clockRevision: world.clockRevision },
        data: {
          clockTick: savedTick,
          clockAnchorAt: new Date(target === undefined && !accelerated && !outcome ? checkpoint.clockAnchorAt! : now),
          clockRevision: { increment: 1 },
          ...(outcome ? { status: 'ENDED', endedAt } : {}),
        },
      });
      if (saved.count !== 1) throw new Error('월드 시계가 바뀌어 저장을 취소했습니다.');
      if (next && progressed && !outcome) {
        await persistPublicMap(
          tx,
          this.lease,
          next,
          endedTick!,
          this.hooks.publicMapNow?.() ?? (await databaseNow(tx)).getTime(),
          this.mapConfig,
          {
            worldId,
            status: 'RUNNING',
          },
        );
      }
      if (monthly) signals.push({ kind: 'monthly.done', target: 'world' });
      if (execution) signals.push({ kind: 'turn.result', target: { generalId: execution.generalId } });
      if (progressed) await this.hooks.beforeCommit?.(tx);
      signal?.throwIfAborted();
      await keepLease(tx, this.lease, hold);
      if (this.hooks.commitMetricSink && progressed && endedTick !== undefined)
        metric = {
          worldId,
          tick: endedTick,
          sequence,
          kind: monthly ? 'monthly' : 'turn',
          clockMode: world.clockMode,
          clockTick: world.clockTick,
          clockAnchorAt: world.clockAnchorAt?.getTime() ?? null,
          turnTermMinutes: world.turnTermMinutes,
          explicitAdvance: target !== undefined,
          truce: clock.truce ?? null,
        };
      return {
        tick: savedTick,
        state: next,
        execution,
        checkpointed,
        progressed,
        status: outcome ? ('ENDED' as const) : world.status,
      };
    }, TURN_TRANSACTION);
    if (metric && this.hooks.commitMetricSink) await observeCommittedStep(this.db, metric, this.hooks.commitMetricSink);
    this.eventsCheckedTick = eventsCheckedTick;
    this.extVerified = true;
    this.replayChecked = true;
    for (const signal of signals)
      await notifyWorld(this.db, worldId, signal, () => console.warn('실시간 알림 전송 실패'));
    return result;
  }
}
