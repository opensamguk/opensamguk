// @vitest-environment jsdom
import type { AppRouter } from '@opensamguk/server/router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { afterEach, expect, it, vi } from 'vitest';
import { TRPCProvider } from '../trpc';
import { NationBoard } from './NationBoard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('기밀실에서 고른 그림은 회의실이나 다른 댓글로 옮겨 가지 않고, 준비하는 동안 등록을 막는다', async () => {
  const ready: Array<() => void> = [];
  vi.stubGlobal(
    'createImageBitmap',
    () => new Promise((done) => ready.push(() => done({ width: 8, height: 8, close: () => {} }))),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
  const write = vi.fn();
  const post = { id: 'p1', title: '작전', body: '본문', imageId: null, replyCount: 0, replies: [], authorName: '조조' };
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        if (op.path === 'nationBoard.write') write(op.input);
        const data = op.path === 'nationBoard.list' ? { items: [post], next: null, canReadConfidential: true } : {};
        observer.next({ result: { type: 'data', data } });
        observer.complete();
      });
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <TRPCProvider trpcClient={createTRPCClient<AppRouter>({ links: [link] })} queryClient={queries}>
        <NationBoard worldId="w" nationId={1} canWrite />
      </TRPCProvider>
    </QueryClientProvider>,
  );
  const choose = async (count: number) => {
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(await screen.findByLabelText('그림'), { target: { files: [file] } });
    await waitFor(() => expect(ready).toHaveLength(count));
  };
  const room = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  await screen.findByRole('button', { name: '기밀실' });
  room('기밀실');
  await choose(1);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '게시물 등록' });
  expect(submit.disabled).toBe(true);
  fireEvent.submit(submit.closest('form')!);
  expect(write).not.toHaveBeenCalled();
  room('회의실');
  await act(async () => ready[0]!());
  await screen.findByLabelText('그림');
  expect(screen.queryByRole('img', { name: '붙일 그림' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '게시물 등록' }).disabled).toBe(false);

  room('댓글 쓰기');
  await choose(2);
  await act(async () => ready[1]!());
  expect(await screen.findByRole('img', { name: '붙일 그림' })).toBeTruthy();
  room('댓글 취소');
  expect(screen.queryByRole('img', { name: '붙일 그림' })).toBeNull();
  fireEvent.change(screen.getByLabelText(/제목/), { target: { value: '제목' } });
  fireEvent.change(screen.getByLabelText(/본문/), { target: { value: '글' } });
  room('게시물 등록');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write.mock.calls[0]![0].content).toEqual({ type: 'post', title: '제목', body: '글' });
});
