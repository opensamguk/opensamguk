import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import {
  BALANCE,
  NATION_FINANCE_KIND,
  financeRatesInput,
  canUseNationTurns,
  NATION_RESTRICTIONS_KIND,
  NATION_RESTRICTIONS_MIN_OFFICE,
  changeNationRestrictions,
  nationRestrictions,
  nationRestrictionsInput,
  storedNationRestrictions,
  NPC_NATION_POLICY_KIND,
  npcNationPolicy,
  npcGeneralCommands,
  npcNationCommands,
  npcNationPolicyInput,
  NATION_DELEGATION_KIND,
  nationDelegation,
  nationDelegationInput,
  npcPolicyLimits,
  storedNpcNationPolicy,
  riceMarketRate,
  STRATEGY_KEYS,
  TICKS_PER_MONTH,
  WANDERING_MONTH_LIMIT,
  diplomaticAidMonths,
  effectiveWorldOptions,
  generalTurnCandidates,
  nationTurnCandidates,
  nowTick,
  parsePreset,
  readStoredNationStrategy,
  strategyMonth,
  toGameDate,
  unitSetSchema,
} from '@opensamguk/rules';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { entityKey, readWorld, viewerGeneral, worldClock, worldInput } from '../queries';
import { cityCapacity, cityInfo, garrisonGeneralInfo, mapCity, nationInfo, visibility } from '../visibility';
import { readView, requireGeneral, requireWorld } from '../game/queries';
import { effectiveFinanceRates, nationPopulation, projectNationFinance } from '../game/nationFinance';
import { nationTenureYears } from '../game/nationTenure';
import { worldResolver } from '../game/resolver';
import { possessedGenerals } from '../game/possessedGenerals';

