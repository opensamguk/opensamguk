// @vitest-environment jsdom
// 브라우저의 online·offline 힌트를 실제 window 사건으로 보내려고 jsdom에서 돌린다. EventSource는 아래 FakeSource로 바꾼다.
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageScope } from '../messages/api';
import { readDraft, writeDraft } from '../messages/drafts';
import { trpc } from '../trpc';
import {
  applyWorldEvent,
  DOWN_NOTICE_MS,
  invalidationTargets,
  parseWorldEvent,
  sseUrl,
  WorldEventConnection,
  type EventSourceLike,
  type RealtimeStatus,
  type WorldEvent,
} from './useWorldEvents';

const WORLD = 'w1';
// 메시지 화면(messages/queries.ts)과 같은 생성 키다.
const listKey = (scope: MessageScope) => trpc.message.list.infiniteQueryKey({ worldId: WORLD, scope });
const unreadKey = trpc.message.unread.queryKey({ worldId: WORLD });

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  fail(readyState: 0 | 2) {
    this.readyState = readyState;
    this.onerror?.(new Event('error'));
  }
  emit(kind: string, data = '{}') {
    for (const listener of this.listeners.get(kind) ?? []) listener(new MessageEvent(kind, { data }));
  }
}

// 시험이 연 연결은 끝날 때 모두 멈춘다. 연결이 window 힌트를 듣게 되면 다음 시험으로 새지 않게 하려는 것이다.
const opened: WorldEventConnection[] = [];
afterEach(() => {
  for (const connection of opened.splice(0)) connection.stop();
});

function connect(onEvent?: (event: WorldEvent) => void) {
  const sources: FakeSource[] = [];
  const statuses: RealtimeStatus[] = [];
  const events: unknown[] = [];
  const connection = new WorldEventConnection({
    url: '/sse?worldId=w1',
    onEvent: (event) => {
      events.push(event);
      onEvent?.(event);
    },
    onStatus: (status) => statuses.push(status),
    createSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
  });
  connection.start();
  opened.push(connection);
  return { connection, sources, statuses, events, last: () => sources.at(-1)! };
}

const hint = (type: 'online' | 'offline') => window.dispatchEvent(new Event(type));
const active = (sources: FakeSource[]) => sources.filter((source) => !source.closed);

