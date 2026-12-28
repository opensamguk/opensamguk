import { TURN_TRANSACTION } from '@opensamguk/db';
import { expect, it } from 'vitest';
import { serverTransactionOptions } from './db';

it('AC-INT-31-2 서버 트랜잭션은 엔진의 가장 긴 턴보다 오래 기다린다', () => {
  expect(TURN_TRANSACTION.timeout).toBe(30_000);
  expect(serverTransactionOptions.timeout).toBeGreaterThan(TURN_TRANSACTION.timeout);
});
