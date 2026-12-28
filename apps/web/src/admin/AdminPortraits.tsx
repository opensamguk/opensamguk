import type { AppRouter } from '@opensamguk/server/router';
import { useRouteContext } from '@tanstack/react-router';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { useId, useState } from 'react';
import { Portrait } from '../portrait/Portrait';
import { useTRPCClient } from '../trpc';
import { errorCode, serverMessage } from '../turns/apiError';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import styles from './AdminPages.module.css';
import { usePrivateRead } from './usePrivateRead';

type Page = inferRouterOutputs<AppRouter>['admin']['portrait']['list'];
type Row = Page['rows'][number];
type Place = inferRouterInputs<AppRouter>['admin']['portrait']['list'];
type Work =
  | { action: 'reset'; portrait: NonNullable<Row['portrait']> }
  | { action: 'block'; portrait: Row['portrait']; deleteBoardImages: boolean }
  | { action: 'unblock' };
type Action = Work['action'];
const FIRST: Place = { blocked: false, before: null, blockedBefore: null };
const DONE: Record<Action, string> = {
  reset: '초상을 지웠습니다.',
  block: '올리기를 막았습니다.',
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
  const [place, setPlace] = useState(FIRST);
  // 막기 전에 한 번 더 묻는다. 게시판 그림까지 지울지는 따로 고른다.
  const [asking, setAsking] = useState<{ row: Row; images: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const { blocked } = place;
  const read = (next: Place) => {
    setPlace(next);
    setAsking(null);
    void query.read((signal) => client.admin.portrait.list.query(next, { signal }));
  };
  async function manage(userId: string, work: Work) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { changed } = await client.admin.portrait.manage.mutate({
        expectedUserId: viewerId,
        userId,
        reason: reason.trim(),
        ...work,
      });
      setNotice({ ok: true, text: changed ? DONE[work.action] : '이미 처리된 계정입니다.' });
      read(place);
    } catch (error) {
      const refused = serverMessage(error);
      setNotice({
        ok: false,
        text: refused ?? '답을 받지 못했습니다. 새로 불러온 목록에서 처리됐는지 봐 주세요.',
      });
      // 그사이 초상이 바뀌었거나 처리됐는지 모르면 지금 그림을 다시 보고 정하게 한다.
      if (refused === undefined || errorCode(error) === 'CONFLICT') read(place);
    } finally {
      setBusy(false);
    }
  }
  const ready = reason.trim() !== '' && !busy;
  return (
    <section>
      <h2>초상 관리</h2>
      <p>
        초상이나 게시판 그림을 올린 사용자를 봅니다. 초상을 지우거나 막으면 그 초상을 쓰던 장수는 기본 얼굴로 보입니다.
      </p>
      <div className={styles.form}>
        <button type="button" disabled={query.pending} onClick={() => read(FIRST)}>
          올린 초상 보기
        </button>
        <button type="button" disabled={query.pending} onClick={() => read({ ...FIRST, blocked: true })}>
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
              {row.portrait === null ? null : (
                <Portrait
                  revision={row.portrait.revision}
                  id={row.portrait.id}
                  name={row.nickname ?? '별명 없음'}
                  variant="icon"
                  size={96}
                />
              )}
              <h3>{row.nickname ?? '별명 없음'}</h3>
              <code>{row.userId}</code>
              {row.portrait === null && row.boardImages > 0 ? (
                <p>초상 없이 게시판 그림만 {row.boardImages.toLocaleString('ko-KR')}장 올렸습니다.</p>
              ) : null}
              {row.block ? <p>사유: {row.block.reason}</p> : null}
              {row.block ? (
                <button type="button" disabled={!ready} onClick={() => void manage(row.userId, { action: 'unblock' })}>
                  막기 풀기
                </button>
              ) : asking?.row.userId === row.userId ? (
                <div role="group" aria-label="막기 확인">
                  <p>
                    {row.portrait === null ? '' : '이 초상을 지우고 '}앞으로 초상과 게시판 그림을 올리지 못하게
                    막습니다.
                  </p>
                  {row.boardImages > 0 ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={asking.images}
                        onChange={(event) => setAsking({ row, images: event.target.checked })}
                      />
                      게시판에 올린 그림 {row.boardImages.toLocaleString('ko-KR')}장도 지우기
                    </label>
                  ) : null}
                  <button
                    type="button"
                    disabled={!ready}
                    onClick={() =>
                      void manage(row.userId, {
                        action: 'block',
                        portrait: row.portrait,
                        deleteBoardImages: asking.images,
                      })
                    }
                  >
                    네, 막기
                  </button>
                  <button type="button" onClick={() => setAsking(null)}>
                    그만두기
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!ready || row.portrait === null}
                    onClick={() =>
                      row.portrait !== null && void manage(row.userId, { action: 'reset', portrait: row.portrait })
                    }
                  >
                    지우기
                  </button>
                  <button type="button" disabled={!ready} onClick={() => setAsking({ row, images: false })}>
                    {row.portrait === null ? '막기' : '지우고 막기'}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {query.data && (blocked ? query.data.nextBlocked : query.data.next) ? (
        <button
          type="button"
          disabled={query.pending}
          onClick={() => read({ blocked, before: query.data!.next, blockedBefore: query.data!.nextBlocked })}
        >
          더 보기
        </button>
      ) : null}
    </section>
  );
}
