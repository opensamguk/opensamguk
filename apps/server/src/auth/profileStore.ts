import { TRPCError } from '@trpc/server';
import type { Prisma } from '@opensamguk/db';
import { z } from 'zod';
import { requireCurrentAdmin } from '../admin/access';
import type { Context } from '../context';
import { entityKey } from '../queries';

// 계정의 별명과 초상(INT-32). 별명은 장수의 주인을 확인할 때만 보인다. 메일 주소는 어디에도 보이지 않는다.
type Ctx = Context & { user: { id: string } };
const expired = () => new TRPCError({ code: 'UNAUTHORIZED', message: '지금 로그인한 계정이 맞는지 봐 주세요.' });
const RESERVED = /관리자|운영자|운영진|별명없는|admin/i;

export const nicknameInput = z.strictObject({
  expectedUserId: z.uuid(),
  nickname: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z가-힣]{2,12}$/, '별명은 한글, 영문, 숫자 2~12글자로 정하세요.'),
});
export const portraitRemoveInput = z.strictObject({ expectedUserId: z.uuid() });

function limit(ctx: Ctx, namespace: string, max: number, windowMs: number) {
  const decision = ctx.rateLimiter.consume([{ namespace, key: ctx.user.id, limit: max, windowMs }]);
  if (decision.allowed) return;
  ctx.reply.header('Retry-After', String(decision.retryAfterSeconds));
  throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '잠시 뒤 다시 요청하세요.' });
}

