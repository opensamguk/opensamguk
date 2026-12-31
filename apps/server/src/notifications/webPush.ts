import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TRPCError } from '@trpc/server';
import type { Prisma, PrismaClient } from '@opensamguk/db';
import {
  notificationEventNames,
  notificationEvents,
  notificationPayloadSchema,
  type NotificationEvent,
} from '@opensamguk/shared/notifications';
import { z } from 'zod';
import { lockActiveUser } from '../auth/profileStore';
import { hasGlobalSanction } from '../auth/sanction';
import { requireSession } from '../affairs/access';
import type { Context } from '../context';
import {
  encryptPush,
  endpointHash,
  importWebPushKeys,
  validSubscriptionKeys,
  vapidHeader,
  type WebPushKeys,
} from './webPushCrypto';
import {
  parsePushEndpoint,
  PushEndpointError,
  resolvePublic,
  sendPushRequest,
  type PushResolver,
  type PushTransport,
} from './webPushTransport';

// 브라우저 알림(INT-32). 엔진과 서버가 넣은 WebPushDelivery를 브라우저 회사의 푸시 서버로 보낸다.
export type WebPushService = { keys: WebPushKeys; transport?: PushTransport; resolve?: PushResolver };
type Ctx = Context & { user: { id: string } };

/** 열쇠가 하나도 없으면 null(화면에 준비 중)이고, 일부만 있거나 형식이 틀리면 던진다. */
export async function loadWebPush(env: NodeJS.ProcessEnv): Promise<WebPushService | null> {
  const subject = env.WEB_PUSH_SUBJECT;
  const publicKey = env.WEB_PUSH_PUBLIC_KEY;
  const file = env.WEB_PUSH_PRIVATE_KEY_FILE;
  if (!subject && !publicKey && !file) return null;
  if (!subject || !publicKey || !file) throw new Error('웹 푸시 열쇠 설정을 확인하세요.');
  return { keys: await importWebPushKeys(subject, publicKey, readFileSync(file, 'utf8').trim()) };
}

const MAX_BROWSERS = 10;
const base64url = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
export const pushSubscribeInput = z.strictObject({
  endpoint: z.string().max(2048),
  p256dh: base64url,
  auth: base64url,
  expiresAt: z.number().int().positive().max(8_640_000_000_000_000).nullable(),
});
export const pushUnsubscribeInput = z.strictObject({ id: z.uuid() });
export const pushEventsInput = z.strictObject({
  events: z.array(z.enum(notificationEvents)).max(notificationEvents.length),
});
export const pushDateInput = z.strictObject({
  worldId: z.uuid(),
  date: z
    .strictObject({ year: z.number().int().min(1).max(10_000), month: z.number().int().min(1).max(12) })
    .nullable(),
});

const ordered = (events: readonly string[]) => notificationEvents.filter((event) => events.includes(event));