describe('SSE 알림 해석', () => {
  it('알려진 종류만 받고 범위가 맞지 않으면 버린다', () => {
    expect(parseWorldEvent('ready', '')).toEqual({ kind: 'ready' });
    expect(parseWorldEvent('message.new', '{"scope":"NATION"}')).toEqual({ kind: 'message.new', scope: 'NATION' });
    expect(parseWorldEvent('message.new', '{"scope":"SECRET"}')).toBeNull();
    expect(parseWorldEvent('notice.updated', '{"scope":"world"}')).toEqual({ kind: 'notice.updated', scope: 'world' });
    expect(parseWorldEvent('notice.updated', 'not json')).toBeNull();
    expect(parseWorldEvent('unknown', '{}')).toBeNull();
  });

  it('알림 종류마다 계획의 query만 다시 조회하고 메시지 키는 생성된 infinite 키 모양이다', () => {
    expect(invalidationTargets({ kind: 'ready' }, WORLD, trpc)).toBe('all');
    expect(invalidationTargets({ kind: 'message.new', scope: 'PRIVATE' }, WORLD, trpc)).toEqual([
      [['message', 'list'], { input: { worldId: WORLD, scope: 'PRIVATE' }, type: 'infinite' }],
      [['message', 'unread'], { input: { worldId: WORLD }, type: 'query' }],
    ]);
    expect(invalidationTargets({ kind: 'activity.updated' }, WORLD, trpc)).toEqual([
      trpc.records.activity.queryKey({ worldId: WORLD }),
      trpc.records.world.queryKey({ worldId: WORLD }),
    ]);
    expect(invalidationTargets({ kind: 'turn.result' }, WORLD, trpc)).toEqual([
      trpc.equipment.mine.queryKey({ worldId: WORLD }),
      trpc.heritage.benefits.queryKey({ worldId: WORLD }),
      trpc.home.get.queryKey({ worldId: WORLD }),
      trpc.turns.get.queryKey({ worldId: WORLD }),
      trpc.records.general.pathKey(),
      trpc.records.battles.queryKey({ worldId: WORLD }),
      trpc.records.activity.queryKey({ worldId: WORLD }),
      trpc.records.nationEvents.queryKey({ worldId: WORLD }),
      trpc.city.get.queryKey({ worldId: WORLD }),
      trpc.personnel.officers.queryKey({ worldId: WORLD }),
      trpc.campaign.get.queryKey({ worldId: WORLD }),
      trpc.campaign.nationUnits.queryKey({ worldId: WORLD }),
    ]);
    expect(invalidationTargets({ kind: 'monthly.done' }, WORLD, trpc)).toEqual([
      trpc.city.get.queryKey({ worldId: WORLD }),
      trpc.personnel.officers.queryKey({ worldId: WORLD }),
      trpc.equipment.mine.queryKey({ worldId: WORLD }),
      trpc.world.summary.queryKey({ worldId: WORLD }),
      trpc.nation.get.queryKey({ worldId: WORLD }),
      trpc.ranking.nations.queryKey({ worldId: WORLD }),
      trpc.home.get.queryKey({ worldId: WORLD }),
      trpc.world.map.queryKey({ worldId: WORLD }),
      trpc.advice.get.queryKey({ worldId: WORLD }),
      trpc.review.latest.queryKey({ worldId: WORLD }),
      trpc.review.months.queryKey({ worldId: WORLD }),
      trpc.records.world.queryKey({ worldId: WORLD }),
      trpc.records.activity.queryKey({ worldId: WORLD }),
      trpc.records.nation.queryKey({ worldId: WORLD }),
      trpc.records.nationEvents.queryKey({ worldId: WORLD }),
      trpc.campaign.get.queryKey({ worldId: WORLD }),
      trpc.campaign.nationUnits.queryKey({ worldId: WORLD }),
    ]);
    expect(invalidationTargets({ kind: 'notice.updated', scope: 'nation' }, WORLD, trpc)).toEqual([
      trpc.notice.nation.get.queryKey({ worldId: WORLD }),
      trpc.advice.get.queryKey({ worldId: WORLD }),
    ]);
    expect(invalidationTargets({ kind: 'notice.updated', scope: 'world' }, WORLD, trpc)).toEqual([
      trpc.notice.world.list.queryKey({ worldId: WORLD }),
    ]);
    expect(sseUrl('w 1')).toBe('/sse?worldId=w%201');
  });
});

