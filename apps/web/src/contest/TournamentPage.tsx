import { displayName } from '../game/names';
import type { ContestDisabled } from '@opensamguk/shared';
import { publicImageUrl } from '@opensamguk/shared/public-images';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC, useTRPCClient } from '../trpc';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import styles from './Contest.module.css';
import { TOURNAMENT_TABS } from './contestView';
import { NationBettingDetailView, NationBettingList } from './NationBettingView';
import { TournamentBettingView } from './TournamentBettingView';
import { TournamentBoardView } from './TournamentBoardView';
import { TournamentDetailView, TournamentHistoryList, TournamentRankingsView } from './TournamentRecordsView';
import { actorOf, useContestRequest } from './useContestRequest';

const route = getRouteApi('/w/$worldId/tournament');
const icon = publicImageUrl('apps/web/src/art/ui/han/icon-tournament.webp');

// 경기가 도는 동안에는 다음 경기 간격에 맞춰 다시 읽는다. 처리를 기다리는 요청이 있으면 더 자주 본다.
type Watched = {
  enabled: boolean;
  pending?: unknown[];
  settling?: boolean;
  status?: string;
  current?: { matchSeconds: number } | null;
};
export function contestPollMs(board: Watched | undefined): number {
  if (!board?.enabled || board.status === 'ENDED') return 60_000;
  if ((board.pending?.length ?? 0) > 0 || board.settling) return 2_000;
  return board.current ? Math.min(30_000, Math.max(5_000, board.current.matchSeconds * 1000)) : 30_000;
}

export function Loaded<T extends { enabled: true }>({
  query,
  title,
  children,
}: {
  query: { data: T | ContestDisabled | undefined; isError: boolean; refetch: () => unknown };
  title: string;
  children: (board: T) => ReactNode;
}) {
  if (query.data === undefined)
    return query.isError ? (
      <ErrorState title={`${title} 정보를 불러오지 못했습니다`} onRetry={() => void query.refetch()} />
    ) : (
      <LoadingState />
    );
  if (!query.data.enabled) return <EmptyState title={query.data.reason} />;
  return (
    <>
      {query.isError ? (
        <p className={styles.notice} data-tone="error" role="alert">
          새로 불러오지 못했습니다. 지금 보이는 값이 옛것일 수 있습니다.
        </p>
      ) : null}
      {children(query.data)}
    </>
  );
}

function BoardTab({ worldId }: { worldId: string }) {
  const trpc = useTRPC();
  const api = useTRPCClient();
  const query = useQuery({
    ...trpc.tournament.current.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: (state) => contestPollMs(state.state.data),
  });
  const { busy, notice, send } = useContestRequest(worldId, 'tournament', actorOf(query.data));
  return (
    <Loaded query={query} title="토너먼트">
      {(board) => {
        const expectedGeneralId = board.me?.generalId ?? 0;
        return (
          <TournamentBoardView
            board={board}
            busy={busy}
            notice={notice}
            actions={{
              join: (seq) =>
                void send(
                  `join:${seq}`,
                  (requestId) => api.tournament.join.mutate({ worldId, requestId, expectedGeneralId, seq }),
                  '참가 신청을 마쳤습니다.',
                ),
              setAuto: (enabled) =>
                void send(
                  `auto:${enabled}`,
                  (requestId) => api.tournament.setAuto.mutate({ worldId, requestId, expectedGeneralId, enabled }),
                  enabled ? '자동 신청을 켰습니다.' : '자동 신청을 껐습니다.',
                ),
              start: () =>
                void send(
                  'start',
                  (requestId) => api.tournament.start.mutate({ worldId, requestId }),
                  '대회를 열었습니다.',
                ),
              cancel: (seq) =>
                void send(
                  `cancel:${seq}`,
                  (requestId) => api.tournament.cancel.mutate({ worldId, requestId, seq }),
                  '대회를 멈췄습니다.',
                ),
            }}
          />
        );
      }}
    </Loaded>
  );
}

function BettingTab({ worldId }: { worldId: string }) {
  const trpc = useTRPC();
  const api = useTRPCClient();
  const query = useQuery({
    ...trpc.tournament.betting.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: (state) => contestPollMs(state.state.data),
  });
  const { busy, notice, send } = useContestRequest(worldId, 'tournament', actorOf(query.data));
  return (
    <Loaded query={query} title="우승 베팅">
      {(board) => (
        <TournamentBettingView
          board={board}
          busy={busy}
          notice={notice}
          onBet={(seq, person, amount) =>
            send(
              `bet:${seq}:${person.id}:${amount}`,
              (requestId) =>
                api.tournament.placeBet.mutate({
                  worldId,
                  requestId,
                  expectedGeneralId: board.me?.generalId ?? 0,
                  seq,
                  targetId: person.id,
                  amount,
                }),
              `${displayName(person.name)}에게 금 ${amount.toLocaleString('ko-KR')}을 걸었습니다.`,
            )
          }
        />
      )}
    </Loaded>
  );
}

