import { readTransactionOptions } from '../readTransaction';
import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@opensamguk/db';
import {
  campaignRelationshipInputSchema,
  campaignUnitInputSchema,
  campaignRelationshipResultSchema,
  campaignUnitResultSchema,
  campaignOrderResultSchema,
  validateCampaignRecord,
  generalStats,
  pledgeChance,
  checkReplayOrigin,
  campaignArmyTypes,
  TICKS_PER_MONTH,
  INITIAL_RENOWN_CAPACITY,
  retinuePersonCost,
  campaignPeople,
  commandLeadership,
  staffOfficeFailure,
  staffOfficeHolders,
  staffOfficeInfo,
  staffOfficeSlots,
  type StaffOfficeKey,
  type StaffOffices,
  type WorldView,
} from '@opensamguk/rules';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { Context } from '../context';
import { requirePersonnelSession } from './personnelAdmission';
import { readView, requireGeneral, requireWorld } from './queries';
import { requireCampaignOrderAccess } from './campaignOrders';
import { recruitmentAvailability } from './recruitment';
import { withPersonnel } from './personnelApi';
import { activeSanctionWhere } from '../auth/sanction';

type ActorContext = Pick<
  Context,
  'db' | 'sessionId' | 'now' | 'emailVerificationRequired' | 'legalPolicy' | 'legalPolicyRequired'
> & { user: { id: string } };
type Kind = 'campaign.relationship' | 'campaign.unit';
type Event = Prisma.InputEventGetPayload<Record<string, never>>;
const kinds = ['campaign.relationship', 'campaign.unit', 'campaign.order'];
function identity(ctx: ActorContext, started: number) {
  return { userId: ctx.user.id, sessionId: ctx.sessionId ?? '', at: new Date(ctx.now + performance.now() - started) };
}
function ready(world: Awaited<ReturnType<typeof requireWorld>>) {
  if (world.replayFormat !== 3)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '이 월드에서는 휘하를 쓸 수 없습니다.' });
  const origin: unknown = world.replayOrigin;
  checkReplayOrigin(origin);
  if (!isDeepStrictEqual(world.unitSet, origin.initial.unitSet)) throw new Error('운영 병종이 생성 기록과 다릅니다.');
  return origin.initial;
}
const staffEffect = (key: StaffOfficeKey, rates: Pick<StaffOffices, 'tax' | 'supplyLoss' | 'leadership'>) =>
  ({
    revenue: `머무는 도시의 세금 수입 +${rates.tax}%`,
    granary: `머무는 도시의 보급 손실 -${rates.supplyLoss}%`,
    secretary: `내 통솔 +${rates.leadership}`,
  })[key];
/** 내 속관 자리와 가신별 임명 가능 여부 (D-119). */
function staffOfficeBoard(view: WorldView, masterId: number) {
  const offices = view.campaign!.staffOffices;
  if (!offices) return null;
  const holders = staffOfficeHolders(view, masterId);
  const staff = view.campaign!.links.filter((link) => link.masterId === masterId && link.relation === 'STAFF');
  return {
    slots: staffOfficeSlots(view, masterId),
    cityCap: offices.cityCap,
    offices: staffOfficeInfo.map(({ stat, ...info }) => ({
      ...info,
      qualification: `${stat === 'politics' ? '정치' : '지력'} ${offices.minimumAbility} 이상인 가신`,
      effect: staffEffect(info.key, offices),
      holderId: holders.find((row) => row.office === info.key)?.personId ?? null,
      candidates: staff.map(({ personId }) => ({
        personId,
        reason: staffOfficeFailure(view, masterId, personId, info.key),
      })),
    })),
  };
}
function requestDto(event: Event) {
  if (!kinds.includes(event.kind as Kind)) throw new Error('휘하 요청 종류가 다릅니다.');
  const requestId = event.idempotencyKey.slice('campaign:'.length);
  if (event.status === 'PENDING') return { requestId, kind: event.kind, status: 'pending' as const };
  validateCampaignRecord({
    sequence: event.sequence!,
    tick: event.tick,
    generalId: event.generalId,
    kind: event.kind,
    status: event.status,
    payload: event.payload,
    result: event.result,
  });
  return event.status === 'APPLIED'
    ? event.kind === 'campaign.order'
      ? {
          requestId,
          kind: 'campaign.order' as const,
          status: 'applied' as const,
          result: campaignOrderResultSchema.parse(event.result),
        }
      : event.kind === 'campaign.relationship'
        ? {
            requestId,
            kind: 'campaign.relationship' as const,
            status: 'applied' as const,
            result: campaignRelationshipResultSchema.parse(event.result),
          }
        : {
            requestId,
            kind: 'campaign.unit' as const,
            status: 'applied' as const,
            result: campaignUnitResultSchema.parse(event.result),
          }
    : {
        requestId,
        kind: event.kind,
        status: 'rejected' as const,
        result: z.strictObject({ code: z.string().min(1), message: z.string().min(1) }).parse(event.result),
      };
}
export async function readCampaignRequest(ctx: ActorContext, worldId: string, requestId: string) {
  const started = performance.now();
  return ctx.db.$transaction(
    async (tx) => {
      await requirePersonnelSession(tx, identity(ctx, started));
      ready(await requireWorld(tx, worldId));
      const event = await tx.inputEvent.findUnique({
        where: {
          worldId_userId_idempotencyKey: {
            worldId,
            userId: ctx.user.id,
            idempotencyKey: `campaign:${requestId}`,
          },
        },
      });
      if (!event || !kinds.includes(event.kind as Kind))
        throw new TRPCError({ code: 'NOT_FOUND', message: '휘하 요청이 없습니다.' });
      if (event.kind === 'campaign.order') {
        await requireCampaignOrderAccess(tx, ctx, worldId);
        return { ...requestDto(event), userId: ctx.user.id };
      }
      return requestDto(event);
    },
    { ...readTransactionOptions },
  );
}

