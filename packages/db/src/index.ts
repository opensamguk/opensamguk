import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client';

export { PrismaClient };
export type { Prisma } from './generated/prisma/client';
export {
  readPublishedResources,
  type GameResourceKind,
  type GameResourceRef,
  type PublishedResource,
} from './gameResources';
export { lastAppliedInput, nextActionSequence } from './inputEvents';
export { enqueueNotifications, notificationSubscribers, type NotificationEntry } from './notificationOutbox';
export { readWorldExtRows, writeWorldExtChanges } from './worldExt';
export { isDatabaseUnavailable } from './unavailable';
export { RESOURCE_TRANSACTION, TURN_TRANSACTION, WORLD_WAIT_TIMEOUT_MS } from './transactionLimits';
export { assertStorableJson, type StorableJson } from './storableJson';
export {
  notifyActivityOnCommit,
  notifyWorld,
  notifySessionClosed,
  worldChannel,
  type RealtimeSignal,
  type RealtimeTarget,
} from './realtime';

export function createDb(
  connectionString: string,
  options: Pick<Prisma.PrismaClientOptions, 'transactionOptions'> = {},
): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }), ...options });
}
