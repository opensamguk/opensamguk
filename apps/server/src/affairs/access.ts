import { isDeepStrictEqual } from 'node:util';
import { TRPCError } from '@trpc/server';
import { lastAppliedInput, type Prisma } from '@opensamguk/db';
import {
  AFFAIR_KINDS,
  CANDIDATE_RULES,
  beforeStart,
  candidateTraits,
  candidateWindow,
  decideAffair,
  EQUIPMENT_SLOTS,
  generalCandidates,
  heldItem,
  INVASION_KIND,
  invasionDenied,
  LEAVE_ORIGIN_KINDS,
  leaveDenied,
  leaveOriginDenied,
  OWNER_CHECK_POINTS,
  proficiencyByArmType,
  statRulesSchema,
  TICKS_PER_MONTH,
  UNIQUE_LOTTERY,
  unitSetSchema,
  type ReplayState,
  type WorldState,
} from '@opensamguk/rules';
import {
  SIMPLE_AFFAIRS,
  type AffairBoard,
  type AffairRequestState,
  type CandidateBoard,
  type ContestAllowed,
  type ContestDisabled,
  type SimpleAffair,
} from '@opensamguk/shared';
import { z } from 'zod';
import { activeSanctionWhere } from '../auth/sanction';
import { timeOf } from '../contest/access';
import type { Context } from '../context';
import { readView, requireGeneral, requireWorld } from '../game/queries';
import { heritageBalance } from '../heritage/pgStore';
import { readTransactionOptions } from '../readTransaction';

type Ctx = Pick<Context, 'db' | 'now' | 'sessionId'> & { user: { id: string } };
type Tx = Prisma.TransactionClient;
type World = Prisma.WorldGetPayload<Record<string, never>>;

const KINDS: readonly string[] = [...Object.values(AFFAIR_KINDS), INVASION_KIND];
const DISABLED = '이 월드에서는 쓸 수 없습니다.';
/** 월드를 열기 전에도 받는 요청이다. */
const EARLY: readonly string[] = [
  AFFAIR_KINDS.leave,
  AFFAIR_KINDS.uprise,
  AFFAIR_KINDS.vacation,
  AFFAIR_KINDS.portrait,
];
/** 활동으로 치지 않는 요청이다. 휴가는 활동하면 끝난다. */
const QUIET: readonly string[] = [AFFAIR_KINDS.leave, AFFAIR_KINDS.vacation, AFFAIR_KINDS.portrait, INVASION_KIND];
const requestIdOf = (key: string) => key.slice(key.indexOf(':') + 1);
const settlingOf = (world: Pick<World, 'clockTick' | 'monthlyTick'>) =>
  world.clockTick >= world.monthlyTick + TICKS_PER_MONTH;
const no = (code: string, reason: string): ContestAllowed => ({ ok: false, code, reason });

export async function isSanctioned(tx: Tx, ctx: Pick<Ctx, 'now' | 'user'>, worldId: string): Promise<boolean> {
  const where = { userId: ctx.user.id, AND: [{ OR: [{ worldId: null }, { worldId }] }, activeSanctionWhere(ctx.now)] };
  return (await tx.sanction.findFirst({ where, select: { id: true } })) !== null;
}
/** 잠금을 기다리는 동안 로그아웃하거나 정지된 계정의 요청은 받지 않는다. */
export async function requireSession(tx: Tx, ctx: Ctx): Promise<void> {
  const session = await tx.session.findFirst({
    where: {
      id: ctx.sessionId ?? '',
      userId: ctx.user.id,
      expiresAt: { gt: new Date(ctx.now) },
      user: { status: 'ACTIVE' },
    },
    select: { id: true },
  });
  if (!session) throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
}

