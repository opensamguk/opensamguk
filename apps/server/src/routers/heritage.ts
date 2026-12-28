import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import {
  campaignStateSchema,
  HERITAGE_BENEFIT_KIND,
  HERITAGE_SPECIALTY_KIND,
  HERITAGE_TURN_TIME_KIND,
  HERITAGE_STAT_RESET_KIND,
  POSSESSION_KIND,
  heritageStatResetInput,
  purchaseHeritageStatReset,
  statRulesSchema,
  heritageTurnTimeQuote,
  heritageTurnTimeInput,
  storedHeritageTurnTime,
  combatSpecialty,
  combatSpecialtyNames,
  heritageSpecialtyCost,
  heritageSpecialtyInput,
  heritageSpecialtyPurchase,
  heritageSpecialtyResetCost,
  specialtyResetBusy,
  SPECIALTY_RESET_BUSY,
  storedHeritageSpecialty,
  heritageBenefitCosts,
  heritageBenefitInput,
  heritageBenefitNames,
  heritagePurchase,
  storedHeritageBenefits,
  openCombatTrait,
  storedAddedTraits,
} from '@opensamguk/rules';
import { router, protectedProcedure, worldVerifiedProcedure } from '../trpc';
import { requireGeneral, requireWorld, worldInput } from '../game/queries';
import { nextTurnAt } from '../queries';
import { PgHeritageReadStore } from '../heritage/pgStore';
import { HeritageReadError, readHeritageMine } from '../heritage/service';

