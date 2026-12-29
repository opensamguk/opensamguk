import type { Prisma, PrismaClient } from '@opensamguk/db';
import { canUseNationTurns, nowTick, storedNationRestrictions } from '@opensamguk/rules';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { requirePortraitAllowed } from '../auth/profileStore';
import { readPng } from '../auth/playerPortrait';
import type { Context } from '../context';
import { messageBody, messagingActor } from '../messaging';
import { nationTenureYears } from '../game/nationTenure';
import { entityKey, worldClock, worldInput } from '../queries';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';

const boardInput = worldInput.extend({ nationId: entityKey, confidential: z.boolean() });
// 요청 본문 한도(1MB) 안에 base64로 들어오는 크기다. 웹이 더 큰 그림을 줄여서 보낸다.
const IMAGE = { bytes: 700_000, side: 1024 } as const;
const imageInput = z
  .string()
  .max(Math.ceil(IMAGE.bytes / 3) * 4)
  .optional();
const authorSelect = {
  id: true,
  authorName: true,
  portraitId: true,
  body: true,
  sentAt: true,
  image: { select: { id: true } },
} as const;
const authorRow = <T extends { sentAt: Date; image: { id: string } | null }>({ sentAt, image, ...row }: T) => ({
  ...row,
  sentAt: sentAt.toISOString(),
  imageId: image?.id ?? null,
});
type Viewer = Pick<Context, 'user' | 'sessionId' | 'now'>;
const newest = [{ sentAt: 'desc' }, { id: 'desc' }] as const;

async function boardActor(tx: Prisma.TransactionClient, ctx: Viewer, input: z.infer<typeof boardInput>, lock = false) {
  const actor = await messagingActor(tx, ctx, input.worldId, lock);
  if (actor.nationId !== input.nationId || actor.removedAt !== null)
    throw new TRPCError({ code: 'FORBIDDEN', message: '이 게시판을 이용할 권한이 없습니다.' });
  let canReadConfidential = canUseNationTurns(actor.officerLevel);
  const world =
    lock || (!canReadConfidential && actor.officerLevel > 0)
      ? await tx.world.findUniqueOrThrow({
          where: { id: input.worldId },
          select: {
            status: true,
            clockMode: true,
            clockTick: true,
            clockAnchorAt: true,
            turnTermMinutes: true,
            preset: true,
            runtimeOptions: true,
          },
        })
      : null;
  if (lock && world?.status === 'ENDED')
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
  if (!canReadConfidential && actor.officerLevel > 0) {
    const nation = await tx.nation.findUniqueOrThrow({
      where: { worldId_id: { worldId: input.worldId, id: actor.nationId } },
      select: { restrictions: true },
    });
    const years = storedNationRestrictions(nation.restrictions).restrictions?.confidentialYears;
    if (years !== undefined) {
      const tick = nowTick(worldClock(world!), ctx.now);
      canReadConfidential = (nationTenureYears(actor.nationJoinedTick, tick) ?? 0) >= years;
    }
  }
  if (input.confidential && !canReadConfidential)
    throw new TRPCError({ code: 'FORBIDDEN', message: '이 게시판을 이용할 권한이 없습니다.' });
  return { nationId: actor.nationId, name: actor.name, portraitId: actor.portraitId, canReadConfidential };
}

/** 붙인 그림을 읽는다. 그 글을 읽을 수 있는 사람만 받는다. */
export async function readBoardImage(
  db: Pick<PrismaClient, '$transaction'>,
  ctx: Viewer,
  id: string,
): Promise<Uint8Array | null> {
  const place = { select: { worldId: true, nationId: true, confidential: true } } as const;
  try {
    return await db.$transaction(async (tx) => {
      const image = await tx.nationBoardImage.findUnique({
        where: { id },
        select: { post: place, reply: { select: { post: place } } },
      });
      const post = image?.post ?? image?.reply?.post;
      if (!post) return null;
      await boardActor(tx, ctx, post);
      return (await tx.nationBoardImage.findUniqueOrThrow({ where: { id }, select: { png: true } })).png;
    });
  } catch (error) {
    if (error instanceof TRPCError) return null;
    throw error;
  }
}

