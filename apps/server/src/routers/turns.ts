import { readTransactionOptions } from '../readTransaction';
import { previewMarchSupply, marchForce, campaignAttackingUnits } from '@opensamguk/rules';
import { TRPCError } from '@trpc/server';
import { nextActionSequence, type Prisma } from '@opensamguk/db';
import { commandStatPreview, emptyTurn, unitSetSchema, type QueuedTurn } from '@opensamguk/rules';
import { editArray, type ArrayEdit } from '@opensamguk/shared';
import { z } from 'zod';
import { router, protectedProcedure, worldVerifiedProcedure } from '../trpc';
import { requireWorld, requireGeneral, readView, worldInput } from '../game/queries';
import {
  commandInput,
  slotInput,
  parseSlot,
  readSlots,
  displaySlots,
  displaySlotTargets,
  assertEnabledSlots,
  hasExtensionSlot,
  invalidSlot,
} from '../game/slots';
import type { Context } from '../context';
import { requirePolicyReady } from '../game/policy';
import { worldResolver } from '../game/resolver';
import { requestIdInput, requestKey } from '../game/requestId';

const revision = z.number().int().min(0).max(2_147_483_646);
const actorInput = {
  ...requestIdInput,
  expectedUserId: z.uuid().optional(),
  expectedActorId: z.number().int().positive().max(2_147_483_647).optional(),
};
const index = z.number().int().min(0).max(29);
const range = { from: index, to: index };
type SubmittedTurn = { commandKey: string; args?: unknown };
const opSchema = z.union([
  z.strictObject({ put: z.strictObject({ ...range, ...commandInput }).refine((r) => r.from <= r.to) }),
  z.strictObject({
    shift: z
      .number()
      .int()
      .min(-29)
      .max(29)
      .refine((n) => n !== 0),
  }),
  z.strictObject({
    repeat: z
      .strictObject({ ...range, to: index.max(28), times: z.number().int().min(1).max(29) })
      .refine((r) => r.from <= r.to),
  }),
]);
async function submittedWorld(
  tx: Prisma.TransactionClient,
  worldId: string,
  lock: boolean,
  submitted: readonly SubmittedTurn[],
) {
  try {
    return await requireWorld(tx, worldId, lock);
  } catch (error) {
    // 끈 월드와 없는 월드의 확장 key는 예전 입력 오류를 보존한다.
    if (error instanceof TRPCError && error.code === 'NOT_FOUND') {
      for (const turn of submitted) parseSlot(turn, true);
      if (hasExtensionSlot(submitted)) invalidSlot();
    }
    throw error;
  }
}
async function save(
  ctx: Context & { user: NonNullable<Context['user']> },
  input: {
    worldId: string;
    revision: number;
    requestId?: string | undefined;
    expectedUserId?: string | undefined;
    expectedActorId?: number | undefined;
  },
  content: unknown,
  change: (old: QueuedTurn[], parse: (turn: SubmittedTurn | null) => QueuedTurn) => QueuedTurn[],
  submitted: readonly SubmittedTurn[] = [],
) {
  if (input.expectedUserId !== undefined && input.expectedUserId !== ctx.user.id)
    throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인한 계정이 바뀌었습니다.' });
  const key = requestKey('turns.set', input.requestId, { revision: input.revision, content });
  return ctx.db.$transaction(async (tx) => {
    const world = await submittedWorld(tx, input.worldId, true, submitted);
    const resolver = worldResolver(world).resolver;
    const parse = (turn: SubmittedTurn | null) => parseSlot(turn, true, resolver);
    assertEnabledSlots(world, submitted.map(parse));
    if (world.status === 'ENDED') throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
    const policyEnabled = world.replayFormat === 3 ? true : true;
    if (policyEnabled) requirePolicyReady(world);
    const actor = await requireGeneral(tx, input.worldId, ctx.user.id, true);
    if (input.expectedActorId !== undefined && input.expectedActorId !== actor.id)
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '장수가 바뀌었습니다. 예턴을 다시 봐 주세요.' });
    const old = await readSlots(tx, input.worldId, actor.id);
    // 같은 요청이 이미 적용됐는지는 장수를 잠근 뒤, revision 비교보다 먼저 본다 (§5).
    // 앞의 요청이 commit되기를 기다린 재전송도 여기서 걸리고, 그 뒤의 변경을 덮지 않게 지금 값을 돌려준다.
    const previous =
      input.requestId === undefined
        ? null
        : await tx.inputEvent.findUnique({
            where: {
              worldId_userId_idempotencyKey: { worldId: input.worldId, userId: ctx.user.id, idempotencyKey: key },
            },
            select: { generalId: true },
          });
    if (previous?.generalId === actor.id)
      return { ok: true as const, revision: actor.turnRevision, slots: displaySlots(old, resolver) };
    if (actor.turnRevision !== input.revision)
      return {
        ok: false as const,
        reason: 'STALE' as const,
        revision: actor.turnRevision,
        slots: displaySlots(old, worldResolver(world).resolver),
      };
    const turns = change(old, parse);
    await tx.generalTurn.deleteMany({ where: { worldId: input.worldId, generalId: actor.id } });
    await tx.generalTurn.createMany({
      data: turns.map((turn, slot) => ({
        worldId: input.worldId,
        generalId: actor.id,
        slot,
        commandKey: turn.commandKey,
        explicit: turn.explicit ?? true,
        args: turn.args as Prisma.InputJsonValue,
      })),
    });
    await tx.general.update({
      where: { worldId_id: { worldId: input.worldId, id: actor.id } },
      data: { turnRevision: { increment: 1 } },
    });
    const nextRevision = actor.turnRevision + 1;
    const event = await tx.inputEvent.create({
      data: {
        worldId: input.worldId,
        userId: ctx.user.id,
        generalId: actor.id,
        kind: 'turns.set',
        idempotencyKey: key,
        status: 'APPLIED',
        sequence: await nextActionSequence(tx, input.worldId),
        payload: {
          turns: policyEnabled ? turns : turns.map(({ commandKey, args }) => ({ commandKey, args })),
          revision: actor.turnRevision,
        } as unknown as Prisma.InputJsonValue,
        result: { revision: nextRevision, ...(policyEnabled ? { activeTick: world.clockTick } : {}) },
      },
    });
    if (policyEnabled)
      await tx.general.update({
        where: { worldId_id: { worldId: input.worldId, id: actor.id } },
        data: {
          lastActiveTick: Math.max(actor.lastActiveTick ?? 0, world.clockTick),
          lastActiveAt: event.createdAt,
        },
      });
    return { ok: true as const, revision: nextRevision, slots: displaySlots(turns, worldResolver(world).resolver) };
  });
}
export const turnsRouter = router({
  get: protectedProcedure.input(worldInput).query(({ ctx, input }) =>
    ctx.db.$transaction(
      async (tx) => {
        const world = await requireWorld(tx, input.worldId);
        const actor = await requireGeneral(tx, input.worldId, ctx.user.id);
        return {
          actorId: actor.id,
          revision: actor.turnRevision,
          slots: await displaySlotTargets(
            tx,
            input.worldId,
            displaySlots(await readSlots(tx, input.worldId, actor.id), worldResolver(world).resolver),
            {
              fogEnabled: world.fogOfWar,
              nationId: actor.removedAt === null ? actor.nationId : null,
            },
          ),
        };
      },
      { ...readTransactionOptions },
    ),
  ),
  set: worldVerifiedProcedure
    .input(worldInput.extend({ revision, ...actorInput, slots: z.array(slotInput).length(30) }))
    .mutation(({ ctx, input }) =>
      save(
        ctx,
        input,
        { slots: input.slots },
        (_old, parse) => input.slots.map(parse),
        input.slots.filter((slot) => slot !== null),
      ),
    ),
  edit: worldVerifiedProcedure
    .input(worldInput.extend({ revision, ...actorInput, op: opSchema }))
    .mutation(({ ctx, input }) => {
      const submitted = 'put' in input.op ? [input.op.put] : [];
      return save(
        ctx,
        input,
        { op: input.op },
        (old, parse) => {
          const op: ArrayEdit<QueuedTurn> =
            'put' in input.op
              ? { put: { from: input.op.put.from, to: input.op.put.to, value: parse(input.op.put) } }
              : input.op;
          return editArray(old, op, emptyTurn);
        },
        submitted,
      );
    }),
  precheck: protectedProcedure.input(worldInput.extend(commandInput)).query(({ ctx, input }) => {
    return ctx.db.$transaction(
      async (tx) => {
        const world = await submittedWorld(tx, input.worldId, false, [input]);
        const turn = parseSlot(input, true, worldResolver(world).resolver);
        const extended = hasExtensionSlot([turn]) ? worldResolver(world) : undefined;
        if (extended?.commands === null && !extended.resolver.get(turn.commandKey)) invalidSlot();
        const actor = await requireGeneral(tx, input.worldId, ctx.user.id);
        const view = await readView(tx, input.worldId);
        const def = (extended ?? worldResolver(world)).resolver.get(turn.commandKey);
        if (!def)
          return {
            ok: false as const,
            supply: null,
            code: 'COMMAND_DISABLED' as const,
            message: '이 월드에서 꺼진 명령입니다.',
          };
        const commandActor = {
          generalId: actor.id,
          tick: actor.nextTurnTick,
          worldSeed: world.seed,
          unitSet: unitSetSchema.parse(world.unitSet),
        };
        const failure = def.precheck(view, commandActor, turn.args);
        const preview = commandStatPreview(view, commandActor, turn.commandKey, turn.args);
        const supplyUnit = view.campaign ? campaignAttackingUnits(view, commandActor) : [];
        let supply = null;
        if (
          turn.commandKey === 'attack' &&
          supplyUnit?.length &&
          typeof turn.args === 'object' &&
          turn.args !== null &&
          'cityKey' in turn.args
        ) {
          try {
            const computed = previewMarchSupply(
              view,
              marchForce(supplyUnit),
              Number(turn.args.cityKey),
              turn.args as Parameters<typeof previewMarchSupply>[3],
            );
            if (computed) {
              const { last: _last, ...contract } = computed;
              void _last;
              supply = contract;
            }
          } catch {
            /* The command failure identifies an unavailable route. */
          }
        }
        return failure
          ? { ok: false as const, ...failure, supply, ...(preview ? { preview } : {}) }
          : { ok: true as const, supply, ...(preview ? { preview } : {}) };
      },
      { ...readTransactionOptions },
    );
  }),
});
