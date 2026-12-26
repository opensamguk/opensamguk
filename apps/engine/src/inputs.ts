import { nextActionSequence, type Prisma } from '@opensamguk/db';
import {
  buildCreatedGeneral,
  creationHeritageRecord,
  lateJoinBonus,
  parsePreset,
  effectiveWorldOptions,
  monthlyDate,
  TICKS_PER_MONTH,
  creationFailure,
  readLineageState,
  removedGeneralResult,
  creationBlock,
  POSSESSION_KIND,
  emptyTurns,
  emptyQueue,
  isPolicyMode,
  setPolicyPayloadSchema,
  activityPayloadSchema,
  policyMarkerPayloadSchema,
  policyMarkerResultSchema,
  assertSlotSet,
  validateGeneralCreation,
  openCombatTrait,
  storedAddedTraits,
  selectWorldCapabilities,
  type CreationCode,
  chosenCandidate,
  matchesCandidate,
  statRulesSchema,
} from '@opensamguk/rules';
import { processTreatyInput } from './treatyInput';
import { processPossession, appendPossessionLog } from './entryInput';
import { loadReplayState } from './monthly';
import { PgHeritageRepository } from './heritage/repository';
import { loadWorld } from './worldLoader';

import { engineRegistry, type EngineRegistry, type QueuedInputHandler } from './features';

