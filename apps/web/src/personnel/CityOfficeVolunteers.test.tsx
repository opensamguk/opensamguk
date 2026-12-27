// @vitest-environment jsdom
import type { AppRouter } from '@opensamguk/server/router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createTRPCClient, TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TRPCProvider } from '../trpc';
import { CityOfficeVolunteers } from './CityOfficeVolunteers';

const api = { 'personnel.volunteers': vi.fn(), 'personnel.volunteer': vi.fn(), 'personnel.request': vi.fn() };
const board = {
  actorId: 1,
  tick: 0,
  canDecide: false,
  requests: [],
  choices: [
    {
      officerLevel: 4,
      title: '태수',
      reason: null,
      defaultDecision: 'approve',
      defaultReason: 'vacant',
      requestedThisQuarter: false,
    },
  ],
};
const refusal = (message: string) =>
  new TRPCClientError(message, { result: { error: { message, data: { code: 'CONFLICT' } } } } as never);
const ids = () => api['personnel.volunteer'].mock.calls.map(([input]) => input.requestId as string);

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset();
  api['personnel.volunteers'].mockResolvedValue(board);
  const link: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        void Promise.resolve()
          .then(() => api[op.path as keyof typeof api](op.input))
          .then(
            (data) => {
              observer.next({ result: { type: 'data', data } });
              observer.complete();
            },
            (error: Error) => observer.error(TRPCClientError.from(error)),
          );
      });
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <TRPCProvider trpcClient={createTRPCClient<AppRouter>({ links: [link] })} queryClient={queries}>
        <CityOfficeVolunteers worldId="w" />
      </TRPCProvider>
    </QueryClientProvider>,
  );
});
afterEach(cleanup);
const volunteer = async () => {
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: '태수 자원' });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

it('접수만 된 자원은 결과가 나올 때까지 묻고, 거절되면 까닭을 보인 뒤 새 번호로 다시 보낸다', async () => {
  api['personnel.volunteer'].mockImplementation(async ({ requestId }) => ({ status: 'pending', requestId }));
  api['personnel.request'].mockImplementation(async ({ requestId }) => ({
    kind: 'personnel.volunteer',
    state: { status: 'rejected', requestId, code: 'BAD_STATE', message: '이미 임명됐습니다.' },
  }));
  await volunteer();
  expect((await screen.findByRole('alert')).textContent).toBe('이미 임명됐습니다.');
  expect(screen.queryByRole('status')).toBeNull();
  await volunteer();
  await waitFor(() => expect(ids()).toHaveLength(2));
  expect(ids()[1]).not.toBe(ids()[0]);
});
it('서버가 거절한 요청은 새 번호로, 답을 잃은 요청은 같은 번호로 다시 보낸다', async () => {
  api['personnel.volunteer'].mockRejectedValueOnce(refusal('지금은 자원할 수 없습니다.'));
  await volunteer();
  expect((await screen.findByRole('alert')).textContent).toBe('지금은 자원할 수 없습니다.');
  api['personnel.volunteer'].mockRejectedValueOnce(new Error('연결 끊김'));
  await volunteer();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('답을 받지 못했습니다'));
  api['personnel.volunteer'].mockImplementation(async ({ requestId }) => ({ status: 'applied', requestId }));
  await volunteer();
  await waitFor(() => expect(ids()).toHaveLength(3));
  expect(ids()[1]).not.toBe(ids()[0]);
  expect(ids()[2]).toBe(ids()[1]);
});