/** 활성 계정의 행을 잠근다. 제재나 탈퇴와 겹쳐도 하나씩 처리한다. */
export async function lockActiveUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id=${userId} AND status='ACTIVE' FOR UPDATE`;
  if (!rows.length) throw expired();
}

export async function setNickname(ctx: Ctx, input: z.infer<typeof nicknameInput>): Promise<{ nickname: string }> {
  if (ctx.user.id !== input.expectedUserId) throw expired();
  const { nickname } = input;
  if (RESERVED.test(nickname)) throw new TRPCError({ code: 'BAD_REQUEST', message: '쓸 수 없는 별명입니다.' });
  limit(ctx, 'account.nickname.user', 10, 3_600_000);
  const taken = () => new TRPCError({ code: 'CONFLICT', message: '이미 쓰는 별명입니다.' });
  try {
    return await ctx.db.$transaction(async (tx) => {
      await lockActiveUser(tx, ctx.user.id);
      // 대소문자만 다른 별명까지 유일 색인이 막는다. 두 사람이 같은 때에 정해도 한 사람만 갖는다.
      await tx.user.update({ where: { id: ctx.user.id }, data: { nickname } });
      return { nickname };
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') throw taken();
    throw error;
  }
}

/** 막힌 계정이면 까닭과 함께 거절한다. */
export async function requirePortraitAllowed(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const block = await tx.portraitBlock.findUnique({ where: { userId }, select: { reason: true } });
  if (block)
    throw new TRPCError({ code: 'FORBIDDEN', message: `관리자가 그림 올리기를 막았습니다. 사유: ${block.reason}` });
}

/** 초상을 지운다. 그 초상을 쓰던 장수는 기본 얼굴로 보인다. */
export async function removePortrait(ctx: Ctx, input: z.infer<typeof portraitRemoveInput>): Promise<{ ok: true }> {
  if (ctx.user.id !== input.expectedUserId) throw expired();
  limit(ctx, 'account.portrait.user', 10, 60_000);
  await ctx.db.$transaction(async (tx) => {
    await lockActiveUser(tx, ctx.user.id);
    await tx.accountPortrait.deleteMany({ where: { userId: ctx.user.id } });
  });
  return { ok: true };
}

// ---------------------------------------------------------------- 관리자

const PAGE = 24;
export const adminPortraitListInput = z.strictObject({
  /** 올린 그림 목록의 앞쪽 응답에서 받은 next다. 게시판 그림만 올린 계정은 portraitId가 null이다. */
  before: z.strictObject({ portraitId: entityKey.nullable(), userId: z.uuid() }).nullable(),
  blocked: z.boolean(),
  /** 막은 계정 목록의 앞쪽 응답에서 받은 nextBlocked다. */
  blockedBefore: z.strictObject({ at: z.iso.datetime(), userId: z.uuid() }).nullable(),
});
const portraitTarget = z.strictObject({
  expectedUserId: z.uuid(),
  userId: z.uuid(),
  reason: z.string().trim().min(1).max(200),
});
/** 관리자가 화면에서 본 초상이다. 같은 계정이 새로 올리면 revision이 오르고, 지웠다 올리면 id가 바뀐다. */
const seenPortrait = z.strictObject({ id: entityKey, revision: entityKey });
/** reset은 지우기만, block은 지우고 다시 올리지 못하게, unblock은 다시 올릴 수 있게 한다. */
export const adminPortraitInput = z.discriminatedUnion('action', [
  portraitTarget.extend({ action: z.literal('reset'), portrait: seenPortrait }),
  portraitTarget.extend({
    action: z.literal('block'),
    portrait: seenPortrait.nullable(),
    /** 국가 게시판에 붙인 그림까지 지울지다. */
    deleteBoardImages: z.boolean(),
  }),
  portraitTarget.extend({ action: z.literal('unblock') }),
]);

export function listPortraits(ctx: Ctx, input: z.infer<typeof adminPortraitListInput>) {
  return ctx.db.$transaction(async (tx) => {
    await requireCurrentAdmin(tx, ctx, false);
    const user = {
      select: {
        nickname: true,
        portrait: { select: { id: true, revision: true } },
        _count: { select: { boardImages: true } },
      },
    } as const;
    if (input.blocked) {
      const before = input.blockedBefore;
      const at = before && new Date(before.at);
      const rows = await tx.portraitBlock.findMany({
        where: at ? { OR: [{ createdAt: { lt: at } }, { createdAt: at, userId: { gt: before.userId } }] } : {},
        orderBy: [{ createdAt: 'desc' }, { userId: 'asc' }],
        take: PAGE + 1,
        select: { userId: true, reason: true, createdAt: true, user },
      });
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        rows: page.map((row) => ({
          userId: row.userId,
          nickname: row.user.nickname,
          portrait: row.user.portrait,
          boardImages: row.user._count.boardImages,
          block: { reason: row.reason, at: row.createdAt.toISOString() } as { reason: string; at: string } | null,
        })),
        next: null as z.infer<typeof adminPortraitListInput>['before'],
        nextBlocked: rows.length > PAGE && last ? { at: last.createdAt.toISOString(), userId: last.userId } : null,
      };
    }
    // 초상을 올린 계정을 최근 순서로 다 보인 뒤, 게시판 그림만 올린 계정을 잇는다. 막은 계정은 다른 목록에 있다.
    const { before } = input;
    const portraits =
      before?.portraitId === null
        ? []
        : await tx.accountPortrait.findMany({
            where: before === null ? {} : { id: { lt: before.portraitId } },
            orderBy: { id: 'desc' },
            take: PAGE + 1,
            select: { userId: true, user },
          });
    const imagesOnly = await tx.user.findMany({
      where: {
        portrait: null,
        portraitBlock: null,
        boardImages: { some: {} },
        ...(before?.portraitId === null ? { id: { gt: before.userId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: PAGE + 1 - portraits.length,
      select: { id: true, ...user.select },
    });
    const rows = [...portraits, ...imagesOnly.map(({ id, ...row }) => ({ userId: id, user: row }))];
    const page = rows.slice(0, PAGE);
    const last = page.at(-1);
    return {
      rows: page.map((row) => ({
        userId: row.userId,
        nickname: row.user.nickname,
        portrait: row.user.portrait,
        boardImages: row.user._count.boardImages,
        block: null,
      })),
      next: rows.length > PAGE && last ? { portraitId: last.user.portrait?.id ?? null, userId: last.userId } : null,
      nextBlocked: null,
    };
  });
}

export function managePortrait(ctx: Ctx, input: z.infer<typeof adminPortraitInput>): Promise<{ changed: boolean }> {
  if (ctx.user.id !== input.expectedUserId) throw expired();
  const { userId, action, reason } = input;
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${ctx.user.id}, ${userId}) ORDER BY id FOR UPDATE`;
    await requireCurrentAdmin(tx, ctx, true);
    if (!(await tx.user.findUnique({ where: { id: userId }, select: { id: true } })))
      throw new TRPCError({ code: 'NOT_FOUND', message: '계정을 찾을 수 없습니다.' });
    let changed: boolean;
    if (input.action === 'unblock') changed = (await tx.portraitBlock.deleteMany({ where: { userId } })).count > 0;
    else {
      const current = await tx.accountPortrait.findUnique({ where: { userId }, select: { id: true, revision: true } });
      // 이미 지워졌으면 다시 보낸 요청이라 그대로 둔다. 다른 그림이 있으면 보지 않은 그림이라 지우지 않는다.
      if (current && (current.id !== input.portrait?.id || current.revision !== input.portrait.revision))
        throw new TRPCError({ code: 'CONFLICT', message: '그사이 초상이 바뀌었습니다. 목록을 다시 읽고 처리하세요.' });
      changed = (await tx.accountPortrait.deleteMany({ where: { userId } })).count > 0;
      if (input.action === 'block') {
        if (input.deleteBoardImages) {
          const images = await tx.nationBoardImage.deleteMany({ where: { userId } });
          changed ||= images.count > 0;
        }
        const made = await tx.portraitBlock.createMany({
          data: [{ userId, reason, createdBy: ctx.user.id }],
          skipDuplicates: true,
        });
        changed ||= made.count > 0;
      }
    }
    // 같은 요청을 다시 보내면 바뀐 것이 없어 기록도 남기지 않는다.
    if (changed)
      await tx.auditLog.create({
        data: {
          actorKind: 'ADMIN',
          actorUserId: ctx.user.id,
          action: `portrait.${action}`,
          targetType: 'User',
          targetId: userId,
          reason,
          payload: { changed, ...(input.action === 'block' ? { deleteBoardImages: input.deleteBoardImages } : {}) },
        },
      });
    return { changed };
  });
}