// 호출자가 리스와 World를 잠근 뒤 같은 펜싱 트랜잭션에서 실행한다.
// null이면 직접 호출에서 활동 기준을 넘기지 않은 경우이며 게임 행동도 실행하지 않는다.
export async function processPendingInput(
  tx: Prisma.TransactionClient,
  world: Prisma.WorldGetPayload<Record<string, never>>,
  tick: number,
  baselineActiveTick?: number,
): Promise<boolean | null> {
  const event = await tx.inputEvent.findFirst({
    where: {
      worldId: world.id,
      status: 'PENDING',
    },
    orderBy: { id: 'asc' },
  });
  if (!event) return false;
  if (event.kind === 'treaty.propose' || event.kind === 'treaty.respond') {
    const capabilities = selectWorldCapabilities(world);
    if (capabilities.kind !== 'caps' || !('treaty' in capabilities.selection))
      throw new Error('조약을 끈 월드의 조약 입력입니다.');
    await processTreatyInput(tx, world, event, tick);
    return true;
  }
  if (!['system.policy.enable', 'general.setPolicy', 'general.active', 'general.create'].includes(event.kind))
    throw new Error('처리할 수 없는 대기 입력입니다.');
  const modern = isPolicyMode({ fromSequence: world.policyFromSequence, actionSequence: world.actionSequence });
  if (event.kind === 'system.policy.enable') {
    if (world.status === 'ENDED' || world.policyFromSequence !== null)
      throw new Error('전환 표지의 월드 상태가 올바르지 않습니다.');
    if (world.status === 'PREOPEN') return null;
    if (
      event.status !== 'PENDING' ||
      event.sequence !== null ||
      event.result !== null ||
      event.userId !== 'system:policy' ||
      event.generalId !== null ||
      event.idempotencyKey !== 'system.policy.enable:5'
    )
      throw new Error('전환 표지의 출처가 올바르지 않습니다.');
    const payload = policyMarkerPayloadSchema.parse(event.payload);
    const generals = await tx.general.findMany({ where: { worldId: world.id }, orderBy: { id: 'asc' } });
    const slots = await tx.generalTurn.findMany({ where: { worldId: world.id } });
    const emptyIds: number[] = [];
    for (const general of generals) {
      const queue = slots.filter((slot) => slot.generalId === general.id);
      assertSlotSet(queue);
      const empty = queue.filter((slot) => !slot.explicit);
      if (empty.length !== 0 && empty.length !== 30) throw new Error('전환 전 빈칸 집합이 올바르지 않습니다.');
      if (empty.length) {
        if (empty.some((slot) => slot.commandKey !== 'rest' || JSON.stringify(slot.args) !== '{}'))
          throw new Error('전환 전 빈칸이 올바르지 않습니다.');
        emptyIds.push(general.id);
      }
    }
    if (JSON.stringify(emptyIds) !== JSON.stringify(payload.emptySlots))
      throw new Error('전환 표지와 빈칸 집합이 다릅니다.');
    // 앞선 생성 입력이 사람 장수를 더한 경우도 현재 상태로 판정한다.
    const hasHuman = generals.some((general) => general.userId !== null);
    let appliedBaseline: number | null = null;
    if (hasHuman) {
      // 정상 엔진은 잠근 월드 tick을 넘기며 직접 호출에서 인자가 없으면 기다린다.
      if (baselineActiveTick === undefined) return null;
      if (
        !Number.isSafeInteger(baselineActiveTick) ||
        (baselineActiveTick !== 0 && baselineActiveTick !== world.clockTick)
      )
        throw new Error('명시 활동 기준은 0 또는 잠근 월드 tick이어야 합니다.');
      appliedBaseline = baselineActiveTick;
    } else if (baselineActiveTick !== undefined) {
      throw new Error('사람 장수가 없는 전환에는 활동 기준을 넣지 않습니다.');
    }
    if (world.actionSequence >= 2_147_483_647) throw new Error('전환 순서 저장 범위를 넘었습니다.');
    const fromSequence = await nextActionSequence(tx, world.id);
    const result = policyMarkerResultSchema.parse({
      fromSequence,
      emptySlots: payload.emptySlots,
      clockTick: world.clockTick,
      turnTermMinutes: world.turnTermMinutes,
      baselineActiveTick: appliedBaseline,
    });
    const savedWorld = await tx.world.updateMany({
      where: { id: world.id, policyFromSequence: null },
      data: { policyFromSequence: fromSequence },
    });
    if (savedWorld.count !== 1) throw new Error('전환 표지의 월드가 변경됐습니다.');
    await tx.general.updateMany({
      where: { worldId: world.id },
      data: { defaultPolicy: 'none', lastActiveTick: null, lastActiveAt: null },
    });
    if (appliedBaseline !== null)
      await tx.general.updateMany({
        where: { worldId: world.id, userId: { not: null } },
        data: { lastActiveTick: appliedBaseline },
      });
    const savedMarker = await tx.inputEvent.updateMany({
      where: { id: event.id, status: 'PENDING' },
      data: { status: 'APPLIED', sequence: fromSequence, result },
    });
    if (savedMarker.count !== 1) throw new Error('전환 표지가 변경됐습니다.');
    return true;
  }
  if (event.kind !== 'general.create') {
    const rejectInput = async (code: string, message: string) => {
      await tx.inputEvent.update({
        where: { id: event.id },
        data: {
          status: 'REJECTED',
          sequence: await nextActionSequence(tx, world.id),
          result: { code, message },
        },
      });
      return true;
    };
    if (world.status === 'ENDED') return rejectInput('WORLD_CLOSED', '종료된 월드입니다.');
    if (!modern) throw new Error('전환 전 방침 입력입니다.');
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
    const user = await tx.user.findUnique({ where: { id: event.userId } });
    if (!user || user.status !== 'ACTIVE') return rejectInput('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
    if (event.generalId === null) return rejectInput('NO_GENERAL', '장수가 없습니다.');
    await tx.$queryRaw`SELECT id FROM "General" WHERE "worldId" = ${world.id} AND id = ${event.generalId} FOR UPDATE`;
    const general = await tx.general.findUnique({ where: { worldId_id: { worldId: world.id, id: event.generalId } } });
    if (!general || general.userId !== event.userId) return rejectInput('NO_GENERAL', '내 장수가 아닙니다.');
    const parsed = (event.kind === 'general.setPolicy' ? setPolicyPayloadSchema : activityPayloadSchema).safeParse(
      event.payload,
    );
    if (!parsed.success) return rejectInput('BAD_POLICY', '활동, 기본 방침 입력이 올바르지 않습니다.');
    const policy = event.kind === 'general.setPolicy' ? setPolicyPayloadSchema.parse(event.payload).policy : null;
    await tx.general.update({
      where: { worldId_id: { worldId: world.id, id: general.id } },
      data: {
        ...(policy ? { defaultPolicy: policy } : {}),
        lastActiveTick: Math.max(general.lastActiveTick ?? 0, tick),
        lastActiveAt: event.createdAt,
      },
    });
    await tx.inputEvent.update({
      where: { id: event.id },
      data: {
        status: 'APPLIED',
        sequence: await nextActionSequence(tx, world.id),
        result: { ...(policy ? { policy } : {}), activeTick: tick },
      },
    });
    return true;
  }
  // 기존 엔진의 종료 뒤 생성 거절은 중복 장수 판정보다 먼저다. 형식 3 처리기는 아래에서 따로 호출한다.
  const outcome =
    world.status === 'ENDED'
      ? { status: 'REJECTED' as const, result: creationFailure('WORLD_CLOSED') }
      : await processGeneralCreation(tx, world, event, { tick, sequence: world.actionSequence + 1 });
  await tx.inputEvent.update({
    where: { id: event.id },
    data: {
      ...outcome,
      sequence: await nextActionSequence(tx, world.id),
      ...(outcome.status === 'APPLIED' && world.personnelFormat === 1 ? { stepTick: tick } : {}),
    },
  });
  return true;
}

export function queuedInputHandlers(registry: EngineRegistry = engineRegistry): Record<string, QueuedInputHandler> {
  const handlers: Record<string, QueuedInputHandler> = {
    'general.create': processGeneralCreation,
    [POSSESSION_KIND]: processPossession,
  };
  const kinds = registry.rules.inputKinds;
  for (const feature of registry.features) {
    if (!registry.rules.features.some((definition) => definition.key === feature.key))
      throw new Error('엔진 기능이 규칙 목록에 없습니다.');
    for (const [kind, handler] of Object.entries(feature.queuedInputs ?? {})) {
      if (
        Object.hasOwn(handlers, kind) ||
        !kinds.some(
          (definition) =>
            definition.kind === kind && definition.feature === feature.key && definition.route === 'queued',
        )
      )
        throw new Error('대기 입력 처리기가 중복되거나 규칙 목록과 다릅니다.');
      handlers[kind] = handler;
    }
  }
  if (
    Object.keys(handlers).some(
      (kind) => kinds.filter((definition) => definition.kind === kind && definition.route === 'queued').length !== 1,
    ) ||
    kinds.some((definition) => definition.route === 'queued' && !Object.hasOwn(handlers, definition.kind))
  )
    throw new Error('대기 입력 처리기가 없습니다.');
  return handlers;
}

export async function processInputs(
  tx: Prisma.TransactionClient,
  world: Prisma.WorldGetPayload<Record<string, never>>,
  tick: number,
  registry: EngineRegistry = engineRegistry,
  emit?: (signal: import('@opensamguk/db').RealtimeSignal) => void,
): Promise<boolean> {
  const event = await tx.inputEvent.findFirst({
    where: { worldId: world.id, status: 'PENDING' },
    orderBy: { id: 'asc' },
  });
  if (!event) return false;
  const kind = registry.rules.inputKinds.find((definition) => definition.kind === event.kind);
  if (!kind || kind.route !== 'queued') throw new Error('등록되지 않은 대기 입력 종류입니다.');
  const handlers = queuedInputHandlers(registry);
  const sequence = await nextActionSequence(tx, world.id);
  const before = await loadReplayState(tx, world.id);
  const actor =
    event.generalId === null
      ? null
      : await tx.general.findUnique({
          where: { worldId_id: { worldId: world.id, id: event.generalId } },
          select: { removedAt: true },
        });
  const outcome =
    actor?.removedAt != null
      ? {
          status: 'REJECTED' as const,
          result: removedGeneralResult(event.kind, tick),
        }
      : await handlers[event.kind]!(tx, world, event, { tick, sequence, ...(emit ? { emit } : {}) });
  if (before && outcome.status === 'APPLIED') {
    const input = {
      sequence,
      tick,
      generalId: outcome.generalId ?? event.generalId,
      kind: event.kind,
      status: outcome.status,
      payload: event.payload,
      result: outcome.result,
    };
    for (const feature of registry.features)
      if (feature.key !== kind.feature) await feature.afterQueuedInput?.(tx, world, before, input);
  }
  if (event.kind === POSSESSION_KIND && outcome.status === 'APPLIED') {
    if (outcome.generalId === undefined) throw Error('맡은 장수의 적용 ID가 없습니다.');
    await appendPossessionLog(tx, world.id, outcome.generalId, tick, sequence);
  }
  const updated = await tx.inputEvent.updateMany({
    where: { id: event.id, status: 'PENDING' },
    data: { ...outcome, sequence, tick: world.replayFormat === 3 ? tick : null },
  });
  if (updated.count !== 1) throw new Error('입력 상태가 바뀌어 저장을 취소했습니다.');
  return true;
}

const processGeneralCreation: QueuedInputHandler = async (tx, world, event, { tick, sequence }) => {
  const reject = (code: CreationCode) => ({ status: 'REJECTED' as const, result: creationFailure(code) });
  const modern =
    world.replayFormat === 3
      ? true
      : isPolicyMode({ fromSequence: world.policyFromSequence, actionSequence: world.actionSequence });
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${event.userId} FOR SHARE`;
  const existing = await tx.general.findMany({
    where: { worldId: world.id },
    select: { id: true, userId: true, name: true, removedAt: true },
  });
  const block = creationBlock({
    status: world.status,
    hasGeneral: existing.some((g) => g.userId === event.userId),
    hasPending: false,
    humanCount: existing.filter((general) => general.userId !== null && general.removedAt === null).length,
    entryOpen:
      effectiveWorldOptions(world.preset === null ? null : parsePreset(world.preset), world.runtimeOptions).entry
        .generalCreation === 'open',
  });
  if (block && block.code !== 'PENDING') return reject(block.code);
  const actor = await tx.user.findUnique({ where: { id: event.userId } });
  if (!actor || actor.status !== 'ACTIVE') return reject('ACTOR_INACTIVE');
  const parsed = validateGeneralCreation(event.payload, world.statRules, true, true);
  if (!parsed.ok) return reject(parsed.code);
  if (existing.length >= readLineageState(world.lineageState).config.limits.maxGenerals) return reject('WORLD_FULL');
  if (existing.some((g) => g.name.normalize('NFC').trim() === parsed.value.name)) return reject('NAME_TAKEN');
  const choice = parsed.value.candidate;
  const view = choice ? await loadWorld(tx, world.id) : null;
  const candidate =
    choice && view
      ? chosenCandidate(view, statRulesSchema.parse({ stat: world.statRules }).stat, event.userId, choice, tick)
      : null;
  if (choice && (!candidate || !matchesCandidate(parsed.value, candidate))) return reject('BAD_CANDIDATE');
  const cities = await tx.city.findMany({
    where: { worldId: world.id, OR: [{ kind: null }, { kind: 'CITY' }] },
    select: { cityKey: true },
    orderBy: { cityKey: 'asc' },
  });
  if (
    parsed.value.heritageBirth?.cityKey !== undefined &&
    !cities.some(({ cityKey }) => cityKey === parsed.value.heritageBirth?.cityKey)
  )
    return reject('BAD_HERITAGE');
  const birthSpecialty = parsed.value.heritageBirth?.specialty;
  if (birthSpecialty !== undefined && !openCombatTrait(storedAddedTraits(world.eventState), birthSpecialty))
    return reject('BAD_HERITAGE');
  const preset = world.preset ? parsePreset(world.preset) : null;
  const lateJoin = effectiveWorldOptions(preset, world.runtimeOptions).presetRules?.boost.lateJoin;
  const bonus = lateJoin
    ? lateJoinBonus(
        lateJoin,
        monthlyDate(world.startYear, world.monthlyTick + TICKS_PER_MONTH).year - world.startYear,
        await tx.general.findMany({
          where: { worldId: world.id },
          select: { id: true, nationId: true, experience: true },
        }),
      )
    : undefined;
  const general = buildCreatedGeneral({
    ...(bonus ? { bonus } : {}),
    ...(candidate ? { candidate } : {}),
    payload: parsed.value,
    seed: world.seed,
    userId: event.userId,
    id: Math.max(0, ...existing.map((g) => g.id)) + 1,
    startYear: world.startYear,
    monthlyTick: world.monthlyTick,
    tick,
    cityKeys: cities.map((c) => c.cityKey),
    unitSet: world.unitSet,
  });
  const heritage = creationHeritageRecord(parsed.value.heritage, parsed.value.heritageBirth);
  if (
    heritage &&
    !(await new PgHeritageRepository(tx).spend({
      worldId: world.id,
      userId: event.userId,
      sequence,
      allocation: heritage,
    }))
  )
    return reject('HERITAGE_INSUFFICIENT');
  await tx.general.create({
    data: {
      ...general,
      worldId: world.id,
      ...(modern ? { defaultPolicy: 'none', lastActiveTick: tick, lastActiveAt: event.createdAt } : {}),
    },
  });
  await tx.generalTurn.createMany({
    data: (modern ? emptyQueue() : emptyTurns()).map((turn, slot) => ({
      ...turn,
      explicit: modern ? false : true,
      args: {},
      worldId: world.id,
      generalId: general.id,
      slot,
    })),
  });
  return {
    status: 'APPLIED',
    generalId: general.id,
    result: {
      general,
      ...(modern ? { activeTick: tick } : {}),
      ...(heritage ? { heritage } : {}),
    } as unknown as Prisma.InputJsonValue,
  };
};
