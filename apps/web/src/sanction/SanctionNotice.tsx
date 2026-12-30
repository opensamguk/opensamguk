import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { publicFailure } from '../auth/credentials';
import { useTRPC, useTRPCClient } from '../trpc';
import styles from './SanctionNotice.module.css';

const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short' });
const viewerKey = ['sanction-viewer'] as const;

// 계정 확인 중에는 이전 계정의 사유를 표시하지 않는다.
// link는 카드를 놓을 자리가 없는 낮은 화면에서 카드 대신 보일 한 줄이다. 카드와 함께만 나온다.
export function SanctionNotice({ worldId, link }: { worldId: string; link?: (failed: boolean) => ReactNode }) {
  const trpc = useTRPC(),
    client = useTRPCClient(),
    queryClient = useQueryClient(),
    router = useRouter();
  const identity = useQuery({
    queryKey: viewerKey,
    queryFn: ({ signal }) => client.auth.me.query(undefined, { signal }),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  // 가드 쿼리를 active로 만들면 SSE 재조회가 진행 중인 라우트 검사를 취소한다.
  // 캐시만 구독해 같은 월드 안의 이동에서도 가드가 확인한 계정 변경을 즉시 숨긴다.
  const guarded = useSyncExternalStore(
    (notify) => {
      let live = true;
      const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (event.query.queryHash !== hashKey(trpc.auth.me.queryKey())) return;
        // 상태를 바꾸는 갱신·제거는 곧바로 알려 이전 계정의 사유를 같은 틱에 숨긴다. 관찰자 이벤트는 상태를 바꾸지 않는다.
        if (event.type === 'updated' || event.type === 'removed') notify();
        // added는 다른 화면의 useQuery가 렌더 중에 쿼리를 만들 때 그 렌더 안에서 온다. 렌더가 끝난 뒤 알린다.
        else if (event.type === 'added')
          queueMicrotask(() => {
            if (live) notify();
          });
      });
      return () => {
        live = false;
        unsubscribe();
      };
    },
    () => queryClient.getQueryState<Awaited<ReturnType<typeof client.auth.me.query>>>(trpc.auth.me.queryKey()),
  );
  const viewerId = identity.data?.user?.id;
  const guardedViewerId = guarded?.data?.user?.id;
  useEffect(() => {
    const refresh = () => void queryClient.invalidateQueries({ queryKey: viewerKey });
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [queryClient]);
  useEffect(() => {
    if (!identity.data || guarded?.status !== 'success' || guardedViewerId === viewerId) return;
    if (guarded.dataUpdatedAt >= identity.dataUpdatedAt) void queryClient.invalidateQueries({ queryKey: viewerKey });
    else void router.invalidate();
  }, [
    identity.data,
    identity.dataUpdatedAt,
    guarded?.status,
    guarded?.dataUpdatedAt,
    guardedViewerId,
    viewerId,
    queryClient,
    router,
  ]);
  if (identity.isFetching || guarded?.fetchStatus === 'fetching') return null;
  if (identity.isError)
    return (
      <>
        <section className={styles.notice} data-sanction aria-label="제재 상태 확인">
          <p role="alert">계정 정보를 불러오지 못했습니다.</p>
          <button type="button" onClick={() => void identity.refetch()}>
            다시 확인
          </button>
        </section>
        {link?.(true)}
      </>
    );
  if (guarded?.status !== 'success' || guardedViewerId !== viewerId) return null;
  return viewerId ? <ViewerNotice key={viewerId} viewerId={viewerId} worldId={worldId} link={link} /> : null;
}

function ViewerNotice({
  viewerId,
  worldId,
  link,
}: {
  viewerId: string;
  worldId: string;
  link?: ((failed: boolean) => ReactNode) | undefined;
}) {
  const client = useTRPCClient(),
    trpc = useTRPC(),
    queryClient = useQueryClient(),
    router = useRouter();
  const queryKey = ['sanction-notice', viewerId, worldId] as const;
  const mine = useQuery({
    queryKey,
    staleTime: 0,
    retry: false,
    placeholderData: () => undefined,
    queryFn: async ({ signal }) => {
      // 같은 HTTP 배치의 서버 세션으로 본인과 제재를 함께 확인한다.
      const [identity, items] = await Promise.all([
        client.auth.me.query(undefined, { signal }),
        client.sanction.mine.query(undefined, { signal }),
      ]);
      if (identity.user?.id !== viewerId) {
        void queryClient.invalidateQueries({ queryKey: viewerKey });
        void queryClient.invalidateQueries({ queryKey: trpc.auth.me.queryKey() }, { cancelRefetch: false });
        void router.invalidate();
        throw new Error('로그인한 계정이 바뀌었습니다. 화면을 새로 불러와 주세요.');
      }
      return { viewerId, items };
    },
  });
  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'error') return;
        const failure = publicFailure(event.action.error);
        if (failure?.code === 'FORBIDDEN' && failure.reason === null)
          void queryClient.invalidateQueries({ queryKey: ['sanction-notice', viewerId, worldId] });
      }),
    [queryClient, viewerId, worldId],
  );
  const sanctions = mine.data?.viewerId === viewerId ? mine.data.items.filter((item) => item.worldId === worldId) : [];
  const expiry = sanctions
    .flatMap((item) => (item.expiresAt ? [Date.parse(item.expiresAt)] : []))
    .sort((a, b) => a - b)[0];
  useEffect(() => {
    if (expiry === undefined || !Number.isFinite(expiry)) return;
    const timeout = window.setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: ['sanction-notice', viewerId, worldId] }),
      Math.min(2_147_483_647, Math.max(30_000, expiry - Date.now() + 1000)),
    );
    return () => window.clearTimeout(timeout);
  }, [expiry, mine.dataUpdatedAt, queryClient, viewerId, worldId]);
  if (mine.isFetching || mine.isPending) return null;
  if (mine.isError)
    return (
      <>
        <section className={styles.notice} data-sanction aria-label="제재 상태 확인">
          <p role="alert">제재 상태를 불러오지 못했습니다.</p>
          <button type="button" disabled={mine.isFetching} onClick={() => void mine.refetch()}>
            다시 확인
          </button>
        </section>
        {link?.(true)}
      </>
    );
  if (!sanctions.length) return null;
  return (
    <>
      <section
        className={styles.notice}
        data-sanction
        aria-label="이 월드의 이용 제한"
        role="status"
        aria-live="polite"
      >
        <h2>이 월드의 이용이 제한됐습니다</h2>
        {sanctions.map((item, index) => (
          <dl key={index}>
            <dt>사유</dt>
            <dd>{item.reason}</dd>
            <dt>기한</dt>
            <dd>
              {item.expiresAt ? (
                <time dateTime={item.expiresAt} title={item.expiresAt}>
                  {date.format(new Date(item.expiresAt))} (한국 시각)
                </time>
              ) : (
                '기한 없음'
              )}
            </dd>
          </dl>
        ))}
        <p>이 월드에서는 변경 요청을 보낼 수 없습니다. 보는 것과 다른 월드는 계속 이용할 수 있습니다.</p>
        <button type="button" disabled={mine.isFetching} onClick={() => void mine.refetch()}>
          제재 상태 다시 확인
        </button>
      </section>
      {link?.(false)}
    </>
  );
}
