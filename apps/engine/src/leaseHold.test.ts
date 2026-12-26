import type { Prisma } from '@opensamguk/db';
import { expect, it, vi } from 'vitest';
import { keepLease, LeaseLostError, type Lease } from './lease';

const lease: Lease = { worldId: 'world', ownerId: 'owner', fencingToken: 3, ttlMs: 15_000 };
const hold = { expiresAt: '2026-12-25 00:00:15' };
function client(rows: { due: boolean }[], updated = 1) {
  return {
    $queryRaw: vi.fn().mockResolvedValue(rows),
    $executeRaw: vi.fn().mockResolvedValue(updated),
  };
}
const keep = (tx: ReturnType<typeof client>) => keepLease(tx as unknown as Prisma.TransactionClient, lease, hold);

it('남은 시간이 넉넉하면 리스를 쓰지 않고, 짧으면 commit 직전에 갱신한다', async () => {
  const fresh = client([{ due: false }]);
  await keep(fresh);
  expect(fresh.$executeRaw).not.toHaveBeenCalled();
  const due = client([{ due: true }]);
  await keep(due);
  expect(due.$executeRaw).toHaveBeenCalledOnce();
});

it('잠근 뒤 만료 시각이 줄거나 주인이 바뀌면 실행권을 잃은 것으로 끝낸다', async () => {
  await expect(keep(client([]))).rejects.toBeInstanceOf(LeaseLostError);
  await expect(keep(client([{ due: true }], 0))).rejects.toBeInstanceOf(LeaseLostError);
});