export const nationBoardRouter = router({
  list: protectedProcedure.input(boardInput.extend({ cursor: z.uuid().optional() }).strict()).query(({ ctx, input }) =>
    ctx.db.$transaction(
      async (tx) => {
        const actor = await boardActor(tx, ctx, input);
        const where = { worldId: input.worldId, nationId: actor.nationId, confidential: input.confidential };
        const after = input.cursor
          ? await tx.nationBoardPost.findFirst({
              where: { ...where, id: input.cursor },
              select: { id: true, sentAt: true },
            })
          : null;
        if (input.cursor && !after) throw new TRPCError({ code: 'NOT_FOUND', message: '게시물을 찾을 수 없습니다.' });
        const posts = await tx.nationBoardPost.findMany({
          where: {
            ...where,
            ...(after
              ? { OR: [{ sentAt: { lt: after.sentAt } }, { sentAt: after.sentAt, id: { lt: after.id } }] }
              : {}),
          },
          orderBy: [...newest],
          take: 21,
          select: {
            ...authorSelect,
            title: true,
            _count: { select: { replies: true } },
            replies: { orderBy: [...newest], take: 20, select: authorSelect },
          },
        });
        const page = posts.slice(0, 20);
        return {
          canReadConfidential: actor.canReadConfidential,
          items: page.map(({ _count, replies, ...post }) => ({
            ...authorRow(post),
            replyCount: _count.replies,
            replies: replies.reverse().map(authorRow),
          })),
          next: posts.length > page.length ? page.at(-1)!.id : null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    ),
  ),
  replies: protectedProcedure
    .input(boardInput.extend({ postId: z.uuid(), cursor: z.uuid() }).strict())
    .query(({ ctx, input }) =>
      ctx.db.$transaction(
        async (tx) => {
          const actor = await boardActor(tx, ctx, input);
          const after = await tx.nationBoardReply.findFirst({
            where: {
              id: input.cursor,
              postId: input.postId,
              post: { worldId: input.worldId, nationId: actor.nationId, confidential: input.confidential },
            },
            select: { id: true, sentAt: true },
          });
          if (!after) throw new TRPCError({ code: 'NOT_FOUND', message: '댓글을 찾을 수 없습니다.' });
          const replies = await tx.nationBoardReply.findMany({
            where: {
              postId: input.postId,
              OR: [{ sentAt: { lt: after.sentAt } }, { sentAt: after.sentAt, id: { lt: after.id } }],
            },
            orderBy: [...newest],
            take: 21,
            select: authorSelect,
          });
          const page = replies.slice(0, 20);
          return {
            next: replies.length > page.length ? page.at(-1)!.id : null,
            items: page.reverse().map(authorRow),
          };
        },
        { isolationLevel: 'RepeatableRead' },
      ),
    ),
  write: worldVerifiedProcedure
    .input(
      boardInput
        .extend({
          content: z.discriminatedUnion('type', [
            z.strictObject({
              type: z.literal('post'),
              title: z.string().trim().min(1).max(80),
              body: messageBody,
              image: imageInput,
            }),
            z.strictObject({ type: z.literal('reply'), postId: z.uuid(), body: messageBody, image: imageInput }),
          ]),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      const { content, worldId, confidential } = input;
      const png = content.image === undefined ? null : readPng(content.image, IMAGE);
      if (content.image !== undefined) {
        const decision = ctx.rateLimiter.consume([
          { namespace: 'nationBoard.image.user', key: ctx.user.id, limit: 10, windowMs: 600_000 },
        ]);
        if (!decision.allowed) {
          ctx.reply.header('Retry-After', String(decision.retryAfterSeconds));
          throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '그림은 잠시 뒤 다시 붙일 수 있습니다.' });
        }
        if (!png) throw new TRPCError({ code: 'BAD_REQUEST', message: '붙일 수 없는 그림 파일입니다.' });
      }
      return ctx.db.$transaction(async (tx) => {
        const actor = await boardActor(tx, ctx, input, true);
        if (png) await requirePortraitAllowed(tx, ctx.user.id);
        const author = {
          authorName: actor.name,
          portraitId: actor.portraitId,
          ...(png ? { image: { create: { userId: ctx.user.id, png: new Uint8Array(png) } } } : {}),
        };
        if (content.type === 'post')
          return tx.nationBoardPost.create({
            data: {
              ...author,
              worldId,
              nationId: actor.nationId,
              confidential,
              title: content.title,
              body: content.body,
            },
            select: { id: true },
          });
        const post = await tx.nationBoardPost.findFirst({
          where: { id: content.postId, worldId, nationId: actor.nationId, confidential },
          select: { id: true },
        });
        if (!post) throw new TRPCError({ code: 'NOT_FOUND', message: '게시물을 찾을 수 없습니다.' });
        return tx.nationBoardReply.create({
          data: { ...author, postId: post.id, body: content.body },
          select: { id: true },
        });
      });
    }),
});
