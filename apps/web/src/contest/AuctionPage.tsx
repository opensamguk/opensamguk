import { publicImageUrl } from '@opensamguk/shared/public-images';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC, useTRPCClient } from '../trpc';
import { ResourceAuctionView, UniqueAuctionView } from './AuctionView';
import styles from './Contest.module.css';
import { AUCTION_TABS, number } from './contestView';
import { contestPollMs, Loaded } from './TournamentPage';
import { actorOf, useContestRequest } from './useContestRequest';

const route = getRouteApi('/w/$worldId/auction');
const icon = publicImageUrl('apps/web/src/art/ui/han/icon-auction.webp');

export function AuctionPage() {
  const { worldId } = route.useParams();
  const { tab } = route.useSearch();
  const trpc = useTRPC();
  const api = useTRPCClient();
  const [picked, setPicked] = useState<number | null>(null);
  const query = useQuery({
    ...trpc.auction.list.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: (state) => Math.min(15_000, contestPollMs(state.state.data)),
  });
  const detail = useQuery({
    ...trpc.auction.uniqueDetail.queryOptions({ worldId, auctionId: picked ?? 0 }),
    retry: retryUnlessClientError,
    enabled: tab === 'unique' && picked !== null,
    // 남이 값을 올리면 부를 수 있는 값도 바뀐다. 목록과 같은 때에 새로 읽는다.
    refetchInterval: () => Math.min(15_000, contestPollMs(query.data)),
  });
  const { busy, notice, send } = useContestRequest(worldId, 'auction', actorOf(query.data));
  return (
    <section className={styles.page}>
      <div className={styles.head}>
        <img src={icon} alt="" width={48} height={48} />
        <h1>경매장</h1>
      </div>
      <nav className={styles.tabs} aria-label="경매 종류">
        {AUCTION_TABS.map((item) => (
          <Link
            key={item.tab}
            to="/w/$worldId/auction"
            params={{ worldId }}
            search={{ tab: item.tab }}
            className="kit-tab-h"
            aria-current={item.tab === tab ? 'page' : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <Loaded query={query} title="경매">
        {(board) => {
          const expectedGeneralId = board.me?.generalId ?? 0;
          // 연장 요청은 유니크 경매에서만 보낸다.
          const bid = (auctionId: number, amount: number, extend?: boolean) =>
            send(
              `bid:${auctionId}:${amount}:${extend ?? ''}`,
              (requestId) =>
                api.auction.bid.mutate({ worldId, requestId, expectedGeneralId, auctionId, amount, extend }),
              `${auctionId}번 경매에 ${number(amount)}을 불렀습니다.`,
            );
          return tab === 'unique' ? (
            <UniqueAuctionView
              board={board}
              detail={detail.data ?? null}
              detailError={picked !== null && detail.isError ? () => void detail.refetch() : null}
              picked={picked}
              onPick={setPicked}
              busy={busy}
              notice={notice}
              onBid={bid}
              onOpen={(itemKey, amount) =>
                send(
                  `unique:${itemKey}:${amount}`,
                  (requestId) =>
                    api.auction.openUnique.mutate({ worldId, requestId, expectedGeneralId, itemKey, amount }),
                  '유니크 경매를 열었습니다.',
                )
              }
            />
          ) : (
            <ResourceAuctionView
              board={board}
              busy={busy}
              notice={notice}
              onBid={(auction, amount) => bid(auction.id, amount)}
              onOpen={(draft) =>
                send(
                  `open:${JSON.stringify(draft)}`,
                  (requestId) => api.auction.open.mutate({ worldId, requestId, expectedGeneralId, ...draft }),
                  '경매를 열었습니다.',
                )
              }
            />
          );
        }}
      </Loaded>
    </section>
  );
}