// 접수와 활동 입력만 저장한다. 소유권·명망·비용·RNG·실제 지휘 상한은 엔진이 다시 검사한다.
export async function submitCampaignRequest(
  ctx: ActorContext,
  input: { worldId: string; requestId: string; kind: Kind; payload: unknown; expectedUserId?: string | undefined },
) {
  const started = performance.now();
  await ctx.db.$transaction(async (tx) => {
    await requirePersonnelSession(tx, identity(ctx, started));
    if (
      input.kind === 'campaign.relationship' &&
      input.expectedUserId !== undefined &&
      input.expectedUserId !== ctx.user.id
    )
      throw new TRPCError({ code: 'FORBIDDEN', message: '로그인한 계정이 바뀌었습니다. 화면을 다시 봐 주세요.' });
    const world = await requireWorld(tx, input.worldId, true);
    ready(world);
    const schema = input.kind === 'campaign.relationship' ? campaignRelationshipInputSchema : campaignUnitInputSchema;
    const parsed = schema.safeParse(input.payload);
    if (!parsed.success)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '휘하나 부곡에 넣은 값을 다시 봐 주세요.' });
    const payload = parsed.data,
      idempotencyKey = `campaign:${input.requestId}`;
    const previous = await tx.inputEvent.findUnique({
      where: { worldId_userId_idempotencyKey: { worldId: world.id, userId: ctx.user.id, idempotencyKey } },
    });
    if (previous) {
      if (previous.kind !== input.kind || !isDeepStrictEqual(previous.payload, payload))
        throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 내용으로 보낸 요청입니다.' });
      return;
    }
    if (world.status !== 'RUNNING')
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '실행 중인 월드가 아닙니다.' });
    const actor = await requireGeneral(tx, world.id, ctx.user.id, true);
    const view = await readView(tx, world.id),
      campaign = view.campaign!;
    if (payload.revision !== campaign.revision)
      throw new TRPCError({ code: 'CONFLICT', message: '그사이 휘하가 바뀌었습니다. 새로 불러와 주세요.' });
    if (payload.type === 'offer' && view.generals[payload.targetId]?.removedAt !== undefined)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '내보낸 장수에게는 휘하 제안을 보낼 수 없습니다.' });
    if ('unitId' in payload && campaign.units.find((unit) => unit.id === payload.unitId)?.ownerId !== actor.id)
      throw new TRPCError({ code: 'FORBIDDEN', message: '자기 부곡만 다룰 수 있습니다.' });
    if (
      payload.type === 'respond' &&
      campaign.offers.find((offer) => offer.id === payload.offerId)?.personId !== actor.id
    )
      throw new TRPCError({ code: 'FORBIDDEN', message: '자신에게 온 휘하 제안에만 답할 수 있습니다.' });
    if (
      payload.type === 'release' &&
      !campaign.links.some(
        (link) => link.personId === payload.personId && (link.masterId === actor.id || link.personId === actor.id),
      )
    )
      throw new TRPCError({ code: 'FORBIDDEN', message: '자신의 직속 관계만 끊을 수 있습니다.' });
    if (payload.type === 'staffOffice') {
      const reason = payload.office
        ? staffOfficeFailure(view, actor.id, payload.personId, payload.office)
        : campaign.staffOffices?.holders.some((row) => row.masterId === actor.id && row.personId === payload.personId)
          ? null
          : '자신이 준 직함만 거둘 수 있습니다.';
      if (reason) throw new TRPCError({ code: 'BAD_REQUEST', message: reason });
    }
    if (
      'commanderId' in payload &&
      payload.commanderId !== actor.id &&
      (view.generals[payload.commanderId]?.userId !== null ||
        !campaign.links.some(
          (link) =>
            link.masterId === actor.id && link.personId === payload.commanderId && link.relation === 'LIEUTENANT',
        ))
    )
      throw new TRPCError({ code: 'FORBIDDEN', message: '부곡 지휘는 자신이나 직속 NPC 부장만 맡을 수 있습니다.' });
    const pending = await tx.inputEvent.findFirst({
      where: { worldId: world.id, userId: ctx.user.id, status: 'PENDING', kind: { in: kinds } },
      select: { id: true },
    });
    if (pending) throw new TRPCError({ code: 'CONFLICT', message: '요청이 아직 진행 중입니다.' });
    await tx.inputEvent.create({
      data: {
        worldId: world.id,
        userId: ctx.user.id,
        generalId: actor.id,
        kind: input.kind,
        idempotencyKey,
        payload: payload as Prisma.InputJsonValue,
        status: 'PENDING',
        sequence: null,
      },
    });
    await tx.$executeRaw`INSERT INTO "InputEvent" ("worldId","userId","generalId",kind,"idempotencyKey",payload,status)
      VALUES (${world.id},${ctx.user.id},${actor.id},'general.active',${`general.active:campaign:${input.requestId}`},'{}'::jsonb,'PENDING')
      ON CONFLICT ("worldId","generalId") WHERE status='PENDING' AND kind='general.active' DO NOTHING`;
  });
  return readCampaignRequest(ctx, input.worldId, input.requestId);
}