describe('SSE 재조회와 초안', () => {
  const seed = (client: QueryClient) => {
    client.setQueryData(listKey('PRIVATE'), { pages: [], pageParams: [] });
    client.setQueryData(listKey('NATION'), { pages: [], pageParams: [] });
    client.setQueryData(unreadKey, { PRIVATE: 1, NATION: 0, DIPLOMACY: null, WORLD: 0 });
    client.setQueryData(trpc.turns.get.queryKey({ worldId: WORLD }), { actorId: 1, revision: 1, slots: [] });
  };
  const invalidated = (client: QueryClient, key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;

  it.each(['turn.result', 'monthly.done'] as const)('%s가 같은 월드의 도시와 인사부 주재 조회를 갱신한다', (kind) => {
    const client = new QueryClient();
    const same: QueryKey[] = [
      trpc.city.get.queryKey({ worldId: WORLD, cityKey: 1 }),
      trpc.personnel.officers.queryKey({ worldId: WORLD }),
    ];
    const other: QueryKey = trpc.city.get.queryKey({ worldId: 'other', cityKey: 1 });
    for (const key of [...same, other]) client.setQueryData(key, {});
    applyWorldEvent(client, trpc, WORLD, { kind });
    expect(same.map((key) => invalidated(client, key))).toEqual([true, true]);
    expect(invalidated(client, other)).toBe(false);
    client.clear();
  });

  it.each(['turn.result', 'monthly.done'] as const)('AC-INT-32-6 %s가 소속 나라별 국가 사건을 갱신한다', (kind) => {
    const client = new QueryClient();
    const key = (worldId: string) => [...trpc.records.nationEvents.queryKey({ worldId }), 1, 'pages'];
    for (const world of [WORLD, 'other']) client.setQueryData(key(world), {});
    applyWorldEvent(client, trpc, WORLD, { kind });
    expect(invalidated(client, key(WORLD))).toBe(true);
    expect(invalidated(client, key('other'))).toBe(false);
    client.clear();
  });

  it('message.new는 그 범위 목록과 안 읽음 수만 무효화한다', () => {
    const client = new QueryClient();
    seed(client);
    applyWorldEvent(client, trpc, WORLD, { kind: 'message.new', scope: 'PRIVATE' });
    expect(invalidated(client, listKey('PRIVATE'))).toBe(true);
    expect(invalidated(client, unreadKey)).toBe(true);
    expect(invalidated(client, listKey('NATION'))).toBe(false);
    expect(invalidated(client, trpc.turns.get.queryKey({ worldId: WORLD }))).toBe(false);
  });

  it('treaty.new는 조약과 같은 월드의 지도·도시·홈을 다시 읽는다', () => {
    const client = new QueryClient();
    const current: QueryKey[] = [
      trpc.treaty.list.infiniteQueryKey({ worldId: WORLD }),
      trpc.world.map.queryKey({ worldId: WORLD }),
      trpc.city.get.queryKey({ worldId: WORLD, cityKey: 1 }),
      trpc.home.get.queryKey({ worldId: WORLD }),
    ];
    const other: QueryKey[] = [
      trpc.world.map.queryKey({ worldId: 'other' }),
      trpc.city.get.queryKey({ worldId: 'other', cityKey: 1 }),
      trpc.home.get.queryKey({ worldId: 'other' }),
    ];
    for (const key of [...current, ...other]) client.setQueryData(key, {});
    applyWorldEvent(client, trpc, WORLD, { kind: 'treaty.new' });
    expect(current.every((key) => invalidated(client, key))).toBe(true);
    expect(other.some((key) => invalidated(client, key))).toBe(false);
    client.clear();
  });

  it('monthly.done은 그 월드의 월단평과 중원 정세 기록만 무효화한다', () => {
    const client = new QueryClient();
    const other = 'w2';
    const keys = {
      latest: trpc.review.latest.queryKey({ worldId: WORLD }),
      months: trpc.review.months.queryKey({ worldId: WORLD }),
      otherLatest: trpc.review.latest.queryKey({ worldId: other }),
      // 기록 화면이 쓰는 이어 받기 키와 같은 모양이다.
      world: [...trpc.records.world.queryKey({ worldId: WORLD }), 'pages'] as const,
      otherWorld: [...trpc.records.world.queryKey({ worldId: other }), 'pages'] as const,
    };
    for (const key of Object.values(keys)) client.setQueryData(key, null);
    applyWorldEvent(client, trpc, WORLD, { kind: 'monthly.done' });
    expect(invalidated(client, keys.latest)).toBe(true);
    expect(invalidated(client, keys.months)).toBe(true);
    expect(invalidated(client, keys.world)).toBe(true);
    expect(invalidated(client, keys.otherLatest)).toBe(false);
    expect(invalidated(client, keys.otherWorld)).toBe(false);
  });

  // 장수 동향·중원 정세(records.activity scope all · world)와 전투 기록은 기록 칸의 이어 받기 키를 쓴다 (INT-25, INT-26).
  it('턴 결과와 월간 정산은 그 월드의 장수 동향·중원 정세를 두 scope 모두 다시 읽고 전투 기록은 턴 결과에서 읽는다', () => {
    const other = 'w2';
    const keys = {
      all: [...trpc.records.activity.queryKey({ worldId: WORLD, scope: 'all' }), 'pages'] as const,
      world: [...trpc.records.activity.queryKey({ worldId: WORLD, scope: 'world' }), 'pages'] as const,
      battles: [...trpc.records.battles.queryKey({ worldId: WORLD }), 'pages'] as const,
      otherAll: [...trpc.records.activity.queryKey({ worldId: other, scope: 'all' }), 'pages'] as const,
      otherBattles: [...trpc.records.battles.queryKey({ worldId: other }), 'pages'] as const,
    };
    const turn = new QueryClient();
    for (const key of Object.values(keys)) turn.setQueryData(key, null);
    applyWorldEvent(turn, trpc, WORLD, { kind: 'turn.result' });
    expect(invalidated(turn, keys.all)).toBe(true);
    expect(invalidated(turn, keys.world)).toBe(true);
    expect(invalidated(turn, keys.battles)).toBe(true);
    expect(invalidated(turn, keys.otherAll)).toBe(false);
    expect(invalidated(turn, keys.otherBattles)).toBe(false);

    const monthly = new QueryClient();
    for (const key of Object.values(keys)) monthly.setQueryData(key, null);
    applyWorldEvent(monthly, trpc, WORLD, { kind: 'monthly.done' });
    expect(invalidated(monthly, keys.all)).toBe(true);
    expect(invalidated(monthly, keys.world)).toBe(true);
    expect(invalidated(monthly, keys.battles)).toBe(false);
    expect(invalidated(monthly, keys.otherAll)).toBe(false);
  });

  it('ready는 전체를 다시 조회하지만 캐시 밖의 초안은 건드리지 않는다', () => {
    const client = new QueryClient();
    seed(client);
    writeDraft('messages:compose:w1:PRIVATE', { body: '쓰던 글', toGeneralId: 3, toNationId: null });
    writeDraft('messages:compose:w1:NATION:1', { body: '국가에 쓰던 글', toGeneralId: null, toNationId: null });
    writeDraft('notice:edit:w1:1', '고치던 공지');
    applyWorldEvent(client, trpc, WORLD, { kind: 'ready' });
    expect(invalidated(client, listKey('NATION'))).toBe(true);
    expect(invalidated(client, trpc.turns.get.queryKey({ worldId: WORLD }))).toBe(true);
    expect(readDraft('messages:compose:w1:PRIVATE', null)).toEqual({
      body: '쓰던 글',
      toGeneralId: 3,
      toNationId: null,
    });
    expect(readDraft('messages:compose:w1:NATION:1', null)).toMatchObject({ body: '국가에 쓰던 글' });
    expect(readDraft('notice:edit:w1:1', null)).toBe('고치던 공지');
  });

  it('연결로 받은 ready는 인증과 나머지 화면을 나눠 무효화한다', () => {
    const client = new QueryClient();
    seed(client);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const c = connect((event) => applyWorldEvent(client, trpc, WORLD, event));
    c.last().open();
    c.last().emit('ready', '{"kind":"ready"}');
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ predicate: expect.any(Function) });
    expect(invalidate).toHaveBeenCalledWith(
      { queryKey: trpc.auth.me.queryKey(), exact: true },
      { cancelRefetch: false },
    );
    c.connection.stop();
  });

  it('AC-M3-04 ready는 지연 가드를 보존하고 기존 화면·인증의 오래된 응답 뒤 최신 값도 받는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const authKey = trpc.auth.me.queryKey(),
      viewKey = ['delayed-world-view'];
    const authData = (id: string) => ({
      user: { id, email: `${id}@example.invalid`, emailVerified: true, consentRequired: [] },
    });
    let releaseAuth: (value: ReturnType<typeof authData>) => void = () => {},
      releaseView: (value: string) => void = () => {};
    const authResponse = new Promise<ReturnType<typeof authData>>((resolve) => {
      releaseAuth = resolve;
    });
    const viewResponse = new Promise<string>((resolve) => {
      releaseView = resolve;
    });
    let authCalls = 0,
      viewCalls = 0,
      authAborted = false;
    const auth = {
      queryKey: authKey,
      staleTime: Infinity,
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        authCalls++;
        if (authCalls > 1) return Promise.resolve(authData('latest-auth'));
        signal.addEventListener('abort', () => {
          authAborted = true;
        });
        return authResponse;
      },
    };
    const view = {
      queryKey: viewKey,
      staleTime: Infinity,
      queryFn: () => (++viewCalls === 1 ? viewResponse : Promise.resolve('latest-view')),
    };
    client.setQueryData(authKey, authData('cached-auth'));
    client.setQueryData(viewKey, 'cached-view');
    const stopAuth = new QueryObserver(client, auth).subscribe(() => {});
    const stopView = new QueryObserver(client, view).subscribe(() => {});
    const guard = client.fetchQuery({ ...auth, staleTime: 0 });
    const oldView = client.fetchQuery({ ...view, staleTime: 0 });
    void guard.catch(() => undefined);
    void oldView.catch(() => undefined);
    try {
      await vi.waitFor(() => {
        expect(authCalls).toBe(1);
        expect(viewCalls).toBe(1);
      });
      applyWorldEvent(client, trpc, WORLD, { kind: 'ready' });
      expect(client.getQueryState(authKey)?.fetchStatus).toBe('fetching');
      expect(authAborted).toBe(false);
      await vi.waitFor(() => expect(client.getQueryData(viewKey)).toBe('latest-view'));
      releaseView('old-view');
      await Promise.allSettled([oldView]);
      expect(client.getQueryData(viewKey)).toBe('latest-view');
      releaseAuth(authData('old-auth'));
      await expect(guard).resolves.toEqual(authData('old-auth'));
      await vi.waitFor(() => expect(client.getQueryData(authKey)).toEqual(authData('latest-auth')));
      expect(authCalls).toBe(2);
      expect(authAborted).toBe(false);
    } finally {
      releaseAuth(authData('old-auth'));
      releaseView('old-view');
      await Promise.allSettled([guard, oldView]);
      stopAuth();
      stopView();
      client.clear();
    }
  });
});

