import { isDeepStrictEqual } from 'node:util';
import { TRPCError } from '@trpc/server';
import type { Prisma } from '@opensamguk/db';
import {
  CONTEST_ADMIN_KINDS,
  contestPayloadSchemas,
  contestRejectionSchema,
  contestResultSchema,
  decideContestInput,
  heritageCost,
  isContestInputKind,
  TICKS_PER_MONTH,
  toGameDate,
  type ContestCheck,
  type ContestInputKindKey,
  type ContestPayload,
  type WorldView,
} from '@opensamguk/rules';
import type {
  ContestAllowed,
  ContestBase,
  ContestDisabled,
  ContestPending,
  ContestRequestState,
  ContestTime,
} from '@opensamguk/shared';
import { activeSanctionWhere } from '../auth/sanction';
import type { Context } from '../context';
import { readView } from '../game/queries';
import { heritageBalance } from '../heritage/pgStore';
import { nextTurnAt } from '../queries';

type Ctx = Pick<Context, 'db' | 'now' | 'sessionId'> & { user: { id: string } };
type Tx = Prisma.TransactionClient;
type World = Prisma.WorldGetPayload<Record<string, never>>;
type Contest = NonNullable<WorldView['contest']>;
export type ContestSnapshot = {
  tx: Tx;
  world: World;
  state: WorldView;
  contest: Contest;
  userId: string;
  me: number | null;
  /** 화면이 버튼을 막을 까닭이다. 장수, 제재, 월드 상태를 먼저 보고 규칙을 부른다. */
  allow(check: (generalId: number, tick: number) => ContestCheck): ContestAllowed;
  /** 장수가 없어도 되는 관리자 버튼에 쓴다. */
  allowAdmin(check: () => ContestCheck): ContestAllowed;
  base: ContestBase;
};

const DISABLED = '이 월드에서 켜지 않은 기능입니다.';
const settlingOf = (world: Pick<World, 'clockTick' | 'monthlyTick'>) =>
  world.clockTick >= world.monthlyTick + TICKS_PER_MONTH;

export type TimeWorld = Pick<World, 'startYear' | 'clockTick'> & Parameters<typeof nextTurnAt>[0];
/** 앞으로 올 때만 실제 시각을 붙인다. 지난 때는 월드가 멈춘 적이 있으면 거꾸로 셈할 수 없다. */
export const timeOf = (world: TimeWorld, tick: number): ContestTime => ({
  tick,
  ...toGameDate(world.startYear, tick),
  at: tick >= world.clockTick ? nextTurnAt(world, tick) : null,
});

async function sanctionedIn(tx: Tx, ctx: Ctx, worldId: string) {
  return (
    (await tx.sanction.findFirst({
      where: {
        userId: ctx.user.id,
        AND: [{ OR: [{ worldId: null }, { worldId }] }, activeSanctionWhere(ctx.now)],
      },
      select: { id: true },
    })) !== null
  );
}

const targetOf = (kind: ContestInputKindKey, payload: unknown): number | null => {
  switch (kind) {
    case 'tournament.join':
    case 'tournament.bet':
    case 'tournament.cancel':
      return contestPayloadSchemas[kind].parse(payload).seq;
    case 'betting.place':
      return contestPayloadSchemas[kind].parse(payload).bettingId;
    case 'auction.bid':
      return contestPayloadSchemas[kind].parse(payload).auctionId;
    default:
      return null;
  }
};
const requestIdOf = (key: string) => key.slice(key.indexOf(':') + 1);

async function pendingOf(
  tx: Tx,
  ctx: Ctx,
  worldId: string,
  kinds: readonly ContestInputKindKey[],
): Promise<ContestPending[]> {
  const rows = await tx.inputEvent.findMany({
    where: { worldId, userId: ctx.user.id, status: 'PENDING', kind: { in: [...kinds] } },
    orderBy: { id: 'asc' },
    select: { kind: true, idempotencyKey: true, payload: true },
  });
  return rows.map((row) => {
    const kind = row.kind as ContestInputKindKey;
    return { requestId: requestIdOf(row.idempotencyKey), kind, targetId: targetOf(kind, row.payload) };
  });
}

