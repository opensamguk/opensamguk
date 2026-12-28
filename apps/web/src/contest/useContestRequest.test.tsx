// @vitest-environment jsdom
import type { AppRouter } from '@opensamguk/server/router';
import type { ContestRequestState } from '@opensamguk/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRPCProvider } from '../trpc';
import { useContestRequest } from './useContestRequest';

const failure = (code?: string) =>
  code ? new TRPCClientError(code, { result: { error: { data: { code } } } } as never) : new Error('연결 끊김');
const PENDING = { status: 'pending' } as ContestRequestState;
const APPLIED = { status: 'applied' } as ContestRequestState;
const request = vi.fn();
let account = 'u1';

function setup(generalId = 7) {
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        void Promise.resolve()
          .then(() => (op.path === 'auth.me' ? { user: { id: account } } : request(op.input)))
          .then(
            (data) => {
              observer.next({ result: { type: 'data', data } });
              observer.complete();
            },
            (error: Error) => observer.error(TRPCClientError.from(error)),
          );
      });
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>
      <TRPCProvider trpcClient={createTRPCClient<AppRouter>({ links: [link] })} queryClient={queries}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(({ id }) => useContestRequest('w', 'betting', id), {
    wrapper,
    initialProps: { id: generalId },
  });
  return { ...hook, queries };
}
const saved = () => Object.keys(sessionStorage).map((key) => [key, JSON.parse(sessionStorage.getItem(key)!)] as const);
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  request.mockReset();
  account = 'u1';
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('대회, 베팅, 경매, 신상 요청 따라가기', () => {
  it('결과를 받고 화면을 새로 읽을 때까지 잠근다', async () => {
    const { result, queries } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    let fresh!: () => void;
    vi.spyOn(queries, 'invalidateQueries').mockImplementation(() => new Promise((done) => (fresh = done)));
    const submit = vi.fn(async () => APPLIED);
    let sent!: Promise<boolean>;
    act(() => void (sent = result.current.send('bet:3:100', submit, '걸었습니다.')));
    await waitFor(() => expect(result.current.notice?.text).toBe('걸었습니다.'));
    expect(result.current.busy).toBe('bet:3:100');
    // 잠긴 동안 다시 눌러도 보내지 않는다.
    expect(await result.current.send('bet:3:100', submit, '걸었습니다.')).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
    fresh();
    expect(await sent).toBe(true);
    await waitFor(() => expect(result.current.busy).toBeNull());
    expect(saved()).toEqual([]);
  });

  it('20초를 넘겨도 계속 묻고 안내를 바꾸며, 화면을 다시 열면 그 결과부터 묻는다', async () => {
    request.mockResolvedValue(PENDING);
    const first = setup();
    await waitFor(() => expect(first.result.current.busy).toBeNull());
    act(() => void first.result.current.send('bet:3:100', async () => PENDING, '걸었습니다.'));
    await advance(25_000);
    expect(first.result.current.notice?.text).toContain('처리가 늦어지고 있습니다');
    expect(first.result.current.busy).toBe('bet:3:100');
    const asked = request.mock.calls.length;
    await advance(7_000);
    expect(request.mock.calls.length).toBeGreaterThan(asked);
    const [key, open] = saved()[0]!;
    expect(key).toBe('opensamguk.openRequests.v1:u1:w:betting:7');
    first.unmount();

    request.mockReset().mockResolvedValue(APPLIED);
    const second = setup();
    await waitFor(() => expect(second.result.current.notice?.text).toBe('걸었습니다.'));
    expect(request).toHaveBeenCalledWith({ worldId: 'w', requestId: open['bet:3:100'].requestId });
    await waitFor(() => expect(second.result.current.busy).toBeNull());
    expect(saved()).toEqual([]);
  });

  it('답을 잃은 요청이 들어가지 않았으면 같은 번호로 다시 보내게 한다', async () => {
    request.mockRejectedValue(failure('NOT_FOUND'));
    const { result } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    const ids: string[] = [];
    const lost = async (id: string): Promise<ContestRequestState> => {
      ids.push(id);
      throw failure();
    };
    act(() => void result.current.send('bet:3:100', lost, '걸었습니다.'));
    await advance(3_000);
    await waitFor(() => expect(result.current.busy).toBeNull());
    // 늦게 닿을 수도 있으니 들어가지 않았다고 단정하지 않는다.
    expect(result.current.notice?.text).toContain('확인하지 못했습니다');
    act(() => void result.current.send('bet:3:100', async (id) => (ids.push(id), APPLIED), '걸었습니다.'));
    await waitFor(() => expect(result.current.notice?.text).toBe('걸었습니다.'));
    expect(ids[1]).toBe(ids[0]);
  });

  it('AC-INT-32-3 다시 연 화면에서 두 번 못 찾아도 번호를 남기고, 같은 내용은 그 번호로 보낸다', async () => {
    request.mockRejectedValue(failure('NOT_FOUND'));
    const ids: string[] = [];
    const first = setup();
    await waitFor(() => expect(first.result.current.busy).toBeNull());
    act(
      () => void first.result.current.send('bet:3:100', (id) => (ids.push(id), new Promise(() => {})), '걸었습니다.'),
    );
    await waitFor(() => expect(ids).toHaveLength(1));
    first.unmount();

    const second = setup();
    await waitFor(() => expect(request).toHaveBeenCalled());
    await advance(3_000);
    await waitFor(() => expect(second.result.current.busy).toBeNull());
    expect(second.result.current.notice?.text).toContain('확인하지 못했습니다');
    expect(saved()[0]![1]['bet:3:100'].requestId).toBe(ids[0]);
    act(() => void second.result.current.send('bet:3:100', async (id) => (ids.push(id), APPLIED), '걸었습니다.'));
    await waitFor(() => expect(second.result.current.notice?.text).toBe('걸었습니다.'));
    expect(ids[1]).toBe(ids[0]);
    expect(saved()).toEqual([]);
  });

  it('AC-INT-32-3 결과를 모르는 번호는 하루가 지나면 지우고 새 번호로 보낸다', async () => {
    const scope = 'opensamguk.openRequests.v1:u1:w:betting:7';
    const old = { requestId: 'old', done: '걸었습니다.' };
    const day = 24 * 60 * 60_000;
    sessionStorage.setItem(scope, JSON.stringify({ a: { ...old, at: Date.now() - day - 1 } }));
    const { result } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    expect(request).not.toHaveBeenCalled();
    const submit = vi.fn(async () => APPLIED);
    await act(async () => void (await result.current.send('a', submit, '걸었습니다.')));
    expect(submit).not.toHaveBeenCalledWith('old');
    expect(saved()).toEqual([]);
  });

  it('AC-INT-32-3 다시 보낸 요청이 거절돼도 앞서 들어간 요청의 결과를 찾아 알린다', async () => {
    request.mockRejectedValue(failure('NOT_FOUND'));
    const { result } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    const refuse = async (): Promise<ContestRequestState> => {
      throw failure('CONFLICT');
    };
    act(() => void result.current.send('k', async () => Promise.reject(failure()), '됐습니다.'));
    await advance(3_000);
    await waitFor(() => expect(result.current.busy).toBeNull());
    // 앞 요청을 아직 못 찾으면 거절을 알리되 번호는 남긴다.
    act(() => void result.current.send('k', refuse, '됐습니다.'));
    await advance(2_000);
    await waitFor(() => expect(result.current.notice?.text).toBe('CONFLICT'));
    expect(saved()).toHaveLength(1);
    request.mockReset().mockResolvedValue(APPLIED);
    await waitFor(() => expect(result.current.busy).toBeNull());
    act(() => void result.current.send('k', refuse, '됐습니다.'));
    await advance(2_000);
    await waitFor(() => expect(result.current.notice?.text).toBe('됐습니다.'));
    expect(saved()).toEqual([]);
  });

  it('서버가 거절하면 번호를 버리고, 다음에는 새 번호로 보낸다', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    const ids: string[] = [];
    const refuse = async (id: string): Promise<ContestRequestState> => {
      ids.push(id);
      throw failure('CONFLICT');
    };
    for (let i = 0; i < 2; i++) await act(async () => void (await result.current.send('k', refuse, '됐습니다.')));
    expect(result.current.notice?.tone).toBe('error');
    expect(new Set(ids).size).toBe(2);
    expect(saved()).toEqual([]);
  });

  it('장수가 바뀌면 앞 장수의 늦은 답이 새 화면을 잠그거나 안내하지 않는다', async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.busy).toBeNull());
    let answer!: (state: ContestRequestState) => void;
    act(() => void result.current.send('k', () => new Promise((done) => (answer = done)), '옛 장수의 결과'));
    await waitFor(() => expect(result.current.busy).toBe('k'));
    rerender({ id: 8 });
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => answer(APPLIED));
    await advance(100);
    expect(result.current.notice?.text).not.toBe('옛 장수의 결과');
    expect(result.current.busy).toBeNull();
  });
});
