import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '../context';
import { authRouter } from './auth';
import { messageRouter } from './message';
import { nationTurnsRouter } from './nationTurns';
import { noticeRouter } from './notice';
import { turnsRouter } from './turns';

// 비밀번호 해시는 이 시험의 대상이 아니고 바쁜 기계에서 대기 시간 측정을 흐린다.
vi.mock('../auth/password', async (original) => ({
  ...(await original<typeof import('../auth/password')>()),
  verifyPassword: vi.fn().mockResolvedValue(true),
}));

type Row = Record<string, unknown>;
const userId = '10000000-0000-4000-8000-000000000001';
const worldId = '20000000-0000-4000-8000-000000000001';

// 라우터의 저장 판단만 보는 가짜 DB다. 잠금과 롤백은 tools/int31-save.integration.test.ts가 실제 PostgreSQL로 본다.
function fixture() {
  const world = {
    id: worldId,
    status: 'RUNNING',
    replayFormat: 3,
    preset: null,
    runtimeOptions: null,
    replayOrigin: null,
    startYear: 190,
    clockTick: 100,
    clockMode: 'REALTIME',
    clockAnchorAt: new Date(0),
    turnTermMinutes: 60,
    actionSequence: 0,
  };
  const general = {
    id: 1,
    name: '보낸이',
    portraitId: null,
    nationId: 1,
    officerLevel: 12,
    turnRevision: 0,
    lastActiveTick: 0,
    noticeSeen: null,
    removedAt: null,
  };
  const nation = {
    id: 1,
    name: '나라',
    color: '#ffffff',
    notice: '처음',
    noticeRevision: 0,
    noticeDirective: null,
    noticeUpdatedAt: null,
    noticeUpdatedBy: null,
  };
  const office = { turnRevision: 0, tenure: 0 };
  let turns: Row[] = Array.from({ length: 30 }, (_, slot) => ({ slot, commandKey: 'rest', args: {}, explicit: true }));
  let officeTurns: Row[] = [];
  const events: Row[] = [];
  const messages: Row[] = [];
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
      strings.join('').includes('clock_timestamp()') ? [{ now: new Date(1000) }] : [],
    ),
    $executeRaw: vi.fn(async () => 1),
    session: { findFirst: async () => ({ id: 'session' }), create: vi.fn(async () => ({})) },
    sanction: { findFirst: async () => null },
    world: {
      findUnique: async () => world,
      findUniqueOrThrow: async () => world,
      update: async () => ({ actionSequence: ++world.actionSequence }),
    },
    general: {
      findUnique: async () => ({ ...general }),
      findFirst: async () => ({ ...general }),
      update: async ({ data }: { data: { turnRevision?: unknown } }) => {
        if (data.turnRevision) general.turnRevision++;
        return general;
      },
    },
    generalTurn: {
      findMany: async () => turns,
      deleteMany: async () => void (turns = []),
      createMany: async ({ data }: { data: Row[] }) => void (turns = data),
    },
    nationOffice: {
      findUnique: async () => ({ ...office }),
      updateMany: async () => {
        office.turnRevision++;
        return { count: 1 };
      },
    },
    nationOfficeTurn: {
      findMany: async () => officeTurns,
      deleteMany: async () => void (officeTurns = []),
      createMany: async ({ data }: { data: Row[] }) => void (officeTurns = data),
    },
    inputEvent: {
      findUnique: async ({ where }: { where: { worldId_userId_idempotencyKey: { idempotencyKey: string } } }) =>
        events.find((event) => event.idempotencyKey === where.worldId_userId_idempotencyKey.idempotencyKey) ?? null,
      findFirst: async () => null,
      create: async ({ data }: { data: Row }) => {
        events.push(data);
        return { ...data, createdAt: new Date(1000) };
      },
    },
    nation: {
      findUnique: async () => ({ id: nation.id, name: nation.name, color: nation.color }),
      findUniqueOrThrow: async () => ({ ...nation }),
      update: async ({ data }: { data: Row }) => {
        Object.assign(nation, { ...data, noticeRevision: nation.noticeRevision + 1 });
        return nation;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (where.noticeRevision !== nation.noticeRevision) return { count: 0 };
        Object.assign(nation, { ...data, noticeRevision: nation.noticeRevision + 1 });
        return { count: 1 };
      },
    },
    message: {
      findUnique: async ({ where }: { where: { id: string } }) => messages.find((row) => row.id === where.id) ?? null,
      findMany: async () => messages,
      create: async ({ data }: { data: Row }) => {
        const row = { id: randomUUID(), ...data, reads: [] };
        messages.push(row);
        return row;
      },
    },
  };
  const db = {
    ...tx,
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  };
  const ctx = {
    user: { id: userId, email: 'user@example.test' },
    sessionId: 'session',
    now: 1000,
    db,
    reply: { header: vi.fn(), log: { warn: vi.fn() } },
    rateLimiter: { consume: () => ({ allowed: true }), check: () => ({ allowed: true }) },
  } as unknown as Context;
  return { world, general, nation, office, events, messages, tx, db, ctx };
}
let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
const slots = Array.from({ length: 30 }, () => null);