const won = (gold: number) => `금 ${gold.toLocaleString('ko-KR')}을 받았습니다.`;
/** 결과 가운데 화면에 바로 알릴 말이다. */
function appliedText(kind: string, result: unknown): string | null {
  if (kind === AFFAIR_KINDS.checkOwner)
    return `그 장수의 주인은 ${z.object({ ownerName: z.string() }).parse(result).ownerName}입니다.`;
  if (kind === AFFAIR_KINDS.vote) return `투표했습니다. ${won(z.object({ gold: z.number() }).parse(result).gold)}`;
  return null;
}
type StoredRequest = Prisma.InputEventGetPayload<Record<string, never>>;
export function requestState(event: StoredRequest): AffairRequestState {
  const head = { requestId: requestIdOf(event.idempotencyKey), kind: event.kind };
  if (event.status === 'PENDING') return { status: 'pending', ...head };
  if (event.status === 'APPLIED') return { status: 'applied', ...head, text: appliedText(event.kind, event.result) };
  const { code, message } = z.object({ code: z.string(), message: z.string() }).parse(event.result);
  return { status: 'rejected', ...head, code, reason: message };
}

export async function readAffairRequest(ctx: Ctx, worldId: string, requestId: string): Promise<AffairRequestState> {
  const event = await ctx.db.inputEvent.findFirst({
    where: { worldId, userId: ctx.user.id, idempotencyKey: { in: KINDS.map((kind) => `${kind}:${requestId}`) } },
  });
  if (event) return requestState(event);
  // 끝난 월드의 투표는 엔진을 거치지 않아 표에만 남는다.
  const ballot = await ctx.db.surveyBallot.findFirst({
    where: { userId: ctx.user.id, requestId, survey: { worldId } },
    select: { surveyId: true },
  });
  if (ballot) return { status: 'applied', requestId, kind: AFFAIR_KINDS.vote, text: null };
  throw new TRPCError({ code: 'NOT_FOUND', message: '보낸 요청이 없습니다.' });
}

/** 요청을 기록만 한다. 규칙 판정과 상태 변경은 엔진이 한다. 같은 requestId를 다시 보내면 앞선 기록을 돌려준다. */
export function submitAffair(
  ctx: Ctx,
  input: { worldId: string; requestId: string; expectedGeneralId: number },
  kind: string,
  payload: Prisma.InputJsonObject,
): Promise<AffairRequestState> {
  const fail = (code: TRPCError['code'], message: string): never => {
    throw new TRPCError({ code, message });
  };
  const { worldId, requestId, expectedGeneralId } = input;
  const userId = ctx.user.id;
  return ctx.db.$transaction(async (tx) => {
    const world = await requireWorld(tx, worldId, true);
    await requireSession(tx, ctx);
    if (world.eventState === null) return fail('PRECONDITION_FAILED', DISABLED);
    if (await isSanctioned(tx, ctx, worldId)) return fail('FORBIDDEN', '이 월드의 이용이 제한됐습니다.');
    const actor = await requireGeneral(tx, worldId, userId);
    if (actor.id !== expectedGeneralId) return fail('CONFLICT', '맡은 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.');
    const idempotencyKey = `${kind}:${requestId}`;
    const previous = await tx.inputEvent.findUnique({
      where: { worldId_userId_idempotencyKey: { worldId, userId, idempotencyKey } },
    });
    if (previous) {
      if (previous.generalId !== expectedGeneralId || !isDeepStrictEqual(previous.payload, payload))
        return fail('CONFLICT', '이미 다른 내용으로 보낸 요청입니다.');
      return requestState(previous);
    }
    const open =
      kind === INVASION_KIND
        ? world.status === 'ENDED'
        : world.status === 'RUNNING' || (world.status === 'PREOPEN' && EARLY.includes(kind));
    if (!open)
      return fail(
        'PRECONDITION_FAILED',
        kind === INVASION_KIND ? '천하를 통일한 뒤에 부를 수 있습니다.' : '실행 중인 월드가 아닙니다.',
      );
    if (world.status === 'RUNNING' && settlingOf(world))
      return fail('CONFLICT', '지금 월 정산 중입니다. 끝나면 다시 보내세요.');
    const waiting = await tx.inputEvent.findFirst({
      where: { worldId, userId, kind, status: 'PENDING' },
      select: { id: true },
    });
    if (waiting) return fail('CONFLICT', '앞서 보낸 요청이 아직 진행 중입니다.');
    const event = await tx.inputEvent.create({
      data: { worldId, userId, generalId: expectedGeneralId, kind, idempotencyKey, payload, status: 'PENDING' },
    });
    if (!QUIET.includes(kind))
      await tx.$executeRaw`INSERT INTO "InputEvent" ("worldId","userId","generalId",kind,"idempotencyKey",payload,status)
      VALUES (${worldId},${userId},${expectedGeneralId},'general.active',${`general.active:${idempotencyKey}`},'{}'::jsonb,'PENDING')
      ON CONFLICT ("worldId","generalId") WHERE status='PENDING' AND kind='general.active' DO NOTHING`;
    return requestState(event);
  });
}