export async function readNationUnits(ctx: ActorContext, worldId: string) {
  return withPersonnel(ctx, worldId, async (tx) => {
    if (
      await tx.sanction.findFirst({
        where: { userId: ctx.user.id, worldId, ...activeSanctionWhere(ctx.now) },
        select: { id: true },
      })
    )
      throw new TRPCError({ code: 'FORBIDDEN', message: '이 월드의 이용이 제한됐습니다.' });
    const actor = await requireGeneral(tx, worldId, ctx.user.id);
    if (actor.nationId === null || actor.removedAt !== null)
      throw new TRPCError({ code: 'FORBIDDEN', message: '국가에 소속된 장수만 이용할 수 있습니다.' });
    const view = await readView(tx, worldId);
    return view.campaign!.units.flatMap((unit) => {
      const owner = view.generals[unit.ownerId]!,
        commander = view.generals[unit.commanderId]!;
      if (owner.nationId !== actor.nationId || commander.nationId !== actor.nationId) return [];
      return [
        {
          id: unit.id,
          crewType: unit.crewType,
          troops: unit.troops,
          train: unit.train,
          atmos: unit.atmos,
          ownerId: owner.id,
          ownerName: owner.name,
          ownerCityKey: owner.cityKey,
          commanderId: commander.id,
          commanderName: commander.name,
          commanderCityKey: commander.cityKey,
          supply: unit.supply !== undefined,
        },
      ];
    });
  });
}

