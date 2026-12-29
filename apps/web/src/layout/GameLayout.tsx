import { useQueryClient } from '@tanstack/react-query';
import { Outlet, useLocation, useParams } from '@tanstack/react-router';
import { useCallback, useEffect, useRef } from 'react';
import { useTurnCountdown } from '../game/countdown';
import { errorCode } from '../game/errors';
import { useHome, useWorldSummary } from '../game/queries';
import { useAuthorityWatch } from '../messages/authority';
import { NationNoticePopup } from '../messages/NationNotice';
import { RealtimeProvider } from '../realtime/RealtimeContext';
import { useWorldEvents } from '../realtime/useWorldEvents';
import { boardKeys } from './boardKeys';
import { useUnitsAfterTurn } from './unitsAfterTurn';
import type { WorldSummary } from '../game/types';
import { liveRefresh } from '../game/worldWatch';
import { useTRPC } from '../trpc';
import { FirstTurnGuide } from '../onboarding/FirstTurnGuide';
import { MapStage } from '../stage/MapStage';
import { pagePath } from '../stage/stageWindow';

// 월드 화면의 뿌리. 월드 연결(SSE), 턴이 지난 뒤의 갱신, 메시지 권한 감시처럼 화면이 바뀌어도 이어져야 하는 일만 맡는다.
// 보이는 것은 모두 게임 화면(MapStage)이 그린다.
export function GameLayout() {
  const { worldId } = useParams({ from: '/w/$worldId' });
  const { pathname } = useLocation();
  const summary = useWorldSummary(worldId, true);
  const home = useHome(worldId);
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  // 월드 SSE(T2-10). 알림마다 해당 query만 다시 받고, 이어질 때마다(ready) 화면 전체를 한 번 다시 받는다.
  const realtime = useWorldEvents(worldId);
  // 메시지와 공지 권한은 여기서 한 번만 지켜본다.
  useAuthorityWatch(worldId);

  // 0초가 되면 내 장수·월드 요약·기록을 다시 받는다. 같은 쿼리를 쓰는 판도 함께 바뀐다.
  // SSE가 이어져 있으면 turn.result·monthly.done이 그 일을 하므로 끊긴 동안에만 쓴다 (T1-16 임시 방식의 대체, T2-10).
  const realtimeOpen = realtime.status === 'open';
  const refresh = useCallback(() => {
    if (realtimeOpen) return;
    void queryClient.invalidateQueries({ queryKey: trpc.home.get.queryKey({ worldId }) });
    void queryClient.invalidateQueries({ queryKey: trpc.world.summary.queryKey({ worldId }) });
    void queryClient.invalidateQueries({ queryKey: trpc.records.pathKey() });
  }, [queryClient, realtimeOpen, trpc, worldId]);
  const nextTurnAt = home.data?.nextTurnAt ?? null;
  useTurnCountdown(nextTurnAt, refresh);
  // 실시간이 끊겨도 내 턴이 실행된 것을 home.get으로 안 뒤에 부곡 목록을 다시 받는다.
  useUnitsAfterTurn(worldId, nextTurnAt);

  // 장수 만들기 화면 뒤에도 성 화면이 떠 있어(D-131) 장수가 없을 때 받은 방침, 명령 목록, 예턴이 남는다.
  // 만들었든 이어받았든 물려받았든 내 장수가 바뀐 것을 알면 모두 다시 받는다.
  const generalId = home.isError && errorCode(home.error) === 'NOT_FOUND' ? null : (home.data?.general.id ?? undefined);
  const known = useRef<{ worldId: string; id: number | null } | null>(null);
  useEffect(() => {
    if (generalId === undefined) return;
    const before = known.current;
    known.current = { worldId, id: generalId };
    if (generalId !== null && before?.worldId === worldId && before.id !== generalId)
      void queryClient.invalidateQueries();
  }, [generalId, queryClient, worldId]);

  // world.summary를 새로 받을 때마다 상태·모드 전환과 가속 중 갱신을 판단한다 (worldWatch.ts).
  // 끝난 판은 위 주기 조회가 멈추므로 여기서도 더 묻지 않는다.
  const watched = useRef<(Pick<WorldSummary, 'status' | 'clockMode'> & { worldId: string }) | undefined>(undefined);
  const data = summary.data;
  useEffect(() => {
    if (!data) return;
    const next = { worldId, status: data.status, clockMode: data.clockMode };
    const previous = watched.current?.worldId === worldId ? watched.current : undefined;
    const homeKey = trpc.home.get.queryKey({ worldId });
    const homeNotFound = errorCode(queryClient.getQueryState(homeKey)?.error) === 'NOT_FOUND';
    const plan = liveRefresh(previous, next, homeNotFound);
    watched.current = next;
    if (plan.home) void queryClient.invalidateQueries({ queryKey: homeKey });
    if (plan.records) void queryClient.invalidateQueries({ queryKey: trpc.records.pathKey() });
    if (plan.board) for (const queryKey of boardKeys(trpc, worldId)) void queryClient.invalidateQueries({ queryKey });
  }, [data, summary.dataUpdatedAt, queryClient, trpc, worldId]);

  // 어느 주소든 바탕은 게임 화면 하나다(D-131). 게임 화면이 아닌 주소는 그 위에 창으로 뜬다.
  return (
    <RealtimeProvider value={realtime.status}>
      <MapStage>
        <Outlet />
      </MapStage>
      <NationNoticePopup worldId={worldId} />
      <FirstTurnGuide
        key={worldId}
        worldId={worldId}
        show={Boolean(home.data) && pagePath(pathname, worldId) === null}
      />
    </RealtimeProvider>
  );
}
