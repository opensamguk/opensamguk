import type { AffairBoard, InvasionLevelName, SimpleAffair } from '@opensamguk/shared';
import { publicImageUrl } from '@opensamguk/shared/public-images';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import styles from '../contest/Contest.module.css';
import { Loaded } from '../contest/TournamentPage';
import { actorOf, useContestRequest } from '../contest/useContestRequest';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC, useTRPCClient } from '../trpc';
import { AffairsView } from './AffairsView';

const route = getRouteApi('/w/$worldId/affairs');
const icon = publicImageUrl('apps/web/src/art/ui/han/icon-affairs.webp');
const DONE: Record<SimpleAffair, string> = {
  buyUnique: '무작위 유니크를 샀습니다. 명령을 실행한 뒤 받습니다.',
  vacation: '휴가를 냈습니다.',
  retreat: '가까운 도시로 돌아왔습니다.',
  leave: '장수를 지웠습니다.',
  uprise: '거병했습니다.',
};

/** 기다리는 요청이 있으면 자주, 없으면 드물게 다시 읽는다. */
export const affairPollMs = (board: { enabled: boolean; pending?: unknown[] } | undefined) =>
  board?.enabled && (board.pending?.length ?? 0) > 0 ? 2_000 : 60_000;

export function AffairsPage() {
  const { worldId } = route.useParams();
  const trpc = useTRPC();
  const api = useTRPCClient();
  const query = useQuery({
    ...trpc.affair.status.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: (state) => affairPollMs(state.state.data),
  });
  const { busy, notice, send } = useContestRequest(worldId, 'affair', actorOf(query.data));
  type Action = Parameters<typeof api.affair.submit.mutate>[0]['action'];
  const act = (board: AffairBoard, action: Action, done: string) =>
    send(
      JSON.stringify(action),
      (requestId) =>
        api.affair.submit.mutate({ worldId, requestId, expectedGeneralId: board.me?.generalId ?? 0, action }),
      done,
    );
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <img src={icon} alt="" width={48} height={48} />
        <h1>신상</h1>
      </header>
      <Loaded query={query} title="신상">
        {(board: AffairBoard) => (
          <AffairsView
            board={board}
            busy={busy}
            notice={notice}
            worldId={worldId}
            actions={{
              simple: (type) => void act(board, { type }, DONE[type]),
              drop: (item) =>
                void act(board, { type: 'dropItem', slot: item.slot, itemKey: item.key }, '장비를 버렸습니다.'),
              checkOwner: (generalId) => void act(board, { type: 'checkOwner', generalId }, '주인을 알아냈습니다.'),
              portrait: (portraitId) => void act(board, { type: 'portrait', portraitId }, '초상을 바꿨습니다.'),
              invade: (level: InvasionLevelName) =>
                void act(board, { type: 'invade', level }, '이민족이 중원으로 쳐들어왔습니다.'),
              repick: (choice) => void act(board, { type: 'repick', ...choice }, '장수를 다시 골랐습니다.'),
            }}
          />
        )}
      </Loaded>
    </div>
  );
}