/** 한 시점의 월드를 읽는다. 기능이 생기기 전 월드는 enabled가 false인 답을 돌려준다. */
export function readContest<T>(
  ctx: Ctx,
  worldId: string,
  kinds: readonly ContestInputKindKey[],
  read: (snapshot: ContestSnapshot) => Promise<T>,
): Promise<T | ContestDisabled> {
  return ctx.db.$transaction(
    async (tx) => {
      const world = await tx.world.findUnique({ where: { id: worldId } });
      if (!world) throw new TRPCError({ code: 'NOT_FOUND', message: '월드가 없습니다.' });
      if (world.contestState === null) return { enabled: false as const, worldId, reason: DISABLED };
      const state = await readView(tx, worldId);
      const contest = state.contest;
      if (!contest) throw new Error('토너먼트와 경매의 조회 상태가 없습니다.');
      const general = Object.values(state.generals).find((row) => row.userId === ctx.user.id);
      const sanctioned = await sanctionedIn(tx, ctx, worldId);
      const settling = settlingOf(world);
      const no = (code: string, reason: string): ContestAllowed => ({ ok: false, code, reason });
      const allowAdmin = (check: () => ContestCheck): ContestAllowed => {
        if (sanctioned) return no('ACTOR_SANCTIONED', '이 월드의 이용이 제한됐습니다.');
        if (world.status !== 'RUNNING') return no('WORLD_CLOSED', '실행 중인 월드가 아닙니다.');
        if (settling) return no('SETTLING', '지금 월 정산 중입니다. 잠시 뒤에 다시 해 주세요.');
        const result = check();
        return result.ok ? result : no(result.code, result.message);
      };
      return read({
        tx,
        world,
        state,
        contest,
        userId: ctx.user.id,
        me: general?.id ?? null,
        allow: (check) =>
          general
            ? allowAdmin(() => check(general.id, world.clockTick))
            : no('NO_GENERAL', '이 월드에 장수가 없습니다.'),
        allowAdmin,
        base: {
          enabled: true,
          worldId,
          status: world.status,
          now: timeOf(world, world.clockTick),
          settling,
          me: general
            ? {
                generalId: general.id,
                name: general.name,
                nationId: general.nationId,
                gold: general.gold,
                rice: general.rice,
              }
            : null,
          pending: await pendingOf(tx, ctx, worldId, kinds),
        },
      });
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

/** 끝난 기록만 읽을 때 쓴다. 장수와 도시를 모두 읽지 않는다. */
export function readContestRecords<T>(
  ctx: Ctx,
  worldId: string,
  read: (tx: Tx, world: World) => Promise<T>,
): Promise<T> {
  return ctx.db.$transaction(
    async (tx) => {
      const world = await tx.world.findUnique({ where: { id: worldId } });
      if (!world) throw new TRPCError({ code: 'NOT_FOUND', message: '월드가 없습니다.' });
      return read(tx, world);
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

type StoredRequest = Prisma.InputEventGetPayload<Record<string, never>>;
function requestState(event: StoredRequest): ContestRequestState {
  if (!isContestInputKind(event.kind)) throw new Error('토너먼트, 베팅, 경매 요청의 종류가 다릅니다.');
  const head = { requestId: requestIdOf(event.idempotencyKey), kind: event.kind };
  if (event.status === 'PENDING') return { status: 'pending', ...head };
  if (event.status === 'APPLIED') return { status: 'applied', ...head, ...contestResultSchema.parse(event.result) };
  const { code, message } = contestRejectionSchema.parse(event.result);
  return { status: 'rejected', ...head, code, reason: message };
}

export async function readContestRequest(
  ctx: Ctx,
  worldId: string,
  requestId: string,
  kinds: readonly ContestInputKindKey[],
): Promise<ContestRequestState> {
  const event = await ctx.db.inputEvent.findFirst({
    where: { worldId, userId: ctx.user.id, idempotencyKey: { in: kinds.map((kind) => `${kind}:${requestId}`) } },
  });
  if (!event) throw new TRPCError({ code: 'NOT_FOUND', message: '보낸 요청이 없습니다.' });
  return requestState(event);
}

const TRPC_CODES: Record<string, 'BAD_REQUEST' | 'NOT_FOUND' | 'FORBIDDEN' | 'PRECONDITION_FAILED'> = {
  FEATURE_DISABLED: 'PRECONDITION_FAILED',
  WORLD_CLOSED: 'PRECONDITION_FAILED',
  TOO_EARLY: 'PRECONDITION_FAILED',
  NO_GENERAL: 'NOT_FOUND',
  NO_BETTING: 'NOT_FOUND',
  NO_AUCTION: 'NOT_FOUND',
  NO_TOURNAMENT: 'NOT_FOUND',
  NO_AUTHORITY: 'FORBIDDEN',
  OWN_AUCTION: 'FORBIDDEN',
  BAD_INPUT: 'BAD_REQUEST',
  BAD_TARGET: 'BAD_REQUEST',
  BAD_SELECTION: 'BAD_REQUEST',
  BAD_AMOUNT: 'BAD_REQUEST',
  STAKE_TOO_LOW: 'BAD_REQUEST',
  BID_OVER_FINISH: 'BAD_REQUEST',
};

/**
 * 요청을 기록만 한다. 금, 쌀, 유산 포인트는 엔진이 처리할 때 움직인다. 같은 requestId를 다시 보내면 앞선 기록을
 * 돌려준다. 관리자 종류는 장수 없이 보내며 부르는 라우터가 권한을 먼저 본다.
 */
export function submitContestInput<K extends ContestInputKindKey>(
  ctx: Ctx,
  input: { worldId: string; requestId: string; expectedGeneralId?: number },
  kind: K,
  payload: ContestPayload<K>,
): Promise<ContestRequestState> {
  const fail = (code: TRPCError['code'], message: string): never => {
    throw new TRPCError({ code, message });
  };
  const { worldId, requestId } = input;
  const admin = CONTEST_ADMIN_KINDS.includes(kind);
  const expectedId = input.expectedGeneralId ?? null;
  if (admin !== (expectedId === null)) throw new Error('장수가 필요한 요청인지와 보낸 장수 값이 맞지 않습니다.');
  const userId = ctx.user.id;
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR UPDATE`;
    const world = await tx.world.findUnique({ where: { id: worldId } });
    if (!world) return fail('NOT_FOUND', '월드가 없습니다.');
    // 잠금을 기다리는 동안 로그아웃하거나 정지된 계정의 요청은 받지 않는다.
    const session = await tx.session.findFirst({
      where: { id: ctx.sessionId ?? '', userId, expiresAt: { gt: new Date(ctx.now) }, user: { status: 'ACTIVE' } },
      select: { user: { select: { role: true } } },
    });
    if (!session) return fail('UNAUTHORIZED', '로그인이 필요합니다.');
    if (admin && session.user.role !== 'ADMIN') return fail('FORBIDDEN', '관리자 권한이 필요합니다.');
    if (world.contestState === null) return fail('PRECONDITION_FAILED', DISABLED);
    if (await sanctionedIn(tx, ctx, worldId)) return fail('FORBIDDEN', '이 월드의 이용이 제한됐습니다.');
    const idempotencyKey = `${kind}:${requestId}`;
    const previous = await tx.inputEvent.findUnique({
      where: { worldId_userId_idempotencyKey: { worldId, userId, idempotencyKey } },
    });
    if (previous) {
      if (previous.generalId !== expectedId || !isDeepStrictEqual(previous.payload, payload))
        return fail('CONFLICT', '이미 다른 내용으로 보낸 요청입니다.');
      return requestState(previous);
    }
    if (world.status !== 'RUNNING') return fail('PRECONDITION_FAILED', '실행 중인 월드가 아닙니다.');
    if (settlingOf(world)) return fail('CONFLICT', '지금 월 정산 중입니다. 끝나면 다시 보내세요.');
    const state = await readView(tx, worldId);
    if (!admin) {
      const actor = Object.values(state.generals).find((row) => row.userId === userId);
      if (!actor) return fail('NOT_FOUND', '이 월드에 장수가 없습니다.');
      if (actor.id !== expectedId) return fail('CONFLICT', '맡은 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.');
    }
    const target = targetOf(kind, payload);
    if ((await pendingOf(tx, ctx, worldId, [kind])).some((row) => row.targetId === target))
      return fail('CONFLICT', '앞서 보낸 요청이 아직 진행 중입니다.');
    const outcome = decideContestInput(state, expectedId, kind, payload, world.clockTick);
    if (!outcome.ok) return fail(TRPC_CODES[outcome.code] ?? 'CONFLICT', outcome.message);
    const cost = heritageCost(outcome.effects);
    if (cost > 0 && (await heritageBalance(tx, userId)) < cost)
      return fail('CONFLICT', '유산 포인트가 충분하지 않습니다.');
    const event = await tx.inputEvent.create({
      data: {
        worldId,
        userId,
        generalId: expectedId,
        kind,
        idempotencyKey,
        payload: payload as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    });
    if (expectedId !== null)
      await tx.$executeRaw`INSERT INTO "InputEvent" ("worldId","userId","generalId",kind,"idempotencyKey",payload,status)
      VALUES (${worldId},${userId},${expectedId},'general.active',${`general.active:${idempotencyKey}`},'{}'::jsonb,'PENDING')
      ON CONFLICT ("worldId","generalId") WHERE status='PENDING' AND kind='general.active' DO NOTHING`;
    return requestState(event);
  });
}
