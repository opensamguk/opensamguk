import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@opensamguk/db';
import {
  assertSlotSet,
  isPolicyMode,
  shiftCityLandTurns,
  type CommandResult,
  type Effect,
  type WorldState,
} from '@opensamguk/rules';
import { persistCommandState } from './commandPersistence';
import type { ActionAt } from './nationArchive';

export async function persistEffects(
  tx: Prisma.TransactionClient,
  worldId: string,
  state: WorldState,
  effects: readonly Effect[],
  at: ActionAt,
  previous?: WorldState,
  beforeNationRemoval?: () => Promise<void>,
  cityArmyTypes?: readonly number[],
  cityTransfer?: CommandResult['cityTransfer'],
) {
  // 규칙에서 보정한 최종값만 저장한다. 같은 필드의 효과가 여럿이어도 한 번 쓴다.
  if (state.campaign?.land || effects.some((effect) => effect.kind === 'world')) {
    await persistCommandState(tx, worldId, state, at, previous, beforeNationRemoval, cityArmyTypes, cityTransfer);
    return;
  }
  const changes = new Map<string, Exclude<Effect, { kind: 'world' }>>();
  for (const effect of effects) {
    if (effect.kind !== 'world') changes.set(`${effect.kind}:${effect.id}:${effect.field}`, effect);
  }
  for (const effect of changes.values()) {
    if (effect.kind === 'city') {
      await tx.city.update({
        where: { worldId_cityKey: { worldId, cityKey: effect.id } },
        data: { [effect.field]: state.cities[effect.id]![effect.field] },
      });
    } else if (effect.kind === 'nation') {
      await tx.nation.update({
        where: { worldId_id: { worldId, id: effect.id } },
        data: { [effect.field]: state.nations[effect.id]![effect.field] },
      });
    } else {
      await tx.general.update({
        where: { worldId_id: { worldId, id: effect.id } },
        data: { [effect.field]: state.generals[effect.id]![effect.field] },
      });
    }
  }
  await beforeNationRemoval?.();
}

export async function shiftTurns(
  tx: Prisma.TransactionClient,
  worldId: string,
  generalId: number,
  lockedWorld?: Pick<
    Prisma.WorldGetPayload<Record<string, never>>,
    'replayFormat' | 'policyFromSequence' | 'actionSequence'
  >,
  lockedSlots?: readonly Prisma.GeneralTurnGetPayload<Record<string, never>>[],
) {
  // 호출자가 같은 World·장수 잠금 아래 명령 실행 직전에 읽은 예턴만 재사용한다.
  if (lockedSlots?.some((slot) => slot.worldId !== worldId || slot.generalId !== generalId))
    throw new Error('다른 월드 또는 장수의 예턴을 이동할 수 없습니다.');
  const slots =
    lockedSlots ?? (await tx.generalTurn.findMany({ where: { worldId, generalId }, orderBy: { slot: 'asc' } }));
  const world =
    lockedWorld ??
    (await tx.world.findUniqueOrThrow({
      where: { id: worldId },
      select: { replayFormat: true, policyFromSequence: true, actionSequence: true },
    }));
  const modern =
    world.replayFormat === 3
      ? true
      : isPolicyMode({ fromSequence: world.policyFromSequence ?? null, actionSequence: world.actionSequence });
  if (modern) assertSlotSet(slots);
  const next = Array.from({ length: 30 }, (_, slot) => {
    const previous = slots.find((entry) => entry.slot === slot + 1);
    return {
      worldId,
      generalId,
      slot,
      commandKey: previous?.commandKey ?? 'rest',
      args: (previous?.args ?? {}) as Prisma.InputJsonValue,
      explicit: modern ? (previous?.explicit ?? false) : true,
    };
  });
  // 빈 예턴처럼 이동 전후가 같은 칸은 보존한다. TurnLoop가 별도로 revision을 갱신한다.
  if (slots.length === next.length && slots.every((slot, index) => isDeepStrictEqual(slot, next[index]))) return;
  await tx.generalTurn.deleteMany({ where: { worldId, generalId } });
  await tx.generalTurn.createMany({ data: next });
}

// 국가 명령의 등급 변경과 예턴 좌표 저장은 같은 World 잠금 안에서 끝낸다.
export async function persistCityLandTurns(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldState,
  resize: NonNullable<import('@opensamguk/rules').CommandResult['cityResize']>,
  actor: { id: number; turnRevision: number },
  actorSlots: Prisma.GeneralTurnGetPayload<Record<string, never>>[],
) {
  for (const general of Object.values(before.generals)) {
    if (general.cityKey !== resize.cityKey) continue;
    const slots =
      general.id === actor.id
        ? actorSlots
        : await tx.generalTurn.findMany({
            where: { worldId, generalId: general.id },
            orderBy: { slot: 'asc' },
          });
    if (!shiftCityLandTurns(slots, resize)) continue;
    const updated = await tx.general.updateMany({
      where: { worldId, id: general.id, turnRevision: { lt: 2_147_483_647 } },
      data: { turnRevision: { increment: 1 } },
    });
    if (updated.count !== 1) throw new Error('증축·감축 예턴 변경 번호를 갱신하지 못했습니다.');
    for (const slot of slots)
      await tx.generalTurn.update({
        where: { worldId_generalId_slot: { worldId, generalId: general.id, slot: slot.slot } },
        data: { args: slot.args as Prisma.InputJsonValue },
      });
    if (general.id === actor.id) actor.turnRevision++;
  }
}
