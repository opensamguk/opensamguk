import { readTransactionOptions } from '../readTransaction';
import { enqueueNotifications } from '@opensamguk/db';
import { TRPCError } from '@trpc/server';
import { nowTick, toGameDate, LINEAGE_EXITED_YEAR } from '@opensamguk/rules';
import { z } from 'zod';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { entityKey, worldInput, worldClock } from '../queries';
import { requestIdInput, requestRowId } from '../game/requestId';
import {
  databaseTime,
  decodeMessageCursor,
  encodeMessageCursor,
  isLeader,
  messageBody,
  messageItem,
  MESSAGE_RETRACTION_MS,
  messageScope,
  messagingActor,
  nationTagSelect,
  unreadMessages,
  visibleMessages,
  writeMessaging,
} from '../messaging';

export const messageRouter = router({
  list: protectedProcedure
    .input(worldInput.extend({ scope: messageScope, cursor: z.string().max(256).optional() }).strict())
    .query(({ ctx, input }) =>
      ctx.db.$transaction(
        async (tx) => {
          const general = await messagingActor(tx, ctx, input.worldId);
          const cursor = input.cursor === undefined ? null : decodeMessageCursor(input.cursor);
          const rows = await tx.message.findMany({
            where: {
              AND: [
                { worldId: input.worldId },
                visibleMessages(general, input.scope),
                ...(cursor
                  ? [{ OR: [{ sentAt: { lt: cursor.sentAt } }, { sentAt: cursor.sentAt, id: { lt: cursor.id } }] }]
                  : []),
              ],
            },
            include: { reads: { where: { generalId: general.id } } },
            orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
            take: 21,
          });
          const page = rows.slice(0, 20);
          const ids = new Set(page.flatMap((row) => [row.senderId, row.recipientId]).filter((id) => id !== null));
          const portraits = new Map(
            (ids.size
              ? await tx.general.findMany({
                  where: { worldId: input.worldId, id: { in: [...ids] } },
                  select: { id: true, portraitId: true },
                })
              : []
            ).map(({ id, portraitId }) => [id, portraitId]),
          );
          return {
            items: page.map((row) => messageItem(row, general.id, ctx.user.id, portraits)),
            next: rows.length > 20 ? encodeMessageCursor(page.at(-1)!) : null,
          };
        },
        { ...readTransactionOptions },
      ),
    ),
  send: worldVerifiedProcedure
    .input(
      worldInput
        .extend({
          scope: messageScope,
          toGeneralId: entityKey.optional(),
          toNationId: entityKey.optional(),
          body: messageBody,
          ...requestIdInput,
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      writeMessaging(ctx, async (tx, notify) => {
        const g = await messagingActor(tx, ctx, input.worldId, true);
        if (
          (input.scope === 'PRIVATE' && (input.toGeneralId === undefined || input.toNationId !== undefined)) ||
          (input.scope === 'DIPLOMACY' && (input.toNationId === undefined || input.toGeneralId !== undefined)) ||
          ((input.scope === 'NATION' || input.scope === 'WORLD') &&
            (input.toNationId !== undefined || input.toGeneralId !== undefined))
        )
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: '받는 사람과 메시지 범위가 맞지 않습니다. 다시 골라 주세요.',
          });
        const id =
          input.requestId === undefined ? undefined : requestRowId(input.worldId, ctx.user.id, input.requestId);
        // 응답을 잃고 다시 온 요청이면 이미 보낸 서신을 돌려준다. 장수를 잠근 뒤라 앞 요청의 commit이 보인다.
        const previous =
          id === undefined ? null : await tx.message.findUnique({ where: { id }, include: { reads: true } });
        if (previous) {
          if (
            previous.senderId !== g.id ||
            previous.scope !== input.scope ||
            previous.body !== input.body ||
            (input.scope === 'PRIVATE' && previous.recipientId !== input.toGeneralId) ||
            (input.scope === 'DIPLOMACY' && previous.recipientNationId !== input.toNationId)
          )
            throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 서신에 쓴 요청 번호입니다.' });
          return { item: messageItem(previous, g.id, ctx.user.id) };
        }
        visibleMessages(g, input.scope);
        const ownNation =
          g.nationId === null
            ? null
            : await tx.nation.findUnique({
                where: { worldId_id: { worldId: input.worldId, id: g.nationId } },
                select: nationTagSelect,
              });
        const recipient =
          input.scope === 'PRIVATE'
            ? await tx.general.findUnique({
                where: { worldId_id: { worldId: input.worldId, id: input.toGeneralId! } },
                include: { nation: { select: nationTagSelect } },
              })
            : null;
        const nation =
          input.scope === 'DIPLOMACY'
            ? await tx.nation.findUnique({
                where: { worldId_id: { worldId: input.worldId, id: input.toNationId! } },
                select: nationTagSelect,
              })
            : ownNation;
        if (
          (input.scope === 'PRIVATE' &&
            (!recipient || recipient.removedAt != null || recipient.activeFromYear === LINEAGE_EXITED_YEAR)) ||
          ((input.scope === 'NATION' || input.scope === 'DIPLOMACY') && !nation) ||
          (input.scope === 'DIPLOMACY' && (!isLeader(g) || nation!.id === g.nationId))
        )
          throw new TRPCError({ code: 'BAD_REQUEST', message: '받는 사람을 찾을 수 없습니다.' });
        const now = await databaseTime(tx);
        const recent = await tx.message.findMany({
          where: { worldId: input.worldId, senderId: g.id, sentAt: { gt: new Date(now.getTime() - 60000) } },
          orderBy: { sentAt: 'asc' },
          select: { sentAt: true },
        });
        if (recent.length >= 10) {
          const seconds = Math.max(1, Math.ceil((recent[0]!.sentAt.getTime() + 60000 - now.getTime()) / 1000));
          ctx.reply.header('Retry-After', String(seconds));
          throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: `${seconds}초 뒤에 다시 보낼 수 있습니다.` });
        }
        const world = await tx.world.findUniqueOrThrow({ where: { id: input.worldId } });
        const date = toGameDate(world.startYear, nowTick(worldClock(world), now.getTime()));
        const row = await tx.message.create({
          data: {
            ...(id === undefined ? {} : { id }),
            worldId: input.worldId,
            scope: input.scope,
            senderId: g.id,
            senderUserId: ctx.user.id,
            senderNationId: g.nationId,
            recipientId: recipient?.id ?? null,
            recipientNationId: input.scope === 'NATION' || input.scope === 'DIPLOMACY' ? nation!.id : null,
            fromParty: { generalId: g.id, name: g.name, nation: ownNation, portraitId: g.portraitId },
            toParty: recipient
              ? {
                  generalId: recipient.id,
                  name: recipient.name,
                  nation: recipient.nation,
                  portraitId: recipient.portraitId,
                }
              : input.scope === 'WORLD'
                ? { generalId: null, name: '전체', nation: null }
                : { generalId: null, name: nation!.name, nation },
            body: input.body,
            sentAt: now,
            year: date.year,
            month: date.month,
          },
          include: { reads: true },
        });
        if (recipient?.userId)
          await enqueueNotifications(tx, [
            {
              worldId: input.worldId,
              userId: recipient.userId,
              event: 'message.private',
              dedupeKey: `message-private:${row.id}`,
              payload: {
                worldId: input.worldId,
                worldName: world.name.slice(0, 200),
                ...date,
                text: '새 개인 서신이 왔습니다.',
              },
            },
          ]);
        notify(input.worldId, {
          kind: 'message.new',
          scope: input.scope,
          target:
            input.scope === 'PRIVATE'
              ? { generalId: recipient!.id }
              : input.scope === 'NATION'
                ? { nationId: nation!.id }
                : input.scope === 'WORLD'
                  ? 'world'
                  : { nationIds: [g.nationId!, nation!.id], leadersOnly: true },
        });
        return { item: messageItem(row, g.id, ctx.user.id) };
      }),
    ),
  retract: worldVerifiedProcedure.input(worldInput.extend({ id: z.uuid() }).strict()).mutation(({ ctx, input }) =>
    writeMessaging(ctx, async (tx, notify) => {
      const actor = await messagingActor(tx, ctx, input.worldId, true);
      const row = await tx.message.findFirst({
        where: { worldId: input.worldId, id: input.id, senderId: actor.id, senderUserId: ctx.user.id },
      });
      if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: '내가 보낸 메시지를 찾을 수 없습니다.' });
      visibleMessages(actor, row.scope);
      if (row.deletedAt) return { id: row.id };
      const now = await databaseTime(tx);
      if (now.getTime() >= row.sentAt.getTime() + MESSAGE_RETRACTION_MS)
        throw new TRPCError({ code: 'BAD_REQUEST', message: '메시지는 보낸 뒤 5분 안에만 지울 수 있습니다.' });
      await tx.message.update({
        where: { worldId_id: { worldId: input.worldId, id: input.id } },
        data: { deletedAt: now, body: '' },
      });
      const target =
        row.scope === 'PRIVATE'
          ? { generalId: row.recipientId! }
          : row.scope === 'NATION'
            ? { nationId: row.recipientNationId! }
            : row.scope === 'WORLD'
              ? 'world'
              : { nationIds: [row.senderNationId!, row.recipientNationId!], leadersOnly: true as const };
      notify(input.worldId, { kind: 'message.new', scope: row.scope, target });
      return { id: row.id };
    }),
  ),
  unread: protectedProcedure
    .input(worldInput)
    .query(({ ctx, input }) =>
      ctx.db.$transaction(
        async (tx) => unreadMessages(tx, input.worldId, await messagingActor(tx, ctx, input.worldId)),
        readTransactionOptions,
      ),
    ),
  markRead: worldVerifiedProcedure
    .input(worldInput.extend({ ids: z.array(z.uuid()).min(1).max(100) }).strict())
    .mutation(({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const g = await messagingActor(tx, ctx, input.worldId, true);
        const scopes = messageScope.options.filter(
          (scope) =>
            scope === 'PRIVATE' || scope === 'WORLD' || (scope === 'NATION' ? g.nationId !== null : isLeader(g)),
        );
        const rows = await tx.message.findMany({
          where: {
            worldId: input.worldId,
            id: { in: input.ids },
            OR: scopes.map((scope) => visibleMessages(g, scope)),
          },
          select: { id: true, senderId: true },
        });
        const changed = await tx.messageRead.createMany({
          data: rows
            .filter((row) => row.senderId !== g.id)
            .map((row) => ({ worldId: input.worldId, generalId: g.id, messageId: row.id })),
          skipDuplicates: true,
        });
        return { updated: changed.count, unread: await unreadMessages(tx, input.worldId, g) };
      }),
    ),
  recipients: protectedProcedure.input(worldInput).query(({ ctx, input }) =>
    ctx.db.$transaction(
      async (tx) => {
        const g = await messagingActor(tx, ctx, input.worldId);
        const generals = await tx.general.findMany({
          where: {
            worldId: input.worldId,
            id: { not: g.id },
            removedAt: null,
            activeFromYear: { not: LINEAGE_EXITED_YEAR },
          },
          select: {
            id: true,
            name: true,
            portraitId: true,
            officerLevel: true,
            nation: { select: nationTagSelect },
            diplomaticDelegate: { select: { nationId: true, role: true } },
          },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        const nations = await tx.nation.findMany({
          where: { worldId: input.worldId, ...(g.nationId === null ? {} : { id: { not: g.nationId } }) },
          select: nationTagSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        return {
          generals: generals.map(({ diplomaticDelegate, ...general }) => ({
            ...general,
            isAmbassador:
              diplomaticDelegate?.role === 'AMBASSADOR' && diplomaticDelegate.nationId === general.nation?.id,
          })),
          nations,
        };
      },
      { ...readTransactionOptions },
    ),
  ),
});
