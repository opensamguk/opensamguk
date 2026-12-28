import type { Prisma } from '@opensamguk/db';
import { enqueueNotifications, nextActionSequence } from '@opensamguk/db';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  applyBattleInput,
  applyBattleStep,
  tacticalBattleReports,
  battleStateHash,
  battleParticipant,
  canCommandBattleUnit,
  battleCancellation,
  reputationInputEvents,
  unitSetSchema,
  type WorldView,
  type WorldState,
  type BattleState,
  type CommandResult,
} from '@opensamguk/rules';
import { battleTurnInputSchema } from '@opensamguk/shared';
import type { EngineWorld, QueuedInputHandler } from './features';
import { loadWorld } from './worldLoader';
import { databaseNow } from './lease';
import { persistEffects } from './persist';
import { loadReplayState } from './monthly';
import { engineFeatures } from './features';
import { persistQueuedPersonnelStep } from './ruleFeatures';
import { appendReputationEvents } from './reputationState';
import { persistCommandReports } from './commandPersistence';
import { troopLossNotifications } from './notifications';

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const envelope = z.object({ input: z.unknown(), receivedAt: z.number().int(), sessionId: z.string() });
async function allowed(tx: Prisma.TransactionClient, worldId: string, userId: string, sessionId: string, now: Date) {
  if (
    !(await tx.session.findFirst({
      where: { id: sessionId, userId, expiresAt: { gt: now }, user: { status: 'ACTIVE' } },
    }))
  )
    return false;
  return !(await tx.sanction.findFirst({
    where: {
      userId,
      liftedAt: null,
      AND: [{ OR: [{ worldId: null }, { worldId }] }, { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
    },
  }));
}
// 함수 선언으로 둔다. ruleFeatures.ts와 순환 import가 있어 const 처리기는 등록표를 만들 때 아직 초기화되지 않는다.
export function processTacticalInput(...args: Parameters<QueuedInputHandler>): ReturnType<QueuedInputHandler> {
  return handleTacticalInput(...args);
}
const handleTacticalInput: QueuedInputHandler = async (tx, world, event) => {
  const reject = (code: string) => ({ status: 'REJECTED' as const, result: { code, message: code } });
  if (world.status !== 'RUNNING') return reject('WORLD_CLOSED');
  const payload = envelope.parse(event.payload),
    now = await databaseNow(tx);
  if (event.generalId === null || !(await allowed(tx, world.id, event.userId, payload.sessionId, now)))
    return reject('ACTOR_INACTIVE');
  const before = await loadWorld(tx, world.id),
    actor = before.generals[event.generalId];
  if (actor?.userId !== event.userId || actor.removedAt !== undefined) return reject('ACTOR_INACTIVE');
  const input = payload.input as { battleId?: string };
  const b = before.campaign?.tactical?.battles.find((b) => b.id === input.battleId);
  if (!b || !b.deadlineAt || payload.receivedAt >= b.deadlineAt) return reject('WINDOW_CLOSED');
  const outcome = applyBattleInput(before, event.kind, payload.input, actor.id);
  if (!outcome.ok) return reject(outcome.code);
  const sequence = await tx.world.findUniqueOrThrow({ where: { id: world.id }, select: { actionSequence: true } });
  await persistEffects(
    tx,
    world.id,
    outcome.state,
    [{ kind: 'world', state: outcome.state }],
    { tick: world.clockTick, sequence: sequence.actionSequence },
    before,
  );
  return { status: 'APPLIED', result: json(outcome.result) };
};

export async function persistTacticalTables(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldView,
  next: WorldView,
  sequence: number,
) {
  for (const b of next.campaign?.tactical?.battles ?? []) {
    const old = before.campaign?.tactical?.battles.find((v) => v.id === b.id);
    if (isDeepStrictEqual(old, b)) continue;
    await tx.battle.upsert({
      where: { worldId_id: { worldId, id: b.id } },
      create: {
        worldId,
        id: b.id,
        revision: b.revision,
        phase: b.fault ? 'FAULTED' : b.phase,
        deadlineAt: new Date(b.deadlineAt),
        state: json(b),
      },
      update: {
        revision: b.revision,
        phase: b.fault ? 'FAULTED' : b.phase,
        deadlineAt: new Date(b.deadlineAt),
        state: json(b),
      },
    });
    if (!old) {
      const keys = [
        `city:${b.targetCityKey}`,
        `garrison:${b.targetCityKey}`,
        ...b.units.flatMap((u) => [
          ...(u.sourceId === null ? [] : [`unit:${u.sourceId}`]),
          ...(u.ownerId === null ? [] : [`general:${u.ownerId}`]),
          ...(u.commanderId === null ? [] : [`general:${u.commanderId}`]),
        ]),
        ...Object.values(b.sides).flatMap((s) => s.riceOwners.map((o) => `rice:${b.id}:${o.kind}:${o.id}`)),
      ];
      for (const key of new Set(keys)) {
        const row = await tx.battleReservation.findFirst({ where: { worldId, key, releasedSequence: null } });
        if (row?.releasedSequence === null) throw Error('BATTLE_BUSY');
        await tx.battleReservation.create({ data: { worldId, key, battleId: b.id, createdSequence: sequence } });
      }
    }
    for (const record of b.records.filter((r) => r.turn > (old?.turn ?? 0))) {
      await tx.battleTurn.create({
        data: {
          worldId,
          battleId: b.id,
          turnNo: record.turn,
          beforeHash: record.beforeHash,
          afterHash: record.afterHash,
          record: json(record),
          attackView: json(b.views.attack.find((f) => f.turn === record.turn)),
          defendView: json(b.views.defend.find((f) => f.turn === record.turn)),
        },
      });
    }
    for (const frame of b.frames) {
      const prior = old?.frames.find((f) => f.turn === frame.turn)?.events.length ?? 0;
      const added = frame.events.slice(prior);
      if (added.length)
        await tx.battleEvent.createMany({
          data: added.map((event, index) => ({
            worldId,
            battleId: b.id,
            turnNo: frame.turn,
            ordinal: prior + index,
            data: json(event),
          })),
        });
      if (frame.turn > 0 && old?.frames.some((f) => f.turn === frame.turn) && added.length)
        await tx.battleTurn.updateMany({
          where: { worldId, battleId: b.id, turnNo: frame.turn },
          data: {
            attackView: json(b.views.attack.find((f) => f.turn === frame.turn)),
            defendView: json(b.views.defend.find((f) => f.turn === frame.turn)),
          },
        });
    }
    if (b.settled && !old?.settled)
      await tx.battleReservation.updateMany({
        where: { worldId, battleId: b.id, releasedSequence: null },
        data: { releasedSequence: sequence },
      });
  }
}

export async function processTacticalStep(
  tx: Prisma.TransactionClient,
  world: EngineWorld,
  now: Date,
  forceCancel?: string,
  // 호출자가 같은 World 잠금 아래 입력 처리 뒤 읽은 사본만 넘긴다.
  loadedState?: WorldState,
) {
  const before = loadedState ?? (await loadWorld(tx, world.id));
  const candidates =
    before.campaign?.tactical?.battles.filter(
      (b) => !b.settled && (forceCancel || (!b.fault && b.pausedAt === null)),
    ) ?? [];
  let selected: BattleState | undefined;
  for (const b of candidates) {
    const human = Object.values(b.sides).some(
      (s) => s.commanderId !== null && before.generals[s.commanderId]?.userId !== null,
    );
    const ready = Object.values(b.sides).every(
      (s) => s.ready || s.commanderId === null || before.generals[s.commanderId]?.userId === null,
    );
    if (
      forceCancel ||
      !b.deadlineAt ||
      battleCancellation(before, b) ||
      b.deadlineAt <= now.getTime() ||
      (b.phase === 'council' && (!human || ready))
    ) {
      selected = b;
      break;
    }
  }
  if (!selected) return null;
  const b = selected;
  let present = false;
  const presence = await tx.battlePresence.findMany({
    where: { worldId: world.id, battleId: b.id, receivedAt: { gt: new Date(now.getTime() - 45_000) } },
  });
  for (const p of presence) {
    const g = before.generals[p.generalId];
    if (
      g?.userId &&
      Object.values(b.sides).some((s) => s.commanderId === g.id) &&
      (await allowed(tx, world.id, g.userId, p.sessionId, now))
    )
      present = true;
  }
  const orders = new Map<
    number,
    { unitId: number; action: ReturnType<typeof battleTurnInputSchema.parse>['action'] }
  >();
  const inputs = await tx.inputEvent.findMany({
    where: {
      worldId: world.id,
      kind: 'battle.turn',
      status: 'APPLIED',
      payload: { path: ['input', 'battleId'], equals: b.id },
    },
    orderBy: { id: 'asc' },
  });
  const receipts: Array<{ id: string; status: 'APPLIED' | 'REJECTED'; reason: string | null }> = [];
  const selectedReceipts = new Map<number, { id: string; status: 'APPLIED' | 'REJECTED'; reason: string | null }>();
  for (const event of inputs) {
    const e = envelope.parse(event.payload),
      input = battleTurnInputSchema.parse(e.input);
    if (input.windowNo !== b.windowNo || input.turnNo !== b.turn + 1) continue;
    const receipt: { id: string; status: 'APPLIED' | 'REJECTED'; reason: string | null } = {
      id: event.id.toString(),
      status: 'REJECTED',
      reason: 'NOT_ALLOWED',
    };
    receipts.push(receipt);
    if (event.generalId === null || !(await allowed(tx, world.id, event.userId, e.sessionId, now))) continue;
    const actor = before.generals[event.generalId];
    if (
      actor?.userId === event.userId &&
      battleParticipant(b, actor.id) &&
      canCommandBattleUnit(b, actor.id, input.unitId, before)
    ) {
      const previous = selectedReceipts.get(input.unitId);
      if (previous) {
        previous.status = 'REJECTED';
        previous.reason = 'SUPERSEDED';
      }
      receipt.status = 'APPLIED';
      receipt.reason = null;
      selectedReceipts.set(input.unitId, receipt);
      orders.set(input.unitId, { unitId: input.unitId, action: input.action });
    }
  }
  const cancellation = forceCancel ?? battleCancellation(before, b);
  if (cancellation)
    for (const receipt of receipts) {
      receipt.status = 'REJECTED';
      receipt.reason = 'BATTLE_CANCELLED';
    }
  const payload = {
    battleId: b.id,
    now: now.getTime(),
    turnTermMinutes: world.turnTermMinutes,
    present,
    orders: [...orders.values()].sort((a, c) => a.unitId - c.unitId),
    cancel: cancellation,
    receipts,
  };
  const beforeReplay = await loadReplayState(tx, world.id, before);
  let next;
  try {
    next = applyBattleStep(before, payload, unitSetSchema.parse(world.unitSet), world.clockTick);
  } catch {
    Object.assign(payload, { fault: 'TACTICAL_CALCULATION_FAILED' });
    next = applyBattleStep(before, payload, unitSetSchema.parse(world.unitSet), world.clockTick);
  }
  const sequence = await nextActionSequence(tx, world.id),
    after = next.campaign!.tactical!.battles.find((v) => v.id === b.id)!;
  await tx.inputEvent.create({
    data: {
      worldId: world.id,
      userId: '__engine__',
      generalId: null,
      kind: 'battle.step',
      idempotencyKey: `battle.step:${b.id}:${b.revision}`,
      payload: json(payload),
      status: 'APPLIED',
      sequence,
      tick: world.clockTick,
      result: { hash: battleStateHash(after) },
    },
  });
  const input = {
    sequence,
    tick: world.clockTick,
    generalId: null,
    kind: 'battle.step',
    status: 'APPLIED' as const,
    payload,
    result: { hash: battleStateHash(after) },
  };
  const settled: { attackerId: number; reports: CommandResult }[] = [];
  for (const battle of next.campaign?.tactical?.battles ?? []) {
    if (!battle.settled || before.campaign?.tactical?.battles.find((old) => old.id === battle.id)?.settled) continue;
    const reports = tacticalBattleReports(
      before,
      next,
      battle.id,
      world.clockTick,
      battle.id === b.id && cancellation !== null,
    );
    const attackerId = battle.units.find((u) => u.side === 'attack' && u.ownerId !== null)?.ownerId;
    if (attackerId != null) settled.push({ attackerId, reports });
  }
  // 일반 턴과 같이 국가의 직책이 cascade 삭제되기 전에 인사 패킷을 저장한다.
  const transfer = settled.find(({ reports }) => reports.cityTransfer)?.reports.cityTransfer;
  await persistQueuedPersonnelStep(tx, world, beforeReplay, input, next, transfer);
  for (const { attackerId, reports } of settled)
    await persistCommandReports(tx, world.id, world.clockTick, attackerId, reports);
  const lossOwnerIds = settled.flatMap(({ reports }) => reports.battleLossOwnerIds ?? []);
  await enqueueNotifications(tx, troopLossNotifications(world, before, next, lossOwnerIds, world.clockTick));
  await appendReputationEvents(tx, world.id, reputationInputEvents({ before, after: next, input }));
  let reconciled: WorldState | undefined;
  for (const feature of engineFeatures)
    if (feature.key !== 'campaign-v1' && feature.key !== 'personnel' && feature.afterQueuedInput)
      // 사본을 반환하지 않는 처리기 뒤에는 DB를 다시 읽어 후속 쓰기를 반영한다.
      reconciled = (await feature.afterQueuedInput(tx, world, beforeReplay, input, reconciled)) ?? undefined;
  return loadWorld(tx, world.id);
}
export async function cancelTacticalBattles(
  tx: Prisma.TransactionClient,
  world: EngineWorld,
  now: Date,
  reason: string,
) {
  while (await processTacticalStep(tx, world, now, reason)) {
    /* 같은 종료 트랜잭션에서 각 묶음을 한 번 정산한다. */
  }
}
