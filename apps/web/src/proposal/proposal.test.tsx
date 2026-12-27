// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Proposal, ProposalBoard, ProposalOption } from './ProposalCard';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  options: vi.fn(),
  create: vi.fn(),
  act: vi.fn(),
  decide: vi.fn(),
  setPolicy: vi.fn(),
  me: vi.fn(),
}));
const client = {
  auth: { me: { query: api.me } },
  worldProposal: { list: { query: api.list }, create: { mutate: api.create }, act: { mutate: api.act } },
  admin: { worldProposal: { decide: { mutate: api.decide }, setPolicy: { mutate: api.setPolicy } } },
};
const query = (key: string, queryFn: (input?: unknown) => unknown) => ({
  queryOptions: (input?: unknown) => ({ queryKey: [key, input], queryFn: () => queryFn(input) }),
  queryKey: () => [key],
});
const trpc = { worldProposal: { list: query('list', api.list), options: query('options', api.options) } };
const router = { invalidate: vi.fn() };
vi.mock('../trpc', () => ({ useTRPC: () => trpc, useTRPCClient: () => client }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useRouter: () => router,
  useRouteContext: () => ({}),
}));
const { ProposalPage } = await import('./ProposalPage');
const { ProposalReview } = await import('../admin/AdminProposals');

const row = (id: string, extra: Partial<Proposal> = {}): Proposal => ({
  id,
  status: 'PENDING',
  requester: '와룡',
  mine: false,
  scenarioTitle: '군웅할거',
  name: `${id} 기수`,
  presetKey: 'standard',
  turnTermMinutes: 60,
  endYear: 201,
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: '2026-12-08T00:00:00Z',
  endorsements: 1,
  endorsed: false,
  reason: null,
  creation: null,
  ...extra,
});
const board = (rows: Proposal[], policy: Partial<ProposalBoard['policy']> = {}): ProposalBoard => ({
  policy: { enabled: true, lifetimeDays: 7, endorsementThreshold: null, ...policy },
  rows: rows.filter((item) => item.status === 'PENDING'),
  results: rows
    .filter((item) => item.status !== 'PENDING')
    .map((item) => ({ ...item, decidedAt: '2026-12-02T00:00:00Z' })),
  nextResult: null,
});
const options: ProposalOption[] = [
  {
    id: 'san10-191',
    title: '군웅할거',
    startYear: 191,
    nations: 10,
    generals: 491,
    suggestedEndYear: 201,
    presets: [
      { key: 'standard', label: '표준', turnTermMinutes: 60 },
      { key: 'fast', label: '빠름', turnTermMinutes: 10 },
    ] as ProposalOption['presets'],
  },
];
const show = (page: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {page}
    </QueryClientProvider>,
  );
