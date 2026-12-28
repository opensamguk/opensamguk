// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PastPlay, PastPlayDetail } from './PastPlaysPage';

const api = vi.hoisted(() => ({ me: vi.fn(), list: vi.fn(), detail: vi.fn(), invalidate: vi.fn() }));
const client = {
  auth: { me: { query: api.me } },
  account: {
    pastPlays: { query: () => api.list() },
    pastPlay: { query: (input: { worldId: string }) => api.detail(input) },
  },
};
const router = { invalidate: api.invalidate };
vi.mock('../trpc', () => ({ useTRPCClient: () => client }));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
const { PastPlaysPage } = await import('./PastPlaysPage');

const play = (worldId: string, extra: Partial<PastPlay> = {}): PastPlay => ({
  worldId,
  worldName: `${worldId} 기수`,
  scenarioTitle: '군웅할거',
  startedAt: '2026-11-01T00:00:00Z',
  endedAt: '2026-12-01T00:00:00Z',
  endedYear: 201,
  endedMonth: 4,
  winnerName: '위',
  won: true,
  name: '조조',
  nation: { name: '위', color: '#336699' },
  officerLevel: 12,
  experience: 12000,
  dedication: 9000,
  wins: 31,
  captures: 5,
  stratagemSuccesses: 2,
  ...extra,
});
const detail: PastPlayDetail = {
  portraitId: null,
  officerTitle: '승상',
  stats: { leadership: 96, strength: 72, intel: 91, politics: 94, charm: 96 },
  age: 45,
  traits: ['패권', '신산'],
  gold: 1000,
  rice: 2000,
  crew: 7000,
  items: ['의천검'],
  battle: { engagements: 40, wins: 31, losses: 9, kills: 120000, casualties: 40000 },
  logs: [{ year: 201, month: 4, text: '천하를 통일했습니다.' }],
  battleLogs: [],
};
const show = () => render(<PastPlaysPage viewerId="u1" />);
beforeEach(() => {
  vi.resetAllMocks();
  api.me.mockResolvedValue({ user: { id: 'u1' } });
});
afterEach(cleanup);

describe('지난 플레이 기록 (AC-INT-32-6)', () => {
  it('끝난 월드를 고르면 그 월드의 능력, 장비, 전적, 기록을 보인다', async () => {
    api.list.mockResolvedValue([
      play('첫'),
      play('둘째', { name: '유비', nation: null, won: false, winnerName: null }),
    ]);
    api.detail.mockResolvedValue(detail);
    show();
    expect(await screen.findByText('의천검')).toBeTruthy();
    expect(screen.getByText('패권, 신산')).toBeTruthy();
    expect(screen.getByText('40전 31승 9패, 처치 120,000, 손실 40,000')).toBeTruthy();
    expect(screen.getByText('201년 4월, 천하를 통일했습니다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /둘째 기수/ }));
    expect(await screen.findByText(/승자 없음/)).toBeTruthy();
    expect(api.detail).toHaveBeenLastCalledWith({ worldId: '둘째' });
  });
  it('창으로 돌아왔을 때 계정이 바뀌었으면 앞 계정의 기록을 바로 가리고 새 자료도 쓰지 않는다', async () => {
    api.list.mockResolvedValue([play('첫')]);
    api.detail.mockResolvedValue(detail);
    show();
    expect(await screen.findByText('의천검')).toBeTruthy();
    // 다른 탭에서 계정을 바꿨다. 답이 오기 전에도 앞 기록은 보이지 않는다.
    api.me.mockResolvedValue({ user: { id: 'u2' } });
    api.list.mockResolvedValue([play('남의 월드')]);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(screen.queryByText('의천검')).toBeNull();
    expect(screen.queryByText(/첫 기수/)).toBeNull();
    await waitFor(() => expect(api.invalidate).toHaveBeenCalled());
    expect(screen.queryByText(/남의 월드/)).toBeNull();
  });
  it('같은 계정으로 돌아오면 다시 읽어 보인다', async () => {
    api.list.mockResolvedValue([play('첫')]);
    api.detail.mockResolvedValue(detail);
    show();
    expect(await screen.findByText('의천검')).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText('의천검')).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(2);
  });
  it('기록이 없으면 언제 생기는지 알린다', async () => {
    api.list.mockResolvedValue([]);
    show();
    expect(await screen.findByText('아직 끝난 월드가 없습니다')).toBeTruthy();
    expect(api.detail).not.toHaveBeenCalled();
  });
});