async function settings(tx: Prisma.TransactionClient, service: WebPushService | null, userId: string) {
  const preference = await tx.webPushPreference.findUnique({ where: { userId } });
  const browsers = await tx.webPushSubscription.findMany({
    where: { userId, disabledAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { id: true, endpoint: true, createdAt: true },
  });
  const dates = await tx.notificationDate.findMany({ where: { userId } });
  const worlds = await tx.world.findMany({
    where: { status: { not: 'ENDED' }, generals: { some: { userId, removedAt: null } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
  return {
    /** 없으면 서버 열쇠를 아직 정하지 않은 것이다. 화면은 준비 중이라고 보인다. */
    publicKey: service?.keys.publicKey ?? null,
    events: ordered(preference?.events ?? []),
    eventOptions: notificationEvents.map((key) => ({ key, name: notificationEventNames[key] })),
    browsers: browsers.map((row) => ({
      id: row.id,
      hash: endpointHash(row.endpoint),
      createdAt: row.createdAt.toISOString(),
    })),
    worlds: worlds.map((world) => {
      const date = dates.find((row) => row.worldId === world.id);
      return { ...world, date: date ? { year: date.year, month: date.month } : null };
    }),
  };
}
export type WebPushSettings = Awaited<ReturnType<typeof settings>>;

export const getPushSettings = (ctx: Ctx) =>
  ctx.db.$transaction((tx) => settings(tx, ctx.webPush, ctx.user.id), { isolationLevel: 'RepeatableRead' });

/** worldId는 그 월드에 딸린 줄을 쓸 때만 준다. 엔진이 월드 다음에 계정을 잠그므로 여기서도 같은 순서로 잠근다. */
function change(ctx: Ctx, write: (tx: Prisma.TransactionClient, userId: string) => Promise<unknown>, worldId?: string) {
  return ctx.db.$transaction(async (tx) => {
    if (worldId !== undefined) await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR KEY SHARE`;
    await lockActiveUser(tx, ctx.user.id);
    await write(tx, ctx.user.id);
    return settings(tx, ctx.webPush, ctx.user.id);
  });
}

export async function subscribePush(ctx: Ctx, input: z.infer<typeof pushSubscribeInput>) {
  const service = ctx.webPush;
  if (!service) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '브라우저 알림은 준비 중입니다.' });
  const decision = ctx.rateLimiter.consume([
    { namespace: 'notification.push.user', key: ctx.user.id, limit: 10, windowMs: 60_000 },
  ]);
  if (!decision.allowed) {
    ctx.reply.header('Retry-After', String(decision.retryAfterSeconds));
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '잠시 뒤 다시 요청하세요.' });
  }
  const { endpoint, p256dh, auth } = input;
  const invalid = () => new TRPCError({ code: 'BAD_REQUEST', message: '브라우저 알림 주소가 올바르지 않습니다.' });
  if (!(await validSubscriptionKeys(input))) throw invalid();
  try {
    await resolvePublic(parsePushEndpoint(endpoint).hostname, service.resolve);
  } catch {
    throw invalid();
  }
  return change(ctx, async (tx, userId) => {
    // 구독은 이 로그인에 묶인다. 로그아웃하거나 로그인이 끊기면 세션 행과 함께 지워진다.
    await requireSession(tx, ctx);
    // 같은 브라우저에서 계정을 바꾸면 앞 계정의 알림이 새 계정에 가지 않게 구독을 새로 만든다.
    await tx.webPushSubscription.deleteMany({ where: { endpoint } });
    if ((await tx.webPushSubscription.count({ where: { userId, disabledAt: null } })) >= MAX_BROWSERS)
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: `브라우저는 ${MAX_BROWSERS}개까지 등록할 수 있습니다. 쓰지 않는 것을 먼저 지우세요.`,
      });
    const expiresAt = input.expiresAt === null ? null : new Date(input.expiresAt);
    await tx.webPushSubscription.create({
      data: { userId, sessionId: ctx.sessionId!, endpoint, p256dh, auth, expiresAt },
    });
    // 처음 켜면 모든 종류를 받는다.
    await tx.webPushPreference.upsert({
      where: { userId },
      create: { userId, events: [...notificationEvents] },
      update: {},
    });
  });
}

export const unsubscribePush = (ctx: Ctx, { id }: z.infer<typeof pushUnsubscribeInput>) =>
  change(ctx, (tx, userId) => tx.webPushSubscription.deleteMany({ where: { id, userId } }));

export function setPushEvents(ctx: Ctx, input: z.infer<typeof pushEventsInput>) {
  const events = ordered(input.events);
  return change(ctx, (tx, userId) =>
    tx.webPushPreference.upsert({ where: { userId }, create: { userId, events }, update: { events } }),
  );
}

export function setPushDate(ctx: Ctx, { worldId, date }: z.infer<typeof pushDateInput>) {
  const write = async (tx: Prisma.TransactionClient, userId: string) => {
    const where = { userId_worldId: { userId, worldId } };
    if (date === null) return tx.notificationDate.deleteMany({ where: { userId, worldId } });
    const joined = await tx.general.findFirst({
      where: { worldId, userId, removedAt: null, world: { status: { not: 'ENDED' } } },
      select: { id: true },
    });
    if (!joined) throw new TRPCError({ code: 'NOT_FOUND', message: '내 장수가 있는 월드를 고르세요.' });
    return tx.notificationDate.upsert({ where, create: { userId, worldId, ...date }, update: date });
  };
  return change(ctx, write, worldId);
}

// ---------------------------------------------------------------- 보내기

const BATCH = 25;
const MAX_ATTEMPTS = 8;
const TTL_SECONDS = 3600;
type Claimed = { id: string; subscriptionId: string; event: string; payload: unknown; attempts: number };
type Result = { status: 'SENT' | 'RETRY' | 'GAVE_UP'; code: string; drop?: boolean };

async function send(
  db: PrismaClient,
  service: WebPushService,
  origin: string,
  row: Claimed,
  now: number,
): Promise<Result> {
  const target = await db.webPushSubscription.findUnique({
    where: { id: row.subscriptionId },
    include: {
      session: { select: { expiresAt: true } },
      user: { select: { status: true, webPushPreference: { select: { events: true } } } },
    },
  });
  if (!target || target.disabledAt || target.user.status !== 'ACTIVE') return { status: 'GAVE_UP', code: 'INACTIVE' };
  if (target.session.expiresAt.getTime() <= now) return { status: 'GAVE_UP', code: 'SESSION', drop: true };
  // 알림을 넣은 뒤에 끈 종류는 보내지 않는다.
  if (!target.user.webPushPreference?.events.includes(row.event)) return { status: 'GAVE_UP', code: 'EVENT_OFF' };
  if (await hasGlobalSanction(db, target.userId, now)) return { status: 'GAVE_UP', code: 'INACTIVE' };
  if (target.expiresAt && target.expiresAt.getTime() <= now) return { status: 'GAVE_UP', code: 'EXPIRED', drop: true };
  const { worldId, worldName, year, month, text } = notificationPayloadSchema.parse(row.payload);
  try {
    const body = await encryptPush(
      JSON.stringify({
        title: `${worldName} ${notificationEventNames[row.event as NotificationEvent]}`,
        body: `${year}년 ${month}월, ${text}`,
        url: `${origin}/w/${worldId}`,
        // 태그가 같으면 앞 알림을 덮는다. 선전포고는 상대마다 다른 소식이라 따로 남긴다.
        tag: `${worldId}:${row.event}${row.event === 'war.declared' ? `:${row.id}` : ''}`,
      }),
      target,
    );
    const status = await (service.transport ?? sendPushRequest)({
      url: target.endpoint,
      headers: {
        authorization: await vapidHeader(service.keys, target.endpoint, now),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        'content-length': String(body.length),
        ttl: String(TTL_SECONDS),
      },
      body,
    });
    if (status >= 200 && status < 300) return { status: 'SENT', code: 'OK' };
    const code = `HTTP_${status}`;
    // 구독이 사라졌다는 답이면 그 브라우저를 지우고, 그 밖의 4xx는 다시 보내도 같으므로 그만둔다.
    if (status === 404 || status === 410) return { status: 'GAVE_UP', code, drop: true };
    if (status < 500 && status !== 429) return { status: 'GAVE_UP', code };
    return { status: row.attempts >= MAX_ATTEMPTS ? 'GAVE_UP' : 'RETRY', code };
  } catch (error) {
    if (error instanceof PushEndpointError) return { status: 'GAVE_UP', code: 'ENDPOINT', drop: true };
    return { status: row.attempts >= MAX_ATTEMPTS ? 'GAVE_UP' : 'RETRY', code: 'TRANSPORT' };
  }
}

export async function dispatchWebPushBatch(
  db: PrismaClient,
  service: WebPushService,
  options: { publicOrigin: string; now?: () => number; shouldStop?: () => boolean },
) {
  let claimed = 0;
  // 보내기 직전에 하나씩 맡는다. 한꺼번에 맡으면 앞의 것이 늦어질 때 뒤의 것을 다른 서버가 이어받아 두 번 보낸다.
  while (claimed < BATCH && !options.shouldStop?.()) {
    const claimId = randomUUID();
    // 보내던 서버가 멈췄으면 1분 뒤 다른 서버가 이어받는다. 같은 알림은 tag가 같아 화면에 한 번만 남는다.
    const [row] = await db.$queryRaw<Claimed[]>`
      UPDATE "WebPushDelivery" SET status = 'SENDING', "claimId" = ${claimId}, "claimedAt" = clock_timestamp(),
        attempts = attempts + 1
      WHERE id = (
        SELECT id FROM "WebPushDelivery"
        WHERE (status IN ('PENDING', 'RETRY') AND "nextAttemptAt" <= clock_timestamp())
           OR (status = 'SENDING' AND "claimedAt" <= clock_timestamp() - INTERVAL '1 minute')
        ORDER BY "createdAt", id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "subscriptionId", event, payload, attempts`;
    if (!row) return { claimed, more: false };
    claimed += 1;
    const now = (options.now ?? Date.now)();
    const result = await send(db, service, options.publicOrigin, row, now);
    await db.$transaction(async (tx) => {
      if (result.drop)
        await tx.webPushSubscription.updateMany({
          where: { id: row.subscriptionId },
          data: { disabledAt: new Date(now) },
        });
      await tx.$executeRaw`
        UPDATE "WebPushDelivery" SET status = ${result.status}::"NotificationOutboxStatus", "resultCode" = ${result.code},
          "claimId" = NULL, "nextAttemptAt" = clock_timestamp() + ${Math.min(300, 2 ** row.attempts)} * INTERVAL '1 second'
        WHERE id = ${row.id} AND "claimId" = ${claimId}`;
    });
  }
  return { claimed, more: !options.shouldStop?.() };
}

/** 30일이 지난 알림과 끊긴 브라우저를 지운다. */
export async function pruneWebPush(db: PrismaClient) {
  await db.$executeRaw`
    DELETE FROM "WebPushDelivery" WHERE "createdAt" < clock_timestamp() - INTERVAL '30 days'`;
  await db.$executeRaw`
    DELETE FROM "WebPushSubscription" WHERE "disabledAt" < clock_timestamp() - INTERVAL '30 days'`;
}