export const nationRouter = router({
  setFinanceRates: worldVerifiedProcedure.input(financeRatesInput.extend(worldInput.shape)).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      const world = await requireWorld(tx, input.worldId, true);
      if (world.status === 'ENDED') throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
      const actor = await requireGeneral(tx, input.worldId, ctx.user.id, true);
      if (actor.nationId !== input.nationId || !canUseNationTurns(actor.officerLevel))
        throw new TRPCError({ code: 'FORBIDDEN', message: '소속 국가의 수뇌부만 세율과 지급률을 바꿀 수 있습니다.' });
      const pending = await tx.inputEvent.findFirst({
        where: {
          worldId: input.worldId,
          kind: NATION_FINANCE_KIND,
          status: 'PENDING',
          payload: { path: ['nationId'], equals: input.nationId },
        },
        select: { payload: true },
      });
      if (pending) {
        const previous = financeRatesInput.parse(pending.payload).rates;
        if (previous.taxPercent !== input.rates.taxPercent || previous.salaryPercent !== input.rates.salaryPercent)
          throw new TRPCError({ code: 'CONFLICT', message: '먼저 바꾼 세율과 지급률이 아직 반영되지 않았습니다.' });
      } else {
        await tx.inputEvent.create({
          data: {
            worldId: input.worldId,
            userId: ctx.user.id,
            generalId: actor.id,
            kind: NATION_FINANCE_KIND,
            idempotencyKey: `${NATION_FINANCE_KIND}:${randomUUID()}`,
            payload: { nationId: input.nationId, rates: input.rates },
          },
        });
      }
      return { status: 'pending' as const };
    }),
  ),
  setRestrictions: worldVerifiedProcedure
    .input(nationRestrictionsInput.safeExtend(worldInput.shape))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status === 'ENDED')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
        const actor = await requireGeneral(tx, input.worldId, ctx.user.id, true);
        if (
          actor.removedAt !== null ||
          actor.officerLevel < NATION_RESTRICTIONS_MIN_OFFICE ||
          actor.nationId !== input.nationId
        )
          throw new TRPCError({ code: 'FORBIDDEN', message: '국가 제한은 소속국 수뇌부만 바꿀 수 있습니다.' });
        const pending = await tx.inputEvent.findFirst({
          where: {
            worldId: input.worldId,
            kind: NATION_RESTRICTIONS_KIND,
            status: 'PENDING',
            payload: { path: ['nationId'], equals: input.nationId },
          },
          select: { payload: true },
        });
        const payload = {
          nationId: input.nationId,
          setting: input.setting,
          ...(input.blocked === undefined ? {} : { blocked: input.blocked }),
          ...(input.confidentialYears === undefined ? {} : { confidentialYears: input.confidentialYears }),
        };
        if (pending) {
          const previous = nationRestrictionsInput.parse(pending.payload);
          if (
            previous.setting !== input.setting ||
            previous.blocked !== input.blocked ||
            previous.confidentialYears !== input.confidentialYears
          )
            throw new TRPCError({ code: 'CONFLICT', message: '먼저 바꾼 국가 제한이 아직 반영되지 않았습니다.' });
          return { status: 'pending' as const };
        }
        const row = await tx.nation.findUniqueOrThrow({
          where: { worldId_id: { worldId: input.worldId, id: input.nationId } },
          select: { restrictions: true },
        });
        const current = nationRestrictions(storedNationRestrictions(row.restrictions), world.clockTick);
        if (!changeNationRestrictions(current, payload))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: '이번 달에는 출병 제한을 더 바꿀 수 없습니다.',
          });
        await tx.inputEvent.create({
          data: {
            worldId: input.worldId,
            userId: ctx.user.id,
            generalId: actor.id,
            kind: NATION_RESTRICTIONS_KIND,
            idempotencyKey: `${NATION_RESTRICTIONS_KIND}:${randomUUID()}`,
            payload,
          },
        });
        return { status: 'pending' as const };
      }),
    ),
  setNpcPolicy: worldVerifiedProcedure.input(npcNationPolicyInput.extend(worldInput.shape)).mutation(({ ctx, input }) =>
    ctx.db.$transaction(async (tx) => {
      const world = await requireWorld(tx, input.worldId, true);
      if (world.status === 'ENDED') throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
      const actor = await requireGeneral(tx, input.worldId, ctx.user.id, true);
      if (actor.removedAt !== null || actor.officerLevel !== BALANCE.RULER_LEVEL || actor.nationId !== input.nationId)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'NPC 운영 기준은 군주만 바꿀 수 있습니다.' });
      const pending = await tx.inputEvent.findFirst({
        where: { worldId: input.worldId, generalId: actor.id, kind: NPC_NATION_POLICY_KIND, status: 'PENDING' },
        select: { payload: true },
      });
      const payload = { nationId: input.nationId, policy: input.policy };
      if (pending) {
        const previous = npcNationPolicyInput.parse(pending.payload);
        if (previous.nationId !== input.nationId || JSON.stringify(previous.policy) !== JSON.stringify(input.policy))
          throw new TRPCError({ code: 'CONFLICT', message: '먼저 바꾼 NPC 운영 기준이 아직 반영되지 않았습니다.' });
      } else {
        await tx.inputEvent.create({
          data: {
            worldId: input.worldId,
            userId: ctx.user.id,
            generalId: actor.id,
            kind: NPC_NATION_POLICY_KIND,
            idempotencyKey: `${NPC_NATION_POLICY_KIND}:${randomUUID()}`,
            payload,
          },
        });
      }
      return { status: 'pending' as const };
    }),
  ),
  setDelegation: worldVerifiedProcedure
    .input(nationDelegationInput.extend(worldInput.shape))
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const world = await requireWorld(tx, input.worldId, true);
        if (world.status === 'ENDED')
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
        const actor = await requireGeneral(tx, input.worldId, ctx.user.id, true);
        if (actor.removedAt !== null || actor.officerLevel !== BALANCE.RULER_LEVEL || actor.nationId !== input.nationId)
          throw new TRPCError({ code: 'FORBIDDEN', message: '업무는 군주만 맡길 수 있습니다.' });
        const pending = await tx.inputEvent.findFirst({
          where: { worldId: input.worldId, generalId: actor.id, kind: NATION_DELEGATION_KIND, status: 'PENDING' },
          select: { payload: true },
        });
        const payload = nationDelegationInput.parse({ nationId: input.nationId, delegation: input.delegation });
        if (pending) {
          if (JSON.stringify(nationDelegationInput.parse(pending.payload)) !== JSON.stringify(payload))
            throw new TRPCError({ code: 'CONFLICT', message: '먼저 맡긴 업무가 아직 반영되지 않았습니다.' });
        } else {
          await tx.inputEvent.create({
            data: {
              worldId: input.worldId,
              userId: ctx.user.id,
              generalId: actor.id,
              kind: NATION_DELEGATION_KIND,
              idempotencyKey: `${NATION_DELEGATION_KIND}:${randomUUID()}`,
              payload,
            },
          });
        }
        return { status: 'pending' as const };
      }),
    ),
  get: protectedProcedure.input(worldInput.extend({ nationId: entityKey }).strict()).query(({ ctx, input }) =>
    readWorld(ctx.db, input.worldId, async (tx, world) => {
      const viewer = await viewerGeneral(tx, input.worldId, ctx.user.id);
      const nation = await tx.nation.findUnique({
        where: { worldId_id: { worldId: input.worldId, id: input.nationId } },
      });
      if (!nation) throw new TRPCError({ code: 'NOT_FOUND', message: '국가를 찾을 수 없습니다.' });
      const openRoster = !world.fogOfWar;
      const ownNation = visibility(viewer).nation(nation);
      const tick = world.result?.endedTick ?? nowTick(worldClock(world), ctx.now);
      const cities = await tx.city.findMany({
        where: input,
        orderBy: ownNation ? [{ region: 'asc' }, { level: 'desc' }, { cityKey: 'asc' }] : { cityKey: 'asc' },
      });
      const marketWorld = ownNation
        ? await tx.world.findUniqueOrThrow({ where: { id: world.id }, select: { seed: true, monthlyTick: true } })
        : null;
      const generals = await tx.general.findMany({ where: input, orderBy: { id: 'asc' } });
      const possessed = await possessedGenerals(
        tx,
        input.worldId,
        generals.filter((general) => general.userId !== null).map(({ id }) => id),
      );
      const showNpcOrders = ownNation && viewer?.officerLevel === BALANCE.RULER_LEVEL && world.status !== 'ENDED';
      const state = await readView(tx, input.worldId);
      const units = state?.campaign?.units;
      const lifecycle = state?.nationLifecycle;
      const wandering = lifecycle?.nations[String(nation.id)];
      const settlements = cities
        .filter((city) => city.kind !== 'PASS' && city.kind !== 'FIELD')
        .sort((a, b) => a.cityKey - b.cityKey);
      const finance =
        ownNation && world.status !== 'ENDED'
          ? projectNationFinance(world, ctx.now, settlements, generals, state, nation)
          : undefined;
      const strategyStatus = ownNation && world.status !== 'ENDED' ? await readStrategyStatus() : undefined;
      const diplomaticAid =
        ownNation && world.status !== 'ENDED'
          ? { remainingMonths: diplomaticAidMonths(nation, strategyMonth(tick)) }
          : undefined;
      const npcOrders = showNpcOrders && state ? await readNpcOrders(state) : undefined;

      const restrictions = nationRestrictions(storedNationRestrictions(nation.restrictions), world.clockTick);
      const canEditRestrictions =
        ownNation && world.status !== 'ENDED' && (viewer?.officerLevel ?? 0) >= NATION_RESTRICTIONS_MIN_OFFICE;
      const restrictionPending = canEditRestrictions
        ? await tx.inputEvent.findFirst({
            where: {
              worldId: input.worldId,
              kind: NATION_RESTRICTIONS_KIND,
              status: 'PENDING',
              payload: { path: ['nationId'], equals: nation.id },
            },
            select: { payload: true },
          })
        : null;

      const npcPolicyEditable = showNpcOrders;
      const npcPolicyPending = npcPolicyEditable
        ? await tx.inputEvent.findFirst({
            where: { worldId: input.worldId, generalId: viewer!.id, kind: NPC_NATION_POLICY_KIND, status: 'PENDING' },
            select: { payload: true },
          })
        : null;
      const delegation = showNpcOrders && state ? nationDelegation(state, viewer!.id) : null;
      const delegationPending = delegation
        ? await tx.inputEvent.findFirst({
            where: { worldId: input.worldId, generalId: viewer!.id, kind: NATION_DELEGATION_KIND, status: 'PENDING' },
            select: { payload: true },
          })
        : null;
      const npcPolicyHistory = ownNation ? await readNpcPolicyHistory() : undefined;
      const canEditFinance = ownNation && canUseNationTurns(viewer?.officerLevel) && world.status !== 'ENDED';
      const financePending = canEditFinance
        ? await tx.inputEvent.findFirst({
            where: {
              worldId: input.worldId,
              kind: NATION_FINANCE_KIND,
              status: 'PENDING',
              payload: { path: ['nationId'], equals: input.nationId },
            },
            select: { payload: true },
          })
        : null;
      return {
        ...(lifecycle
          ? {
              wandering: wandering
                ? {
                    sinceTick: wandering.sinceTick,
                    expiresTick: wandering.sinceTick + WANDERING_MONTH_LIMIT * TICKS_PER_MONTH,
                    // 거병만 하고 아직 건국하지 않은 방랑군이다.
                    uprising: wandering.uprising === true,
                  }
                : null,
            }
          : {}),

        ...nationInfo(nation, { cityCount: settlements.length, generalCount: generals.length }, viewer),
        philosophy: nation.philosophy,
        ...{
          restrictions: {
            recruitmentBlocked: restrictions.recruitmentBlocked,
            ...(ownNation
              ? { warBlocked: restrictions.warBlocked, confidentialYears: restrictions.confidentialYears ?? null }
              : {}),
            ...(canEditRestrictions
              ? {
                  editor: {
                    warChanges: restrictions.warChanges,
                    pending: restrictionPending ? nationRestrictionsInput.parse(restrictionPending.payload) : null,
                  },
                }
              : {}),
          },
        },
        ...(nation.recruitmentNotice ? { recruitmentNotice: nation.recruitmentNotice } : {}),
        ...(ownNation && viewer?.officerLevel === BALANCE.RULER_LEVEL && world.status !== 'ENDED'
          ? { canEditRecruitmentNotice: true as const }
          : {}),
        ...nationPopulation(settlements),
        ...(ownNation
          ? {
              ...effectiveFinanceRates(nation),
              ...(canEditFinance
                ? {
                    financeEditor: {
                      pending: financePending ? financeRatesInput.parse(financePending.payload).rates : null,
                    },
                  }
                : {}),
              npcPolicy: {
                ...npcNationPolicy(storedNpcNationPolicy(nation.npcSettings)),
                ...(npcPolicyHistory === undefined ? {} : { history: npcPolicyHistory }),
                ...(npcPolicyEditable
                  ? {
                      editor: {
                        limits: npcPolicyLimits,
                        commands: { general: npcGeneralCommands, nation: npcNationCommands },
                        pending: npcPolicyPending ? npcNationPolicyInput.parse(npcPolicyPending.payload).policy : null,
                      },
                    }
                  : {}),
                ...npcOrders,
                aggression:
                  effectiveWorldOptions(world.preset === null ? null : parsePreset(world.preset), world.runtimeOptions)
                    .presetRules?.npc.aggression ?? 1,
              },
            }
          : {}),
        ...(delegation
          ? {
              delegation: {
                value: delegation,
                pending: delegationPending ? nationDelegationInput.parse(delegationPending.payload).delegation : null,
              },
            }
          : {}),
        ...(finance ? { financeEstimate: finance.financeEstimate } : {}),
        ...(strategyStatus ? { strategyStatus } : {}),
        ...(diplomaticAid ? { diplomaticAid } : {}),
        cities: cities.map((city) => {
          if (!ownNation)
            return { ...mapCity(city, openRoster || visibility(viewer).city(city)), ...cityCapacity(city) };
          const incomeEstimate = finance?.cityIncome.get(city.cityKey);
          const market = marketWorld
            ? {
                rate: riceMarketRate(marketWorld.seed, marketWorld.monthlyTick, {
                  cityKey: city.cityKey,
                  level: city.level,
                  supplied: city.supplied,
                  kind: city.kind === 'PASS' ? 'PASS' : 'CITY',
                }),
              }
            : undefined;
          return {
            ...cityInfo(city, viewer),
            ...(incomeEstimate ? { incomeEstimate } : {}),
            ...(market ? { riceMarket: market } : {}),
          };
        }),
        generals: generals.map((general) => {
          const tenureYears =
            (ownNation || openRoster) && general.removedAt === null
              ? nationTenureYears(general.nationJoinedTick, tick)
              : undefined;
          return {
            ...garrisonGeneralInfo(general, viewer, units, { stats: openRoster, biography: openRoster }),
            possessedNpc: possessed.has(general.id),
            ...(tenureYears === undefined ? {} : { tenureYears }),
          };
        }),
      };

      async function readNpcPolicyHistory() {
        const events = await tx.inputEvent.findMany({
          where: {
            worldId: input.worldId,
            kind: NPC_NATION_POLICY_KIND,
            status: 'APPLIED',
            payload: { path: ['nationId'], equals: input.nationId },
          },
          orderBy: { sequence: 'desc' },
          take: 11,
          select: { sequence: true, tick: true, generalId: true, createdAt: true, result: true },
        });
        const generalIds = [...new Set(events.flatMap((event) => (event.generalId === null ? [] : [event.generalId])))];
        const actors = generalIds.length
          ? await tx.general.findMany({
              where: { worldId: input.worldId, id: { in: generalIds } },
              select: { id: true, name: true },
            })
          : [];
        const names = new Map(actors.map(({ id, name }) => [id, name]));
        const policies = events.map(({ result }) => npcNationPolicyInput.parse(result).policy);
        return events.slice(0, 10).map((event, index) => ({
          sequence: event.sequence!,
          date: toGameDate(world.startYear, event.tick!),
          requestedAt: event.createdAt.toISOString(),
          generalName: event.generalId === null ? null : (names.get(event.generalId) ?? null),
          previous: policies[index + 1] ?? null,
          current: policies[index]!,
        }));
      }

      async function readNpcOrders(view: NonNullable<typeof state>) {
        const stored = await requireWorld(tx, input.worldId);
        const { resolver } = worldResolver(stored);
        const ruler = view.generals[viewer!.id];
        if (!ruler) return undefined;
        const context = {
          resolver,
          unitSet: unitSetSchema.safeParse(stored.unitSet).data,
          worldSeed: stored.seed,
        };
        const summarize = (candidates: ReturnType<typeof generalTurnCandidates>) => {
          const bestByCommand = new Map<string, (typeof candidates)[number]>();
          for (const candidate of candidates) {
            const best = bestByCommand.get(candidate.key);
            if (!best || candidate.score > best.score) bestByCommand.set(candidate.key, candidate);
          }
          return [...bestByCommand.values()]
            .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key, 'en'))
            .map(({ key, score, reason }) => ({ key, name: resolver.get(key)?.name ?? key, score, reason }));
        };
        const currentYear = toGameDate(world.startYear, tick).year;
        const npcs = Object.values(view.generals).filter(
          (general) =>
            general.nationId === input.nationId &&
            general.userId === null &&
            general.removedAt === undefined &&
            general.activeFromYear <= currentYear,
        );
        return {
          nationOrders: summarize(nationTurnCandidates(view, ruler, { ...context, tick: ruler.nextTurnTick })),
          generalOrders: summarize(
            npcs.flatMap((general) => generalTurnCandidates(view, general, { ...context, tick: general.nextTurnTick })),
          ),
        };
      }

      async function readStrategyStatus() {
        const storedWorld = await requireWorld(tx, input.worldId);
        const ledger = readStoredNationStrategy(storedWorld)?.nations[input.nationId];
        const current = strategyMonth(tick);
        const globalUntil = ledger?.strategicUntil ?? 0;
        const availability = (until: number) => ({
          remainingMonths: Math.max(0, until - current),
          availableAt: until > current ? toGameDate(world.startYear, until * TICKS_PER_MONTH) : null,
        });
        const definitions = worldResolver(storedWorld).resolver.list('nation');
        return {
          ...availability(globalUntil),
          commands: STRATEGY_KEYS.flatMap((key) => {
            const definition = definitions.find((item) => item.key === key);
            return definition
              ? [{ key, name: definition.name, ...availability(Math.max(globalUntil, ledger?.commands[key] ?? 0)) }]
              : [];
          }),
        };
      }
    }),
  ),
});
