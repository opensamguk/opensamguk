// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  account: {
    userId: 'u1',
    nickname: null as string | null,
    portraitId: null as number | null,
    portraitBlocked: null as string | null,
  },
  setNickname: vi.fn(),
  setPortrait: vi.fn(),
  removePortrait: vi.fn(),
  me: vi.fn(),
  list: vi.fn(),
  manage: vi.fn(),
  invalidate: vi.fn(),
}));
const router = { invalidate: api.invalidate };
const client = {
  auth: { me: { query: api.me } },
  account: {
    setNickname: { mutate: api.setNickname },
    setPortrait: { mutate: api.setPortrait },
    removePortrait: { mutate: api.removePortrait },
  },
  admin: { portrait: { list: { query: api.list }, manage: { mutate: api.manage } } },
};
const trpc = {
  account: {
    get: {
      queryOptions: () => ({ queryKey: ['account'], queryFn: async () => ({ ...api.account }) }),
      queryKey: () => ['account'],
    },
  },
};
vi.mock('../trpc', () => ({ useTRPCClient: () => client, useTRPC: () => trpc }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router, useRouteContext: () => ({}) }));
const { AccountProfile } = await import('./AccountProfile');
const { PortraitReview } = await import('../admin/AdminPortraits');

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(api.account, { nickname: null, portraitId: null, portraitBlocked: null });
  api.me.mockResolvedValue({ user: { id: 'u1' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AccountProfile viewerId="u1" />
    </QueryClientProvider>,
  );

describe('별명과 초상 (AC-INT-32-6)', () => {
  it('별명을 정한다', async () => {
    api.setNickname.mockResolvedValue({ nickname: '와룡' });
    show();
    fireEvent.change(await screen.findByLabelText('별명'), { target: { value: ' 와룡 ' } });
    fireEvent.click(screen.getByRole('button', { name: '별명 정하기' }));
    expect((await screen.findByRole('status')).textContent).toBe('별명을 정했습니다.');
    expect(api.setNickname).toHaveBeenCalledWith({ expectedUserId: 'u1', nickname: '와룡' });
  });
  it('이미지가 아닌 파일은 보내지 않는다', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')));
    show();
    const file = new File(['<script>'], '얼굴.png', { type: 'image/png' });
    fireEvent.change(await screen.findByLabelText('초상 올리기'), { target: { files: [file] } });
    expect((await screen.findByRole('alert')).textContent).toBe('이미지 파일이 아닙니다.');
    expect(api.setPortrait).not.toHaveBeenCalled();
  });
  it('막힌 계정에는 사유를 보이고 올리기를 감춘다', async () => {
    api.account.portraitBlocked = '부적절한 그림';
    show();
    expect(await screen.findByText(/부적절한 그림/)).toBeTruthy();
    expect(screen.queryByLabelText(/초상 (올리기|바꾸기)/)).toBeNull();
  });
});

describe('관리자 초상 관리 (AC-INT-32-6)', () => {
  it('사유를 적어야 지우고 막을 수 있다', async () => {
    api.list.mockResolvedValue({
      rows: [{ userId: 'u2', nickname: '봉추', portraitId: 1_000_002, block: null }],
      next: null,
    });
    api.manage.mockResolvedValue({ changed: true });
    render(<PortraitReview viewerId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '올린 초상 보기' }));
    const block = await screen.findByRole<HTMLButtonElement>('button', { name: '지우고 막기' });
    expect(block.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('처리 사유'), { target: { value: '남의 얼굴' } });
    fireEvent.click(block);
    await waitFor(() =>
      expect(api.manage).toHaveBeenCalledWith({
        expectedUserId: 'u1',
        userId: 'u2',
        action: 'block',
        reason: '남의 얼굴',
      }),
    );
    expect((await screen.findByRole('status')).textContent).toContain('막았습니다');
  });
});