/** 서버의 사전 확인에 쓴다. 규칙 함수가 읽는 칸만 채운다. */
const previewState = (world: World, state: WorldState) =>
  ({
    state,
    monthlyTick: world.monthlyTick,
    lineageResources: { statRules: statRulesSchema.parse({ stat: world.statRules }).stat },
  }) as unknown as ReplayState;

export function readAffairs(ctx: Ctx, worldId: string): Promise<AffairBoard | ContestDisabled> {
  return ctx.db.$transaction(
    async (tx) => {
      const world = await requireWorld(tx, worldId);
      if (world.eventState === null) return { enabled: false as const, worldId, reason: DISABLED };
      const state = (await readView(tx, worldId)) as WorldState;
      const events = state.events!;
      const userId = ctx.user.id;
      const me = Object.values(state.generals).find((row) => row.userId === userId && row.removedAt === undefined);
      const settling = world.status === 'RUNNING' && settlingOf(world);
      const early = beforeStart(world.monthlyTick);
      const blocked = !me
        ? no('NO_GENERAL', '이 월드에 장수가 없습니다.')
        : (await isSanctioned(tx, ctx, worldId))
          ? no('ACTOR_SANCTIONED', '이 월드의 이용이 제한됐습니다.')
          : settling
            ? no('SETTLING', '지금 월 정산 중입니다. 잠시 뒤에 다시 해 주세요.')
            : null;
      const closed = (kind: string) =>
        world.status === 'RUNNING' || (world.status === 'PREOPEN' && EARLY.includes(kind))
          ? null
          : no('WORLD_CLOSED', '실행 중인 월드가 아닙니다.');
      const points = await heritageBalance(tx, userId);
      const context = { tick: world.clockTick, unitSet: unitSetSchema.parse(world.unitSet) };
      const made = me ? await lastAppliedInput(tx, worldId, me.id, LEAVE_ORIGIN_KINDS) : null;
      const allow = (name: SimpleAffair): ContestAllowed => {
        const kind = AFFAIR_KINDS[name];
        const stop = blocked ?? closed(kind);
        if (stop) return stop;
        if (name === 'leave') {
          const denied = leaveDenied(world.monthlyTick, me!.nationId) ?? leaveOriginDenied(made, world.clockTick);
          return denied === null ? { ok: true } : no('BAD_STATE', denied);
        }
        if (name === 'buyUnique' && points < UNIQUE_LOTTERY.buyPoints)
          return no('NO_POINTS', '유산 포인트가 충분하지 않습니다.');
        const outcome = decideAffair(previewState(world, state), me!.id, kind, {}, context);
        return outcome.ok ? { ok: true } : no(outcome.code, outcome.message);
      };
      const pending = await tx.inputEvent.findMany({
        where: { worldId, userId, status: 'PENDING', kind: { in: [...KINDS] } },
        orderBy: { id: 'asc' },
        select: { kind: true, idempotencyKey: true },
      });
      const from = me ? events.repicks[me.id] : undefined;
      const ended =
        world.status === 'ENDED'
          ? await tx.worldResult.findUnique({ where: { worldId }, select: { winnerNationId: true } })
          : null;
      const denied = me ? invasionDenied(state, ended?.winnerNationId ?? null, me.id) : null;
      return {
        enabled: true as const,
        worldId,
        status: world.status,
        now: timeOf(world, world.clockTick),
        settling,
        me: me ? { generalId: me.id, name: me.name, nationId: me.nationId, gold: me.gold, rice: me.rice } : null,
        pending: pending.map((row) => ({ requestId: requestIdOf(row.idempotencyKey), kind: row.kind })),
        points,
        costs: { buyUnique: UNIQUE_LOTTERY.buyPoints, checkOwner: OWNER_CHECK_POINTS },
        items: me
          ? EQUIPMENT_SLOTS.flatMap((slot) => {
              const item = heldItem(state, me.id, slot);
              return item ? [{ slot, key: item.key, name: item.name, unique: item.unique }] : [];
            })
          : [],
        allowed: Object.fromEntries(SIMPLE_AFFAIRS.map((name) => [name, allow(name)])) as AffairBoard['allowed'],
        portrait: {
          current: me?.portraitId ?? null,
          own: (await tx.accountPortrait.findUnique({ where: { userId }, select: { id: true } }))?.id ?? null,
        },
        uniqueOrdered: me !== undefined && events.uniqueOrders.some((row) => row.generalId === me.id),
        vacationing: me !== undefined && (await onVacation(tx, worldId, me.id, events.vacations[me.id])),
        early,
        repick:
          from === undefined
            ? null
            : {
                from: timeOf(world, from),
                allowed:
                  blocked ??
                  closed(AFFAIR_KINDS.repick) ??
                  (world.clockTick < from ? no('TOO_EARLY', '아직 다시 고를 수 없습니다.') : { ok: true as const }),
              },
        people: Object.values(state.generals)
          .filter((row) => row.userId !== null && row.id !== me?.id && row.removedAt === undefined)
          .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id - b.id)
          .map((row) => {
            const nation = row.nationId === null ? undefined : state.nations[row.nationId];
            return {
              id: row.id,
              name: row.name,
              nation: nation ? { id: nation.id, name: nation.name, color: nation.color } : null,
            };
          }),
        invasion: {
          allowed: blocked ?? (denied === null ? { ok: true as const } : no('BAD_STATE', denied)),
          current: events.invasion
            ? {
                level: events.invasion.level,
                started: timeOf(world, events.invasion.startedTick),
                won: events.invasion.won,
              }
            : null,
        },
      };
    },
    { ...readTransactionOptions },
  );
}
/** 휴가를 낸 뒤 활동하지 않았는지 본다. */
async function onVacation(tx: Tx, worldId: string, generalId: number, since: number | undefined): Promise<boolean> {
  if (since === undefined) return false;
  const row = await tx.general.findUniqueOrThrow({
    where: { worldId_id: { worldId, id: generalId } },
    select: { lastActiveTick: true },
  });
  return (row.lastActiveTick ?? 0) <= since;
}