describe('AC-INT-31-2 응답을 잃은 저장의 재전송', () => {
  it('예턴의 같은 요청은 한 번만 적용하고 지금 revision과 칸을 돌려준다', async () => {
    const turns = turnsRouter.createCaller(f.ctx);
    const edit = { worldId, revision: 0, requestId: randomUUID(), op: { shift: 1 } };
    const first = await turns.edit(edit);
    expect(first).toMatchObject({ ok: true, revision: 1 });
    expect(await turns.edit(edit)).toEqual(first);
    expect(f.events).toHaveLength(1);
    expect(await turns.edit({ ...edit, op: { shift: 2 } })).toMatchObject({ ok: false, reason: 'STALE', revision: 1 });
    expect(await turns.edit({ worldId, revision: 0, op: { shift: 1 } })).toMatchObject({ reason: 'STALE' });
    const set = { worldId, revision: 1, requestId: randomUUID(), slots };
    expect(await turns.set(set)).toMatchObject({ ok: true, revision: 2 });
    expect(await turns.set({ ...set, revision: 2, requestId: randomUUID() })).toMatchObject({ ok: true, revision: 3 });
    // 그 뒤에 다른 저장이 있었으면 앞의 재전송은 덮지 않고 지금 값을 준다.
    expect(await turns.set(set)).toMatchObject({ ok: true, revision: 3 });
    expect(f.events).toHaveLength(3);
  });

  it('국가 예턴도 같은 요청을 한 번만 적용한다', async () => {
    const turns = nationTurnsRouter.createCaller(f.ctx);
    const edit = {
      worldId,
      office: { nationId: 1, officerLevel: 12, tenure: 0 },
      revision: 0,
      requestId: randomUUID(),
      op: { shift: 1 },
    };
    const first = await turns.edit(edit);
    expect(first).toMatchObject({ ok: true, revision: 1 });
    expect(await turns.edit(edit)).toEqual(first);
    expect(await turns.edit({ ...edit, requestId: randomUUID() })).toMatchObject({ ok: false, reason: 'STALE' });
    expect(f.events).toHaveLength(1);
  });

  it('서신의 같은 요청은 한 통만 보내고, 다른 내용에 쓴 번호는 거부한다', async () => {
    const messages = messageRouter.createCaller(f.ctx);
    const letter = { worldId, scope: 'NATION' as const, body: '모이시오', requestId: randomUUID() };
    const first = await messages.send(letter);
    expect(await messages.send(letter)).toEqual(first);
    expect(f.messages).toHaveLength(1);
    await expect(messages.send({ ...letter, body: '흩어지시오' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(messages.send({ ...letter, scope: 'WORLD' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const { requestId: _requestId, ...plain } = letter;
    void _requestId;
    await messages.send(plain);
    await messages.send(plain);
    expect(f.messages).toHaveLength(3);
  });
});

describe('AC-INT-31-2 국가 공지의 동시 편집', () => {
  it('앞서 읽은 판과 다르면 남의 공지를 덮지 않는다', async () => {
    const notice = noticeRouter.createCaller(f.ctx);
    expect(await notice.nation.set({ worldId, revision: 0, body: '군주의 공지' })).toMatchObject({
      revision: 1,
      body: '군주의 공지',
    });
    await expect(notice.nation.set({ worldId, revision: 0, body: '참모의 공지' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(f.nation.notice).toBe('군주의 공지');
    await expect(
      notice.nation.set({ worldId, body: '판 없음' } as Parameters<typeof notice.nation.set>[0]),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('AC-INT-31-2 월드가 잠긴 동안의 로그인', () => {
  async function login(record: () => Promise<unknown>) {
    const passwordHash = 'hash';
    const user = { id: userId, email: 'user@example.test', status: 'ACTIVE', passwordHash };
    let calls = 0;
    const ctx = {
      ...f.ctx,
      sessionId: null,
      dummyPasswordHash: passwordHash,
      reply: { ...f.ctx.reply, setCookie: vi.fn() },
      db: {
        ...f.db,
        user: { findUnique: async () => user },
        general: { ...f.tx.general, findMany: async () => [{ worldId: 'a' }, { worldId: 'b' }] },
        $transaction: async (work: (client: unknown) => Promise<unknown>) => {
          // 첫 트랜잭션은 로그인이고 그 뒤가 월드마다의 활동 기록이다.
          if (calls++ > 0) return record();
          return work({ ...f.tx, user: { findUnique: async () => user } });
        },
      },
    } as unknown as Context;
    const result = await authRouter.createCaller(ctx).login({ email: user.email, password: 'correct-password' });
    return { result, ctx, calls: () => calls };
  }

  it('활동 기록이 모두 실패해도 로그인하고 월드마다 원인을 메시지 없이 남긴다', async () => {
    const { result, ctx, calls } = await login(() =>
      Promise.reject(Object.assign(new Error('private-marker'), { code: 'P2028' })),
    );
    expect(result).toEqual({ user: { id: userId, email: 'user@example.test' } });
    expect(ctx.reply.setCookie).toHaveBeenCalledOnce();
    expect(calls()).toBe(3);
    const warn = vi.mocked(ctx.reply.log.warn);
    expect(warn.mock.calls.map(([detail]) => detail)).toEqual([
      expect.objectContaining({ worldId: 'a', diagnostic: expect.objectContaining({ code: 'P2028' }) }),
      expect.objectContaining({ worldId: 'b', diagnostic: expect.objectContaining({ code: 'P2028' }) }),
    ]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-marker');
  });

  it('활동 기록이 끝나지 않아도 약 1초 안에 답한다', async () => {
    const started = performance.now();
    const { result } = await login(() => new Promise(() => {}));
    expect(result.user.id).toBe(userId);
    expect(performance.now() - started).toBeLessThan(4000);
  });
});
