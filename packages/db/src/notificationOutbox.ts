import {
  notificationEvents,
  notificationPayloadSchema,
  type NotificationEvent,
  type NotificationPayload,
} from '@opensamguk/shared/notifications';
import type { Prisma } from './generated/prisma/client';

export type NotificationEntry = {
  worldId: string;
  userId: string;
  event: NotificationEvent;
  payload: NotificationPayload;
  dedupeKey: string;
};

// 호출한 게임 트랜잭션에서만 쓴다. 사건·수신자 선택은 엔진이 맡는다.
export async function enqueueNotifications(tx: Prisma.TransactionClient, entries: readonly NotificationEntry[]) {
  if (!entries.length) return 0;
  const values = entries.map((entry) => {
    const payload = notificationPayloadSchema.parse(entry.payload);
    if (
      payload.worldId !== entry.worldId ||
      !notificationEvents.includes(entry.event) ||
      !entry.dedupeKey ||
      entry.dedupeKey.length > 255
    )
      throw Error('알림 사건 형식을 확인하세요.');
    return { ...entry, payload };
  });
  const userIds = [...new Set(values.map((entry) => entry.userId))].sort();
  const users = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id,status FROM "User" WHERE id=ANY(${userIds}::text[]) ORDER BY id FOR SHARE`;
  const active = users.filter((user) => user.status === 'ACTIVE').map((user) => user.id);
  const targets = await tx.notificationTarget.findMany({
    where: { userId: { in: active }, status: 'ACTIVE' },
    select: { userId: true, events: true },
  });
  const pushed = await enqueueWebPush(tx, active, values);
  const allowed = new Map(targets.map((target) => [target.userId, target.events]));
  const data = values.filter((entry) => allowed.get(entry.userId)?.includes(entry.event));
  if (!data.length) return pushed;
  return pushed + (await tx.notificationOutbox.createMany({ data, skipDuplicates: true })).count;
}

/** 받기로 한 브라우저마다 보낼 알림을 하나씩 넣는다. 같은 사건은 한 번만 들어간다. */
async function enqueueWebPush(tx: Prisma.TransactionClient, userIds: string[], values: readonly NotificationEntry[]) {
  const preferences = await tx.webPushPreference.findMany({ where: { userId: { in: userIds } } });
  const events = new Map(preferences.map((row) => [row.userId, row.events]));
  const wanted = values.filter((entry) => events.get(entry.userId)?.includes(entry.event));
  if (!wanted.length) return 0;
  const subscriptions = await tx.webPushSubscription.findMany({
    where: { userId: { in: wanted.map((entry) => entry.userId) }, disabledAt: null },
    select: { id: true, userId: true },
  });
  const data = wanted.flatMap(({ userId, event, payload, dedupeKey }) =>
    subscriptions
      .filter((row) => row.userId === userId)
      .map((row) => ({ subscriptionId: row.id, event, payload, dedupeKey })),
  );
  return data.length ? (await tx.webPushDelivery.createMany({ data, skipDuplicates: true })).count : 0;
}

/** 받는 사람을 따로 정하지 않는 사건(새 월드)을 받기로 한 모든 계정이다. */
export async function notificationSubscribers(tx: Prisma.TransactionClient, event: NotificationEvent) {
  const where = { events: { has: event } };
  const discord = await tx.notificationTarget.findMany({
    where: { ...where, status: 'ACTIVE' },
    select: { userId: true },
  });
  const push = await tx.webPushPreference.findMany({ where, select: { userId: true } });
  return [...new Set([...discord, ...push].map((row) => row.userId))].sort();
}