/** 지금 고를 수 있는 장수 후보다. 계정과 기간마다 다르고 두 턴마다 바뀐다. */
export function readCandidates(ctx: Ctx, worldId: string): Promise<CandidateBoard | ContestDisabled> {
  return ctx.db.$transaction(
    async (tx) => {
      const world = await requireWorld(tx, worldId);
      if (world.eventState === null || world.lineageState === null)
        return { enabled: false as const, worldId, reason: DISABLED };
      const state = await readView(tx, worldId);
      const { armTypes } = unitSetSchema.parse(world.unitSet);
      const window = candidateWindow(world.clockTick);
      const mine = Object.values(state.generals).find((row) => row.userId === ctx.user.id)?.id;
      const names = new Set(
        Object.values(state.generals)
          .filter((row) => row.id !== mine)
          .map((row) => row.name),
      );
      const rules = statRulesSchema.parse({ stat: world.statRules }).stat;
      return {
        enabled: true as const,
        worldId,
        window,
        changes: timeOf(world, (window + 1) * CANDIDATE_RULES.validTurns * TICKS_PER_MONTH),
        rows: generalCandidates(state, rules, ctx.user.id, window).map((row) => ({
          index: row.index,
          name: row.name,
          sex: row.sex,
          stats: row.stats,
          specialty: row.specialty,
          proficiency: proficiencyByArmType(armTypes, candidateTraits(row).proficiency)
            .slice(0, row.proficiency.length)
            .map(({ name, value, grade }) => ({ name, value, grade })),
          taken: names.has(row.name),
        })),
      };
    },
    { ...readTransactionOptions },
  );
}