function NationsTab({ worldId, id }: { worldId: string; id: number | undefined }) {
  const trpc = useTRPC();
  const navigate = route.useNavigate();
  const query = useQuery({
    ...trpc.betting.list.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: 60_000,
  });
  return (
    <Loaded query={query} title="국가 베팅">
      {(board) => {
        const picked = id ?? board.bettings[0]?.id ?? null;
        return (
          <>
            {picked === null ? null : <NationDetail key={picked} worldId={worldId} bettingId={picked} />}
            <NationBettingList
              board={board}
              picked={picked}
              onPick={(next) => void navigate({ search: { tab: 'nations', id: next }, replace: true })}
            />
          </>
        );
      }}
    </Loaded>
  );
}

function NationDetail({ worldId, bettingId }: { worldId: string; bettingId: number }) {
  const trpc = useTRPC();
  const api = useTRPCClient();
  const query = useQuery({
    ...trpc.betting.detail.queryOptions({ worldId, bettingId }),
    retry: retryUnlessClientError,
    refetchInterval: (state) => contestPollMs(state.state.data),
  });
  const { busy, notice, send } = useContestRequest(worldId, 'betting', actorOf(query.data));
  return (
    <Loaded query={query} title="국가 베팅">
      {(board) => (
        <NationBettingDetailView
          board={board}
          busy={busy}
          notice={notice}
          onBet={(selection, amount) =>
            send(
              `nation:${bettingId}:${selection.join('-')}:${amount}`,
              (requestId) =>
                api.betting.place.mutate({
                  worldId,
                  requestId,
                  expectedGeneralId: board.me?.generalId ?? 0,
                  bettingId,
                  selection,
                  amount,
                }),
              `유산 포인트 ${amount.toLocaleString('ko-KR')}을 걸었습니다.`,
            )
          }
        />
      )}
    </Loaded>
  );
}

function RankingsTab({ worldId }: { worldId: string }) {
  const trpc = useTRPC();
  const query = useQuery({ ...trpc.tournament.rankings.queryOptions({ worldId }), retry: retryUnlessClientError });
  if (query.data) return <TournamentRankingsView rankings={query.data} />;
  return query.isError ? (
    <ErrorState title="토너먼트 랭킹을 불러오지 못했습니다" onRetry={() => void query.refetch()} />
  ) : (
    <LoadingState />
  );
}

function HistoryTab({ worldId, id }: { worldId: string; id: number | undefined }) {
  const trpc = useTRPC();
  const api = useTRPCClient();
  const navigate = route.useNavigate();
  const list = useInfiniteQuery({
    queryKey: [...trpc.tournament.history.queryKey({ worldId }), 'pages'],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      api.tournament.history.query({ worldId, ...(pageParam === undefined ? {} : { before: pageParam }) }),
    getNextPageParam: (page) => page.next ?? undefined,
    retry: retryUnlessClientError,
  });
  const board = useQuery({ ...trpc.tournament.current.queryOptions({ worldId }), retry: retryUnlessClientError });
  const rows = list.data?.pages.flatMap((page) => page.rows) ?? [];
  const seq = id ?? rows[0]?.seq;
  const detail = useQuery({
    ...trpc.tournament.detail.queryOptions({ worldId, seq: seq ?? 0 }),
    retry: retryUnlessClientError,
    enabled: seq !== undefined,
  });
  if (!list.data)
    return list.isError ? (
      <ErrorState title="지난 대회를 불러오지 못했습니다" onRetry={() => void list.refetch()} />
    ) : (
      <LoadingState />
    );
  const myId = board.data?.enabled ? (board.data.me?.generalId ?? null) : null;
  return (
    <>
      {detail.data ? (
        <TournamentDetailView key={detail.data.seq} detail={detail.data} myId={myId} />
      ) : detail.isError ? (
        <ErrorState title="대회 기록을 불러오지 못했습니다" onRetry={() => void detail.refetch()} />
      ) : null}
      <TournamentHistoryList
        rows={rows}
        picked={seq ?? null}
        onPick={(next) => void navigate({ search: { tab: 'history', id: next }, replace: true })}
        onMore={list.hasNextPage && !list.isFetchingNextPage ? () => void list.fetchNextPage() : null}
      />
    </>
  );
}

export function TournamentPage() {
  const { worldId } = route.useParams();
  const { tab, id } = route.useSearch();
  return (
    <section className={styles.page}>
      <div className={styles.head}>
        <img src={icon} alt="" width={48} height={48} />
        <h1>토너먼트</h1>
      </div>
      <nav className={styles.tabs} aria-label="토너먼트 화면">
        {TOURNAMENT_TABS.map((item) => (
          <Link
            key={item.tab}
            to="/w/$worldId/tournament"
            params={{ worldId }}
            search={{ tab: item.tab }}
            className="kit-tab-h"
            aria-current={item.tab === tab ? 'page' : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {tab === 'board' ? <BoardTab worldId={worldId} /> : null}
      {tab === 'betting' ? <BettingTab worldId={worldId} /> : null}
      {tab === 'nations' ? <NationsTab worldId={worldId} id={id} /> : null}
      {tab === 'rankings' ? <RankingsTab worldId={worldId} /> : null}
      {tab === 'history' ? <HistoryTab worldId={worldId} id={id} /> : null}
    </section>
  );
}