describe('SSE 연결', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('열리면 연결됨이 되고 알림을 넘긴다', () => {
    const c = connect();
    expect(c.last().url).toBe('/sse?worldId=w1');
    c.last().open();
    c.last().emit('message.new', '{"scope":"PRIVATE"}');
    expect(c.statuses).toEqual(['open']);
    expect(c.events).toEqual([{ kind: 'message.new', scope: 'PRIVATE' }]);
  });

  it('3초 안에 다시 이어지는 끊김은 표시를 바꾸지 않는다', () => {
    const c = connect();
    c.last().open();
    c.last().fail(0);
    vi.advanceTimersByTime(DOWN_NOTICE_MS - 1_000);
    c.last().open();
    vi.advanceTimersByTime(DOWN_NOTICE_MS * 2);
    expect(c.statuses).toEqual(['open']);
  });

  it('3초 넘게 끊기면 다시 잇는 중이 되고 이어지면 돌아온다', () => {
    const c = connect();
    c.last().open();
    c.last().fail(0);
    vi.advanceTimersByTime(DOWN_NOTICE_MS + 1);
    expect(c.statuses).toEqual(['open', 'reconnecting']);
    c.last().open();
    expect(c.statuses).toEqual(['open', 'reconnecting', 'open']);
  });

  it('오류 뒤 readyState가 CONNECTING이면 새 연결을 만들지 않고 브라우저 재시도를 기다린다', () => {
    const c = connect();
    c.last().open();
    c.last().fail(0);
    vi.advanceTimersByTime(60_000);
    expect(c.sources).toHaveLength(1);
    expect(c.sources[0]!.closed).toBe(false);
    expect(c.statuses).toEqual(['open', 'reconnecting']);
  });

  it('첫 연결이 3초 안에 열리지 않아도 다시 잇는 중을 띄운다', () => {
    const c = connect();
    vi.advanceTimersByTime(DOWN_NOTICE_MS + 1);
    expect(c.statuses).toEqual(['reconnecting']);
  });

  it('서버가 닫으면 간격을 늘려 새로 열고 옛 연결의 알림은 버린다', () => {
    const c = connect();
    const first = c.last();
    first.fail(2);
    expect(c.sources).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(c.sources).toHaveLength(2);
    c.last().fail(2);
    vi.advanceTimersByTime(1_000);
    expect(c.sources).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    expect(c.sources).toHaveLength(3);
    first.emit('ready');
    expect(c.events).toEqual([]);
    c.last().open();
    c.last().emit('ready');
    expect(c.events).toEqual([{ kind: 'ready' }]);
  });

  it('멈추면 연결을 닫고 다시 열지 않는다', () => {
    const c = connect();
    c.last().fail(2);
    c.connection.stop();
    vi.advanceTimersByTime(60_000);
    expect(c.sources).toHaveLength(1);
    expect(c.sources[0]!.closed).toBe(true);
    expect(c.statuses).toEqual([]);
  });
});

