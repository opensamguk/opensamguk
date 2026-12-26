import type { AppRouter } from '@opensamguk/server/router';
import { useRouteContext } from '@tanstack/react-router';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { useId, useState } from 'react';
import { Portrait } from '../portrait/Portrait';
import { useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import styles from './AdminPages.module.css';
import { usePrivateRead } from './usePrivateRead';

type Page = inferRouterOutputs<AppRouter>['admin']['portrait']['list'];
type Action = inferRouterInputs<AppRouter>['admin']['portrait']['manage']['action'];
const DONE: Record<Action, string> = {
  reset: '초상을 지웠습니다.',
  block: '초상을 지우고 다시 올리지 못하게 막았습니다.',
  unblock: '다시 올릴 수 있게 풀었습니다.',
};

export function AdminPortraits() {
  const viewerId = useRouteContext({ from: '/admin' }).adminViewerId;
  return <PortraitReview viewerId={viewerId} />;
}

/** 올린 초상을 훑어보고 지우거나 막는다. 사유는 막힌 사람에게 보이고 감사 기록에 남는다. */
export function PortraitReview({ viewerId }: { viewerId: string }) {
  const client = useTRPCClient();
  const id = useId();
  const query = usePrivateRead<Page>(viewerId);
  const [blocked, setBlocked] = useState(false);
  const [before, setBefore] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const read = (nextBlocked: boolean, nextBefore: number | null) => {
    setBlocked(nextBlocked);
    setBefore(nextBefore);
    void query.read((signal) =>
      client.admin.portrait.list.query({ blocked: nextBlocked, before: nextBefore }, { signal }),
    );
  };
  async function manage(userId: string, action: Action) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { changed } = await client.admin.portrait.manage.mutate({
        expectedUserId: viewerId,
        userId,
        action,
        reason: reason.trim(),
      });
      setNotice({ ok: true, text: changed ? DONE[action] : '이미 처리된 계정입니다.' });
      read(blocked, before);
    } catch (error) {
      setNotice({
        ok: false,
        text: serverMessage(error) ?? '답을 받지 못했습니다. 다시 눌러도 같은 처리로 봅니다.',
      });
    } finally {
      setBusy(false);
    }
  }
  const ready = reason.trim() !== '' && !busy;
  return (
    <section>
      <h2>초상 관리</h2>
      <p>사용자가 올린 초상을 최근 순서로 봅니다. 지우거나 막으면 그 초상을 쓰던 장수는 기본 얼굴로 보입니다.</p>
      <div className={styles.form}>
        <button type="button" disabled={query.pending} onClick={() => read(false, null)}>
          올린 초상 보기
        </button>
        <button type="button" disabled={query.pending} onClick={() => read(true, null)}>
          막은 계정 보기
        </button>
        <label htmlFor={id}>
          처리 사유
          <input id={id} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
      </div>
      {notice ? <p role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
      {query.pending ? <LoadingState>초상 조회 중</LoadingState> : null}
      {query.error ? <ErrorState title={query.error} /> : null}
      {query.data?.rows.length === 0 ? (
        <EmptyState title={blocked ? '막은 계정이 없습니다' : '올린 초상이 없습니다'} />
      ) : null}
      {query.data && query.data.rows.length > 0 ? (
        <ul className={styles.worlds} aria-label={blocked ? '막은 계정' : '올린 초상'}>
          {query.data.rows.map((row) => (
            <li key={row.userId}>
              {row.portraitId === null ? null : (
                <Portrait id={row.portraitId} name={row.nickname ?? '별명 없음'} variant="icon" size={96} />
              )}
              <h3>{row.nickname ?? '별명 없음'}</h3>
              <code>{row.userId}</code>
              {row.block ? <p>사유: {row.block.reason}</p> : null}
              {row.block ? (
                <button type="button" disabled={!ready} onClick={() => void manage(row.userId, 'unblock')}>
                  막기 풀기
                </button>
              ) : (
                <>
                  <button type="button" disabled={!ready} onClick={() => void manage(row.userId, 'reset')}>
                    지우기
                  </button>
                  <button type="button" disabled={!ready} onClick={() => void manage(row.userId, 'block')}>
                    지우고 막기
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {query.data?.next ? (
        <button type="button" disabled={query.pending} onClick={() => read(false, query.data!.next)}>
          더 보기
        </button>
      ) : null}
    </section>
  );
}
