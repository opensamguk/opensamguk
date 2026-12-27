// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ logout: vi.fn(), navigate: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    auth: { logout: { mutationOptions: () => ({ mutationFn: api.logout }) }, me: { queryKey: () => ['me'] } },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => api.navigate }));
vi.mock('../notifications/pushSubscription', () => ({ unsubscribeBrowser: api.unsubscribe }));
const { LogoutButton } = await import('./LogoutButton');

beforeEach(() => {
  vi.resetAllMocks();
  api.logout.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const press = () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LogoutButton />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
};
const left = () => expect(api.navigate).toHaveBeenCalledWith({ to: '/login', replace: true });

it('로그아웃하면 이 브라우저의 알림 구독도 끊는다', async () => {
  api.unsubscribe.mockResolvedValue(undefined);
  press();
  await waitFor(left);
  expect(api.unsubscribe).toHaveBeenCalledOnce();
});
it('구독을 끊지 못해도 로그아웃은 마친다', async () => {
  api.unsubscribe.mockRejectedValue(new Error('서비스 워커 오류'));
  press();
  await waitFor(left);
});
it('구독 해제가 끝나지 않아도 잠깐만 기다리고 로그아웃을 마친다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.unsubscribe.mockReturnValue(new Promise(() => {}));
  press();
  await waitFor(() => expect(api.unsubscribe).toHaveBeenCalled());
  await vi.advanceTimersByTimeAsync(2_000);
  await waitFor(left);
});
it('로그아웃하지 못했으면 구독을 그대로 둔다', async () => {
  api.logout.mockRejectedValue(new Error('끊김'));
  press();
  await screen.findByRole('button', { name: '로그아웃 다시 시도' });
  expect(api.unsubscribe).not.toHaveBeenCalled();
});
