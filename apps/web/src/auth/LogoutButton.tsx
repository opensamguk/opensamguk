import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { clearDrafts } from '../messages/drafts';
import { unsubscribeBrowser } from '../notifications/pushSubscription';
import { useTRPC } from '../trpc';

export function LogoutButton({ className }: { className?: string | undefined }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const logout = useMutation({
    ...trpc.auth.logout.mutationOptions(),
    onSuccess: async () => {
      // 서버는 이 로그인의 알림 등록을 지운다. 브라우저 쪽 구독도 끊되, 못 끊거나 늦어도 로그아웃은 마친다.
      await Promise.race([unsubscribeBrowser().catch(() => {}), new Promise((done) => setTimeout(done, 2_000))]);
      queryClient.clear();
      clearDrafts();
      queryClient.setQueryData(trpc.auth.me.queryKey(), { user: null });
      await navigate({ to: '/login', replace: true });
    },
  });

  return (
    <button
      type="button"
      className={className}
      disabled={logout.isPending}
      onClick={() => logout.mutate()}
      title={logout.isError ? '로그아웃하지 못했습니다. 다시 누르세요' : undefined}
    >
      {logout.isError ? '로그아웃 다시 시도' : '로그아웃'}
    </button>
  );
}