export const heritageRouter = router({
  mine: protectedProcedure.input(z.undefined()).query(async ({ ctx }) => {
    try {
      return await readHeritageMine(new PgHeritageReadStore(ctx.db), {
        userId: ctx.user.id,
        sessionId: ctx.sessionId,
        now: ctx.now,
      });
    } catch (error) {
      if (error instanceof HeritageReadError) throw new TRPCError({ code: error.code, message: error.message });
      throw error;
    }
  }),
  benefits: worldVerifiedProcedure.input(worldInput).query(({ ctx, input }) =>
    ctx.db.$transaction(
      async (tx) => {
        const world = await requireWorld(tx, input.worldId);
        const general = await requireGeneral(tx, world.id, ctx.user.id);

        const added = storedAddedTraits(world.eventState);
        const { heritageBenefits } = storedHeritageBenefits(general.heritageBenefits);
        const balance = await tx.heritageAccount.findUnique({
          where: { userId: ctx.user.id },
          select: { balance: true },
        });
        const latest = await tx.inputEvent.findFirst({
          where: {
            worldId: world.id,
            userId: ctx.user.id,
            generalId: general.id,
            kind: {
              in: [HERITAGE_BENEFIT_KIND, HERITAGE_SPECIALTY_KIND, HERITAGE_TURN_TIME_KIND, HERITAGE_STAT_RESET_KIND],
            },
          },
          orderBy: { id: 'desc' },
          select: { status: true, result: true },
        });
        const result = latest?.result;
        const { heritageSpecialty } = storedHeritageSpecialty(general.heritageSpecialty);

        const possessed = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: POSSESSION_KIND, status: 'APPLIED' },
          select: { id: true },
        });
        const current = combatSpecialty(heritageSpecialty ? general.combatSpecial : general.special)?.name ?? null;
        const timing = heritageTurnTimeQuote({
          nextTurnTick: general.nextTurnTick,
          ...storedHeritageTurnTime(general.heritageTurnTime),
        });
        return {
          enabled: true as const,
          statReset: {
            used: general.heritageStatReset === true,
            eligible: !possessed,
            cost: 1_000,
            rules: statRulesSchema.parse({ stat: world.statRules }).stat,
          },
          turnTime: {
            ...timing,
            pendingAt: timing.pendingTick === null ? null : nextTurnAt(world, timing.pendingTick),
          },
          specialty: {
            current,
            next: heritageSpecialty?.next ?? null,
            resetCost: current ? heritageSpecialtyResetCost(heritageSpecialty?.resets ?? 0) : null,
            reserveCost: heritageSpecialtyCost,
            options: combatSpecialtyNames.flatMap((name) => {
              const entry = openCombatTrait(added, name) ? combatSpecialty(name) : null;
              return entry ? [{ name, description: entry.description }] : [];
            }),
          },
          generalId: general.id,
          canPurchase: world.status === 'RUNNING' && general.removedAt === null,
          balance: balance?.balance ?? 0,
          costs: heritageBenefitCosts,
          options: Object.entries(heritageBenefitNames).map(([key, label]) => {
            const benefit = heritageBenefitInput.shape.benefit.parse(key);
            return { benefit, label, level: heritageBenefits?.[benefit] ?? 0 };
          }),
          latest: latest
            ? {
                status: latest.status,
                message:
                  result && typeof result === 'object' && !Array.isArray(result) && typeof result.message === 'string'
                    ? result.message
                    : null,
              }
            : null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    ),
  ),
  specialty: worldVerifiedProcedure
    .input(
      worldInput
        .extend({
          requestId: z.uuid(),
          action: heritageSpecialtyInput,
          expectedGeneralId: z.number().int().positive(),
          expectedCost: z.number().int().positive().max(2_147_483_647),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status !== 'RUNNING')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
        const general = await requireGeneral(tx, world.id, ctx.user.id, true);
        if (general.id !== input.expectedGeneralId || general.removedAt !== null)
          throw new TRPCError({ code: 'CONFLICT', message: '내 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.' });
        const idempotencyKey = HERITAGE_SPECIALTY_KIND + ':' + input.requestId;
        const prior = await tx.inputEvent.findUnique({
          where: { worldId_userId_idempotencyKey: { worldId: world.id, userId: ctx.user.id, idempotencyKey } },
          select: { id: true, payload: true, generalId: true },
        });
        if (prior) {
          if (prior.generalId !== general.id || !isDeepStrictEqual(prior.payload, input.action))
            throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 내용으로 보낸 요청입니다.' });
          return { id: String(prior.id) };
        }
        const purchase = heritageSpecialtyPurchase(
          {
            special: general.special,
            ...(general.heritageSpecialty === null ? {} : { combatSpecial: general.combatSpecial }),
            ...storedHeritageSpecialty(general.heritageSpecialty),
          },
          input.action,
          storedAddedTraits(world.eventState),
        );
        if (!purchase || purchase.cost !== input.expectedCost)
          throw new TRPCError({
            code: 'CONFLICT',
            message: '전투 특기나 구매 가격이 맞지 않습니다. 다시 골라 주세요.',
          });
        const view = world.campaignState === null ? {} : { campaign: campaignStateSchema.parse(world.campaignState) };
        if (specialtyResetBusy(view, general.id, input.action))
          throw new TRPCError({ code: 'CONFLICT', message: SPECIALTY_RESET_BUSY });
        const pending = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: HERITAGE_SPECIALTY_KIND, status: 'PENDING' },
          select: { id: true },
        });
        if (pending)
          throw new TRPCError({ code: 'CONFLICT', message: '먼저 산 전투 특기가 아직 반영되지 않았습니다.' });
        const balance = await tx.heritageAccount.findUnique({
          where: { userId: ctx.user.id },
          select: { balance: true },
        });
        if ((balance?.balance ?? 0) < purchase.cost)
          throw new TRPCError({ code: 'CONFLICT', message: '유산 포인트가 부족합니다.' });
        const event = await tx.inputEvent.create({
          data: {
            worldId: world.id,
            userId: ctx.user.id,
            generalId: general.id,
            kind: HERITAGE_SPECIALTY_KIND,
            idempotencyKey,
            payload: input.action,
          },
          select: { id: true },
        });
        return { id: String(event.id) };
      }),
    ),
  turnTime: worldVerifiedProcedure
    .input(
      worldInput
        .extend({ ...heritageTurnTimeInput.shape, requestId: z.uuid(), expectedGeneralId: z.number().int().positive() })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status !== 'RUNNING')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
        const general = await requireGeneral(tx, world.id, ctx.user.id, true);
        if (general.id !== input.expectedGeneralId || general.removedAt !== null)
          throw new TRPCError({ code: 'CONFLICT', message: '내 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.' });
        const idempotencyKey = HERITAGE_TURN_TIME_KIND + ':' + input.requestId;
        const payload = { expectedCost: input.expectedCost };
        const prior = await tx.inputEvent.findUnique({
          where: { worldId_userId_idempotencyKey: { worldId: world.id, userId: ctx.user.id, idempotencyKey } },
          select: { id: true, payload: true, generalId: true },
        });
        if (prior) {
          if (prior.generalId !== general.id || !isDeepStrictEqual(prior.payload, payload))
            throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 내용으로 보낸 요청입니다.' });
          return { id: String(prior.id) };
        }
        const quote = heritageTurnTimeQuote({
          nextTurnTick: general.nextTurnTick,
          ...storedHeritageTurnTime(general.heritageTurnTime),
        });
        if (quote.cost !== input.expectedCost)
          throw new TRPCError({ code: 'CONFLICT', message: '턴 시간 초기화 비용이나 예약 상태가 바뀌었습니다.' });
        const pending = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: HERITAGE_TURN_TIME_KIND, status: 'PENDING' },
          select: { id: true },
        });
        if (pending) throw new TRPCError({ code: 'CONFLICT', message: '턴 시간 초기화가 이미 진행 중입니다.' });
        const balance = await tx.heritageAccount.findUnique({
          where: { userId: ctx.user.id },
          select: { balance: true },
        });
        if ((balance?.balance ?? 0) < input.expectedCost)
          throw new TRPCError({ code: 'CONFLICT', message: '유산 포인트가 부족합니다.' });
        const event = await tx.inputEvent.create({
          data: {
            worldId: world.id,
            userId: ctx.user.id,
            generalId: general.id,
            kind: HERITAGE_TURN_TIME_KIND,
            idempotencyKey,
            payload,
          },
          select: { id: true },
        });
        return { id: String(event.id) };
      }),
    ),
  statReset: worldVerifiedProcedure
    .input(
      worldInput
        .extend({
          ...heritageStatResetInput.shape,
          requestId: z.uuid(),
          expectedGeneralId: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status !== 'RUNNING')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
        const general = await requireGeneral(tx, world.id, ctx.user.id, true);
        if (general.id !== input.expectedGeneralId || general.removedAt !== null)
          throw new TRPCError({ code: 'CONFLICT', message: '내 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.' });
        const idempotencyKey = HERITAGE_STAT_RESET_KIND + ':' + input.requestId;
        const payload = heritageStatResetInput.parse({
          stats: input.stats,
          ...(input.bonus === undefined ? {} : { bonus: input.bonus }),
          expectedCost: input.expectedCost,
        });
        const prior = await tx.inputEvent.findUnique({
          where: { worldId_userId_idempotencyKey: { worldId: world.id, userId: ctx.user.id, idempotencyKey } },
          select: { id: true, payload: true, generalId: true },
        });
        if (prior) {
          if (prior.generalId !== general.id || !isDeepStrictEqual(prior.payload, payload))
            throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 내용으로 보낸 요청입니다.' });
          return { id: String(prior.id) };
        }
        const possessed = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: POSSESSION_KIND, status: 'APPLIED' },
          select: { id: true },
        });
        if (possessed)
          throw new TRPCError({ code: 'CONFLICT', message: '맡은 NPC 장수의 능력치는 초기화할 수 없습니다.' });
        const quote = purchaseHeritageStatReset(
          { id: general.id, ...(general.heritageStatReset ? { heritageStatReset: true as const } : {}) },
          statRulesSchema.parse({ stat: world.statRules }).stat,
          world.seed,
          payload,
        );
        if (!quote)
          throw new TRPCError({ code: 'CONFLICT', message: '이미 초기화했거나 나눈 능력치가 맞지 않습니다.' });
        const pending = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: HERITAGE_STAT_RESET_KIND, status: 'PENDING' },
          select: { id: true },
        });
        if (pending) throw new TRPCError({ code: 'CONFLICT', message: '능력치 초기화가 이미 진행 중입니다.' });
        const balance = await tx.heritageAccount.findUnique({
          where: { userId: ctx.user.id },
          select: { balance: true },
        });
        if ((balance?.balance ?? 0) < input.expectedCost)
          throw new TRPCError({ code: 'CONFLICT', message: '유산 포인트가 부족합니다.' });
        const event = await tx.inputEvent.create({
          data: {
            worldId: world.id,
            userId: ctx.user.id,
            generalId: general.id,
            kind: HERITAGE_STAT_RESET_KIND,
            idempotencyKey,
            payload,
          },
          select: { id: true },
        });
        return { id: String(event.id) };
      }),
    ),
  purchase: worldVerifiedProcedure
    .input(
      heritageBenefitInput.extend({
        ...worldInput.shape,
        expectedGeneralId: z.number().int().positive(),
        expectedCost: z.number().int().min(1).max(heritageBenefitCosts.at(-1)!),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status !== 'RUNNING')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
        const general = await requireGeneral(tx, world.id, ctx.user.id, true);
        if (general.id !== input.expectedGeneralId || general.removedAt !== null)
          throw new TRPCError({ code: 'CONFLICT', message: '내 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.' });
        const payload = { benefit: input.benefit, level: input.level };
        const { heritageBenefits } = storedHeritageBenefits(general.heritageBenefits);
        const purchase = heritagePurchase(heritageBenefits, payload);
        if (!purchase || purchase.cost !== input.expectedCost)
          throw new TRPCError({
            code: 'CONFLICT',
            message: '혜택 단계나 구매 가격이 맞지 않습니다. 다시 골라 주세요.',
          });
        const pending = await tx.inputEvent.findFirst({
          where: { worldId: world.id, generalId: general.id, kind: HERITAGE_BENEFIT_KIND, status: 'PENDING' },
          select: { id: true, userId: true, payload: true },
        });
        if (pending) {
          if (
            pending.userId !== ctx.user.id ||
            !isDeepStrictEqual(heritageBenefitInput.parse(pending.payload), payload)
          )
            throw new TRPCError({ code: 'CONFLICT', message: '먼저 산 혜택이 아직 반영되지 않았습니다.' });
          return { status: 'pending' as const, id: String(pending.id) };
        }
        const balance = await tx.heritageAccount.findUnique({
          where: { userId: ctx.user.id },
          select: { balance: true },
        });
        if ((balance?.balance ?? 0) < purchase.cost)
          throw new TRPCError({ code: 'CONFLICT', message: '유산 포인트가 부족합니다.' });
        const event = await tx.inputEvent.create({
          data: {
            worldId: world.id,
            userId: ctx.user.id,
            generalId: general.id,
            kind: HERITAGE_BENEFIT_KIND,
            idempotencyKey: `${HERITAGE_BENEFIT_KIND}:${randomUUID()}`,
            payload,
          },
          select: { id: true },
        });
        return { status: 'pending' as const, id: String(event.id) };
      }),
    ),
});
