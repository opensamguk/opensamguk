import { createDb, WORLD_WAIT_TIMEOUT_MS } from '@opensamguk/db';

// Prisma 기본값 5초로는 엔진이 World 행을 잡은 동안 저장이 실패한다.
export const serverTransactionOptions = { maxWait: 10_000, timeout: WORLD_WAIT_TIMEOUT_MS };

export function createServerDb(connectionString: string) {
  return createDb(connectionString, { transactionOptions: serverTransactionOptions });
}