export async function readCampaignBoard(ctx: ActorContext, worldId: string) {
  const started = performance.now();
  return ctx.db.$transaction(
    async (tx) => {
      await requirePersonnelSession(tx, identity(ctx, started));
      const world = await requireWorld(tx, worldId);
      const initial = ready(world);
      const actor = await requireGeneral(tx, worldId, ctx.user.id);
      const view = await readView(tx, worldId),
        campaign = view.campaign!;
      const year = world.startYear + Math.floor(world.clockTick / (12 * TICKS_PER_MONTH));
      const ids = [actor.id];
      for (let index = 0; index < ids.length; index++)
        ids.push(...campaign.links.filter((link) => link.masterId === ids[index]).map((link) => link.personId));
      const offers = campaign.offers.filter((offer) => offer.personId === actor.id || offer.masterId === actor.id);
      const links = campaign.links.filter((link) => ids.includes(link.masterId) || link.personId === actor.id);
      const visible = new Set([
        ...ids,
        ...links.map((link) => link.masterId),
        ...offers.flatMap((offer) => [offer.masterId, offer.personId]),
      ]);
      const candidates =
        actor.nationId === null
          ? []
          : Object.values(view.generals).filter(
              (general) =>
                general.removedAt === undefined &&
                general.id !== actor.id &&
                general.cityKey === actor.cityKey &&
                general.officerLevel !== 12 &&
                general.activeFromYear <= year &&
                (general.nationId === null || general.nationId === actor.nationId) &&
                !campaign.links.some((link) => link.personId === general.id),
            );
      for (const general of candidates) visible.add(general.id);
      const people = campaignPeople(view, campaign);
      // 지휘 병력은 나와 내 휘하의 것만 보인다.
      const mine = new Set([
        actor.id,
        ...campaign.links.filter((link) => link.masterId === actor.id).map((link) => link.personId),
      ]);
      const commandedBy = (id: number) =>
        campaign.units.filter((unit) => unit.commanderId === id).reduce((sum, unit) => sum + unit.troops, 0);
      const person = (id: number) => {
        const general = view.generals[id]!,
          stats = generalStats(general);
        return {
          id,
          name: general.name,
          portraitId: general.portraitId,
          isHuman: general.userId !== null,
          nationId: general.nationId,
          cityKey: general.cityKey,
          ...stats,
          renownCost: retinuePersonCost(people.find((row) => row.id === id)!.stats),
          commanded: mine.has(id) ? commandedBy(id) : null,
        };
      };
      return {
        revision: campaign.revision,
        status: world.status,
        actorId: actor.id,
        resources: { gold: actor.gold, rice: actor.rice },
        cityKey: actor.cityKey,
        renownCapacity: INITIAL_RENOWN_CAPACITY,
        armyTypes: initial.unitSet.crewTypes
          .filter((type) => campaignArmyTypes(initial).includes(type.id))
          .map(({ id, name }) => ({ id, name })),
        ...recruitmentAvailability(initial.unitSet, view, { generalId: actor.id, tick: world.clockTick }),
        renownUsed: links
          .filter((link) => link.masterId === actor.id)
          .reduce(
            (sum, link) => sum + retinuePersonCost(people.find((person) => person.id === link.personId)!.stats),
            0,
          ),
        npcPledge: {
          cost: 500,
          chance: pledgeChance(view.generals[actor.id]!),
          month: Math.floor(world.clockTick / TICKS_PER_MONTH),
          attempts: campaign.attempts.filter((attempt) => attempt.masterId === actor.id),
        },
        people: [...visible].sort((a, b) => a - b).map(person),
        candidates: candidates.map((general) => general.id),
        staffOffices: staffOfficeBoard(view, actor.id),
        links,
        offers,
        units: campaign.units
          .filter((unit) => unit.ownerId === actor.id)
          .map((unit) => ({
            ...unit,
            supply: unit.supply
              ? {
                  feature: unit.supply.feature,
                  unit: unit.supply.unit,
                  loaded: unit.supply.loaded,
                  remaining: unit.supply.remaining,
                }
              : null,
            cityKey: view.generals[unit.commanderId]!.cityKey,
          })),
        commanders: [
          actor.id,
          ...campaign.links
            .filter(
              (link) =>
                link.masterId === actor.id &&
                link.relation === 'LIEUTENANT' &&
                view.generals[link.personId]!.userId === null,
            )
            .map((link) => link.personId),
        ]
          .filter((id) => view.generals[id]!.cityKey === actor.cityKey && view.generals[id]!.activeFromYear <= year)
          .map((id) => ({
            id,
            capacity: commandLeadership(view.generals[id]!) * 100,
            commanded: commandedBy(id),
          })),
      };
    },
    { ...readTransactionOptions },
  );
}