// 브라우저의 online·offline 사건은 연결이 바뀌었을 수 있다는 힌트일 뿐이다(navigator 값은 믿지 않는다).
// 힌트가 오면 지금 연결을 새 요청 하나로 바꾸고, 상태는 그 새 요청의 실제 open·error·ready만 따른다.
describe('SSE 연결과 브라우저 네트워크 힌트', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('offline 힌트는 상태를 바꾸지 않고 연결을 새 요청 하나로 바꾸며 그 요청이 열리면 연결됨이 그대로다', () => {
    const c = connect();
    const first = c.last();
    first.open();
    hint('offline');
    expect(first.closed).toBe(true);
    expect(c.sources).toHaveLength(2);
    expect(c.statuses).toEqual(['open']);
    // 힌트가 틀렸고 서버에 닿는다. 새 요청이 열리면 기능을 그대로 쓴다.
    c.last().open();
    vi.advanceTimersByTime(DOWN_NOTICE_MS * 2);
    expect(c.statuses).toEqual(['open']);
    c.last().emit('ready');
    expect(c.events).toEqual([{ kind: 'ready' }]);
  });

  it('offline 힌트 뒤 새 요청이 실제로 실패하면 3초 뒤 다시 잇는 중이 되고 서버가 닫았으면 간격 재연결을 한다', () => {
    const c = connect();
    c.last().open();
    hint('offline');
    expect(c.sources).toHaveLength(2);
    c.last().fail(2);
    expect(c.statuses).toEqual(['open']);
    vi.advanceTimersByTime(1_000);
    expect(c.sources).toHaveLength(3);
    expect(active(c.sources)).toHaveLength(1);
    vi.advanceTimersByTime(DOWN_NOTICE_MS - 1_000 - 1);
    expect(c.statuses).toEqual(['open']);
    vi.advanceTimersByTime(1);
    expect(c.statuses).toEqual(['open', 'reconnecting']);
  });

  it('online 힌트는 기다리던 간격 재연결을 미루지 않고 바로 한 번 새로 열며 그 요청의 열림과 ready를 따른다', () => {
    const c = connect();
    c.last().open();
    c.last().fail(2);
    expect(c.sources).toHaveLength(1);
    hint('online');
    expect(c.sources).toHaveLength(2);
    // 취소된 1초 간격 재연결이 하나를 더 만들지 않는다.
    vi.advanceTimersByTime(1_000);
    expect(c.sources).toHaveLength(2);
    c.last().open();
    c.last().emit('ready');
    expect(c.statuses).toEqual(['open']);
    expect(c.events).toEqual([{ kind: 'ready' }]);
  });

  it('online 힌트는 열려 있는 연결을 다시 만들지 않는다', () => {
    const c = connect();
    c.last().open();
    hint('online');
    expect(c.sources).toHaveLength(1);
    expect(c.last().closed).toBe(false);
    expect(c.statuses).toEqual(['open']);
  });

  it('힌트로 바꾼 뒤 옛 연결의 늦은 열림·오류·알림은 무시한다', () => {
    const c = connect();
    const old = c.last();
    old.open();
    hint('offline');
    expect(c.sources).toHaveLength(2);
    old.emit('ready');
    old.fail(2);
    vi.advanceTimersByTime(60_000);
    expect(c.events).toEqual([]);
    expect(c.sources).toHaveLength(2);
    // 새 요청이 열리지 않아 3초 뒤 다시 잇는 중이다. 옛 연결이 늦게 열려도 되돌리지 않는다.
    expect(c.statuses).toEqual(['open', 'reconnecting']);
    old.open();
    expect(c.statuses).toEqual(['open', 'reconnecting']);
  });

  it('닫힌 연결의 오류가 거듭 와도 간격 재연결은 하나만 기다린다', () => {
    const c = connect();
    const first = c.last();
    first.open();
    first.fail(2);
    first.fail(2);
    vi.advanceTimersByTime(60_000);
    expect(c.sources).toHaveLength(2);
    expect(active(c.sources)).toEqual([c.last()]);
  });

  it('멈춘 뒤에는 브라우저 힌트와 남은 타이머가 아무것도 만들지 않는다', () => {
    const c = connect();
    c.last().fail(2);
    c.connection.stop();
    hint('offline');
    hint('online');
    vi.advanceTimersByTime(60_000);
    expect(c.sources).toHaveLength(1);
    expect(c.statuses).toEqual([]);
    expect(c.events).toEqual([]);
  });

  it('같은 힌트가 거듭 와도 살아 있는 연결은 하나이고 ready는 그 연결에서 한 번만 받는다', () => {
    const c = connect();
    c.last().open();
    hint('offline');
    hint('offline');
    expect(c.sources.length).toBeGreaterThan(1);
    expect(active(c.sources)).toEqual([c.last()]);
    hint('online');
    expect(active(c.sources)).toEqual([c.last()]);
    c.last().open();
    for (const source of c.sources) source.emit('ready');
    expect(c.events).toEqual([{ kind: 'ready' }]);
  });
});