beforeEach(() => {
  vi.resetAllMocks();
  api.me.mockResolvedValue({ user: { id: 'admin' } });
  api.options.mockResolvedValue(options);
  for (const change of [api.create, api.act, api.decide, api.setPolicy]) change.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('새 월드 신청 (AC-INT-32-6)', () => {
  it('시나리오와 진행 방식을 골라 신청하면 빈칸은 기본값으로 보낸다', async () => {
    api.list.mockResolvedValue(board([]));
    show(<ProposalPage />);
    fireEvent.change(await screen.findByLabelText('진행 방식'), { target: { value: 'fast' } });
    fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: ' 새 기수 ' } });
    fireEvent.click(screen.getByRole('button', { name: '신청하기' }));
    expect(await screen.findByText('신청했습니다.')).toBeTruthy();
    expect(api.create).toHaveBeenCalledWith({
      profileId: 'san10-191',
      presetKey: 'fast',
      name: '새 기수',
      turnTermMinutes: 10,
      endYear: null,
    });
  });
  it('남의 신청은 한 번 추천하고, 내 신청은 거둔다', async () => {
    api.list.mockResolvedValue(
      board([row('첫'), row('둘째', { endorsed: true }), row('셋째', { mine: true })], { endorsementThreshold: 5 }),
    );
    show(<ProposalPage />);
    expect((await screen.findAllByText(/추천 1\/5명/)).length).toBe(3);
    expect(screen.getByRole('button', { name: '추천함' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '추천하기' }));
    await waitFor(() => expect(api.act).toHaveBeenCalledWith({ id: '첫', action: 'endorse' }));
    await screen.findByText('추천했습니다.');
    fireEvent.click(screen.getByRole('button', { name: '거두기' }));
    await waitFor(() => expect(api.act).toHaveBeenLastCalledWith({ id: '셋째', action: 'withdraw' }));
    expect(screen.queryByLabelText('월드 이름')).toBeNull();
  });
  it('받지 않을 때는 이유를 보이고, 끝난 신청은 결과를 보인다', async () => {
    api.list.mockResolvedValue(
      board(
        [
          row('첫', { status: 'REJECTED', mine: true, reason: '겹치는 기수' }),
          row('둘째', { status: 'RESERVED', creation: { status: 'DONE', worldId: 'w1' } }),
        ],
        { enabled: false },
      ),
    );
    show(<ProposalPage />);
    expect(await screen.findByText('지금은 월드 신청을 받지 않습니다.')).toBeTruthy();
    expect(screen.getByText('거절됐습니다. 사유: 겹치는 기수')).toBeTruthy();
    expect(screen.getByText('받아들여 새 월드를 열었습니다.')).toBeTruthy();
    expect(api.options).not.toHaveBeenCalled();
  });
});

it('처리된 신청이 많아도 기다리는 신청은 모두 보이고, 지난 결과는 이어서 읽는다', async () => {
  const next = { at: '2026-12-02T00:00:00Z', id: '최근' };
  api.list.mockImplementation(async (input: { before: unknown }) =>
    input.before === null
      ? { ...board([row('대기'), row('최근', { status: 'REJECTED' })]), nextResult: next }
      : board([row('대기'), row('예전', { status: 'REJECTED' })]),
  );
  show(<ProposalPage />);
  expect(await screen.findByText(/최근 기수/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '이전 결과' }));
  expect(await screen.findByText(/예전 기수/)).toBeTruthy();
  expect(api.list).toHaveBeenLastCalledWith({ before: next });
  expect(screen.getByText(/대기 기수/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '최근 결과' }));
  expect(await screen.findByText(/최근 기수/)).toBeTruthy();
});

describe('관리자 월드 신청 처리 (AC-INT-32-6)', () => {
  it('받아들이고, 거절은 사유를 적어야 하고, 기준을 바꾼다', async () => {
    api.list.mockResolvedValue(board([row('첫')]));
    show(<ProposalReview viewerId="admin" />);
    fireEvent.click(screen.getByRole('button', { name: '신청 보기' }));
    expect(await screen.findByRole('button', { name: '거절하기' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '받아들이기' }));
    expect(await screen.findByText('받아들였습니다.')).toBeTruthy();
    expect(api.decide).toHaveBeenCalledWith({ id: '첫', action: 'accept', reason: '' });

    fireEvent.change(screen.getByLabelText('거절 사유'), { target: { value: '겹칩니다' } });
    fireEvent.click(await screen.findByRole('button', { name: '거절하기' }));
    expect(await screen.findByText('거절했습니다.')).toBeTruthy();
    expect(api.decide).toHaveBeenLastCalledWith({ id: '첫', action: 'reject', reason: '겹칩니다' });

    fireEvent.change(await screen.findByLabelText('저절로 받아들일 추천 수'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '기준 저장' }));
    await waitFor(() =>
      expect(api.setPolicy).toHaveBeenCalledWith({ enabled: true, lifetimeDays: 7, endorsementThreshold: 3 }),
    );
  });
});
