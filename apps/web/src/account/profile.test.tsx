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
  const portrait = { id: 1_000_002, revision: 4 };
  it('사유를 적어야 지우고 막을 수 있다', async () => {
    api.list.mockResolvedValue({
      rows: [{ userId: 'u2', nickname: '봉추', portrait, boardImages: 3, block: null }],
      next: null,
      nextBlocked: null,
    });
    api.manage.mockResolvedValue({ changed: true });
    render(<PortraitReview viewerId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '올린 초상 보기' }));
    const block = await screen.findByRole<HTMLButtonElement>('button', { name: '지우고 막기' });
    expect(block.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('처리 사유'), { target: { value: '남의 얼굴' } });
    fireEvent.click(block);
    // 게시판 그림은 따로 골라야 지운다.
    expect(api.manage).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '게시판에 올린 그림 3장도 지우기' }).checked).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: '네, 막기' }));
    await waitFor(() =>
      expect(api.manage).toHaveBeenCalledWith({
        expectedUserId: 'u1',
        userId: 'u2',
        action: 'block',
        reason: '남의 얼굴',
        portrait,
        deleteBoardImages: false,
      }),
    );
    expect((await screen.findByRole('status')).textContent).toContain('막았습니다');
  });
  it('보는 사이 초상이 바뀌었으면 새 목록을 다시 보고 정하게 한다', async () => {
    const page = (revision: number) => ({
      rows: [{ userId: 'u2', nickname: '봉추', portrait: { ...portrait, revision }, boardImages: 0, block: null }],
      next: null,
      nextBlocked: null,
    });
    api.list.mockResolvedValueOnce(page(4)).mockResolvedValue(page(5));
    api.manage.mockRejectedValueOnce(Object.assign(new Error('초상이 바뀌었습니다.'), { data: { code: 'CONFLICT' } }));
    render(<PortraitReview viewerId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '올린 초상 보기' }));
    fireEvent.change(await screen.findByLabelText('처리 사유'), { target: { value: '남의 얼굴' } });
    fireEvent.click(await screen.findByRole('button', { name: '지우기' }));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    api.manage.mockResolvedValue({ changed: true });
    const again = await screen.findByRole<HTMLButtonElement>('button', { name: '지우기' });
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    await waitFor(() =>
      expect(api.manage).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: 'reset', portrait: { ...portrait, revision: 5 } }),
      ),
    );
  });
  it('초상 없이 게시판 그림만 올린 사용자도 그림을 골라 지우고 막는다', async () => {
    const row = { userId: 'u2', nickname: '봉추', portrait: null, boardImages: 3, block: null };
    api.list.mockResolvedValue({ rows: [row], next: null, nextBlocked: null });
    api.manage.mockResolvedValue({ changed: true });
    render(<PortraitReview viewerId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '올린 초상 보기' }));
    fireEvent.change(screen.getByLabelText('처리 사유'), { target: { value: '광고 그림' } });
    expect(await screen.findByText('초상 없이 게시판 그림만 3장 올렸습니다.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '지우기' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '지우고 막기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '막기' }));
    expect(screen.getByRole('group', { name: '막기 확인' }).textContent).toContain(
      '앞으로 초상과 게시판 그림을 올리지 못하게 막습니다.',
    );
    expect(screen.getByRole('group', { name: '막기 확인' }).textContent).not.toContain('이 초상을 지우고');
    fireEvent.click(screen.getByRole('checkbox', { name: '게시판에 올린 그림 3장도 지우기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 막기' }));
    await waitFor(() =>
      expect(api.manage).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'u2', action: 'block', portrait: null, deleteBoardImages: true }),
      ),
    );
  });
  it('막은 계정도 24명 뒤를 이어서 읽는다', async () => {
    const nextBlocked = { at: '2026-12-01T00:00:00Z', userId: 'u9' };
    const block = { reason: '사유', at: '2026-12-01T00:00:00Z' };
    const rows = [{ userId: 'u9', nickname: '봉추', portrait: null, boardImages: 0, block }];
    api.list.mockResolvedValue({ rows, next: null, nextBlocked });
    render(<PortraitReview viewerId="u1" />);
    fireEvent.click(screen.getByRole('button', { name: '막은 계정 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '더 보기' }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        { blocked: true, before: null, blockedBefore: nextBlocked },
        expect.anything(),
      ),
    );
  });
});
