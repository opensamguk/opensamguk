// @vitest-environment jsdom
import type { AppRouter } from '@opensamguk/server/router';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { afterEach, expect, it } from 'vitest';
import type { NationView } from '../game/types';
import { TRPCProvider, useTRPC } from '../trpc';
import { RecruitmentNotice } from './RecruitmentNotice';

afterEach(cleanup);

it('저장하는 동안 글을 고치지 못하고, 저장 전에 떠난 조회가 늦게 와도 옛 글로 되돌리지 않는다', async () => {
  const row = (recruitmentNotice: string) => ({ id: 1, canEditRecruitmentNotice: true, recruitmentNotice });
  const reads: Array<(data: unknown) => void> = [];
  let finish!: (data: unknown) => void;
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        const answer = (data: unknown) => {
          observer.next({ result: { type: 'data', data } });
          observer.complete();
        };
        if (op.path === 'nation.get') reads.push(answer);
        else finish = answer;
      });
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Page() {
    const nation = useQuery(useTRPC().nation.get.queryOptions({ worldId: 'w', nationId: 1 }));
    return nation.data ? <RecruitmentNotice worldId="w" nation={nation.data as unknown as NationView} /> : null;
  }
  render(
    <QueryClientProvider client={queries}>
      <TRPCProvider trpcClient={createTRPCClient<AppRouter>({ links: [link] })} queryClient={queries}>
        <Page />
      </TRPCProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(reads).toHaveLength(1));
  await act(async () => reads[0]!(row('옛 글')));
  fireEvent.click(await screen.findByRole('button', { name: '권유문 고치기' }));
  const box = screen.getByLabelText<HTMLTextAreaElement>('공개 권유문');
  fireEvent.change(box, { target: { value: '새 글' } });
  act(() => void queries.invalidateQueries());
  await waitFor(() => expect(reads).toHaveLength(2));
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(box.readOnly).toBe(true));
  await act(async () => finish({ recruitmentNotice: '새 글' }));
  await act(async () => reads[1]!(row('옛 글')));
  expect(await screen.findByText('새 글')).toBeTruthy();
  expect(screen.queryByText('옛 글')).toBeNull();
});
