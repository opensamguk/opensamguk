import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC } from '../trpc';
import { errorCode, serverMessage } from '../turns/apiError';
import { ErrorState } from '../ui/States';

const decisions = {
  secret: '비밀 정보를 볼 만큼 오래 소속되지 않음',
  vacant: '공석',
  npc: 'NPC 재직',
  absent: '맡고 있는 사람 장수 없음',
};
const statuses = { pending: '대기', approved: '임명', rejected: '거부', withdrawn: '철회', cancelled: '취소' };

export function CityOfficeVolunteers({ worldId }: { worldId: string }) {
  const trpc = useTRPC();
  const client = useQueryClient();
  type Action =
    | { action: 'request'; officerLevel: 2 | 3 | 4 }
    | { action: 'approve' | 'reject' | 'withdraw'; generalId: number; quarter: number };
  const pending = useRef<{ requestId: string; action: Action } | null>(null);
  // 접수됐지만 아직 처리되지 않은 요청. 결과가 나올 때까지 묻고 그동안 다른 요청을 막는다.
  const [waiting, setWaiting] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: trpc.personnel.pathKey() }),
      client.invalidateQueries({ queryKey: trpc.city.pathKey() }),
    ]);
  const query = useQuery({
    ...trpc.personnel.volunteers.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: 15_000,
  });
  const submit = useMutation(
    trpc.personnel.volunteer.mutationOptions({
      onSuccess(result, { requestId }) {
        if (result.status === 'pending') setWaiting(requestId);
        else pending.current = null;
        return refresh();
      },
      onError(error) {
        // 서버가 답한 거절은 끝난 요청이다. 새 번호로 다시 보낼 수 있게 한다. 답이 없을 때만 같은 번호를 쓴다.
        const code = errorCode(error);
        if (code === undefined || code === 'INTERNAL_SERVER_ERROR') return undefined;
        pending.current = null;
        return refresh();
      },
    }),
  );
  const result = useQuery({
    ...trpc.personnel.request.queryOptions({ worldId, requestId: waiting ?? '' }),
    enabled: waiting !== null,
    refetchInterval: 1_000,
    retry: false,
    gcTime: 0,
  });
  const settled = result.data?.state;
  useEffect(() => {
    if (waiting === null || !settled || settled.status === 'pending' || settled.requestId !== waiting) return;
    pending.current = null;
    setWaiting(null);
    if (settled.status === 'rejected') setRefused(settled.message);
    void refresh();
  }, [waiting, settled]);
  const busy = submit.isPending || waiting !== null;
  const board = query.data;
  if (query.isError)
    return <ErrorState title="도시 관직 자원 현황을 불러오지 못했습니다" onRetry={() => void query.refetch()} />;
  if (!board) return null;
  const run = (action: Action) => {
    const previous = pending.current;
    const requestId =
      previous && JSON.stringify(previous.action) === JSON.stringify(action) ? previous.requestId : crypto.randomUUID();
    pending.current = { requestId, action };
    setRefused(null);
    submit.mutate({ worldId, requestId, action });
  };
  const pendingOwn = board.requests.some(
    (request) => request.generalId === board.actorId && request.status === 'pending',
  );
  return (
    <section aria-label="도시 관직 자원">
      <h2>도시 관직 자원</h2>
      <p>분기에 한 번 현재 도시의 관직에 자원할 수 있습니다.</p>
      <ul>
        {board.choices.map(({ officerLevel, title, reason, defaultDecision, defaultReason, requestedThisQuarter }) => (
          <li key={officerLevel}>
            <button
              type="button"
              disabled={busy || pendingOwn || reason !== null || requestedThisQuarter}
              onClick={() => run({ action: 'request', officerLevel })}
            >
              {title} 자원
            </button>{' '}
            {(requestedThisQuarter ? '이번 분기에 이미 자원했습니다.' : reason) ??
              (defaultDecision === 'approve' ? '기한이 지나면 자동 임명' : '기한이 지나면 자동 거부') +
                ', ' +
                decisions[defaultReason]}
          </li>
        ))}
      </ul>
      {board.requests.length > 0 ? (
        <ul>
          {board.requests.map((request) => (
            <li key={request.generalId + ':' + request.quarter}>
              {request.generalName ?? '장수'}, {request.cityName ?? '도시'} {request.title}, {statuses[request.status]}
              {request.status === 'pending'
                ? ', 남은 시간 ' + Math.max(0, (request.dueTick - board.tick) / 10_000).toFixed(2) + '개월'
                : ''}
              {request.resultReason ? ', ' + request.resultReason : ''}
              {request.status === 'pending' && request.generalId === board.actorId ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run({ action: 'withdraw', generalId: request.generalId, quarter: request.quarter })}
                >
                  철회
                </button>
              ) : null}
              {request.status === 'pending' && board.canDecide
                ? (['approve', 'reject'] as const).map((action) => (
                    <button
                      type="button"
                      key={action}
                      disabled={busy}
                      onClick={() => run({ action, generalId: request.generalId, quarter: request.quarter })}
                    >
                      {action === 'approve' ? '임명' : '거부'}
                    </button>
                  ))
                : null}
            </li>
          ))}
        </ul>
      ) : null}
      {waiting !== null ? <p role="status">요청이 들어갔습니다. 결과를 기다리고 있습니다.</p> : null}
      {refused !== null ? <p role="alert">{refused}</p> : null}
      {submit.isError ? (
        <p role="alert">
          {serverMessage(submit.error) ??
            '답을 받지 못했습니다. 다시 눌러도 같은 요청으로 보고 두 번 처리하지 않습니다.'}
        </p>
      ) : null}
    </section>
  );
}
