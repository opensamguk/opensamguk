import type { AppRouter } from '@opensamguk/server/router';
import { Link } from '@tanstack/react-router';
import type { inferRouterOutputs } from '@trpc/server';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { usePrivateRead } from '../admin/usePrivateRead';
import { Portrait } from '../portrait/Portrait';
import { useTRPCClient } from '../trpc';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { NationBadge } from '../ui/NationBadge';
import { AccountFrame } from './AccountParts';
import styles from './Account.module.css';

type Outputs = inferRouterOutputs<AppRouter>['account'];
export type PastPlay = Outputs['pastPlays'][number];
export type PastPlayDetail = Outputs['pastPlay'];
const day = (value: string) => new Date(value).toLocaleDateString('ko-KR');
const count = (value: number) => value.toLocaleString('ko-KR');

/**
 * 열 때와 창으로 돌아올 때 읽는 본인 자료. 창을 떠나면 usePrivateRead가 지우고, 지금 계정이 viewerId라고 같은 요청에서
 * 확인된 답만 보인다. 공통 조회 캐시에는 넣지 않는다.
 */
function useOwnRecord<T>(viewerId: string, query: (signal: AbortSignal) => Promise<T>) {
  const { data, error, read } = usePrivateRead<T>(viewerId);
  const load = useCallback(() => void read(query), [read, query]);
  useLayoutEffect(load, [load]);
  // usePrivateRead가 지운 다음에 다시 읽도록 같은 사건을 뒤이어 듣는다.
  useEffect(() => {
    const back = () => {
      if (!document.hidden) load();
    };
    for (const event of ['focus', 'online']) window.addEventListener(event, back);
    document.addEventListener('visibilitychange', back);
    return () => {
      for (const event of ['focus', 'online']) window.removeEventListener(event, back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [load]);
  return { data, error, load };
}

/** /account/plays: 끝난 월드에서 내 장수가 남긴 기록. 본인만 본다. */
export function PastPlaysPage({ viewerId }: { viewerId: string }) {
  const api = useTRPCClient();
  const [picked, setPicked] = useState<string | null>(null);
  const list = useOwnRecord<PastPlay[]>(
    viewerId,
    useCallback((signal) => api.account.pastPlays.query(undefined, { signal }), [api]),
  );
  const plays = list.data;
  const chosen = plays?.find((row) => row.worldId === picked) ?? plays?.[0];
  return (
    <AccountFrame title="지난 플레이 기록" panels signedIn key={viewerId}>
      {list.error ? (
        <section className={`${styles.panel} ${styles.wide}`}>
          <ErrorState title="지난 기록을 불러오지 못했습니다" onRetry={list.load} />
        </section>
      ) : !plays ? (
        <LoadingState />
      ) : !chosen ? (
        <section className={`${styles.panel} ${styles.wide}`}>
          <EmptyState title="아직 끝난 월드가 없습니다">월드가 끝나면 그 월드의 내 장수가 여기에 남습니다.</EmptyState>
        </section>
      ) : (
        <>
          <section className={styles.panel}>
            <h2>함께한 월드</h2>
            <ul className={styles.consents}>
              {plays.map((play) => (
                <li key={play.worldId}>
                  <button
                    type="button"
                    className={`${styles.touch} ${styles.button} ${styles.play}`}
                    aria-pressed={play.worldId === chosen.worldId}
                    onClick={() => setPicked(play.worldId)}
                  >
                    <strong>{play.worldName}</strong>
                    <span>
                      {play.name}, {play.nation?.name ?? '재야'}
                      {play.won ? ', 천하통일' : ''}
                    </span>
                    <small>{day(play.endedAt)} 끝남</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <PastPlayCard key={chosen.worldId} viewerId={viewerId} play={chosen} />
        </>
      )}
    </AccountFrame>
  );
}

function PastPlayCard({ viewerId, play }: { viewerId: string; play: PastPlay }) {
  const api = useTRPCClient();
  const { worldId } = play;
  const detail = useOwnRecord<PastPlayDetail>(
    viewerId,
    useCallback((signal) => api.account.pastPlay.query({ worldId }, { signal }), [api, worldId]),
  );
  return (
    <section className={styles.panel} aria-label={`${play.worldName} 기록`}>
      <h2>{play.name}</h2>
      <dl className={styles.facts}>
        <dt>월드</dt>
        <dd>
          {play.worldName}
          {play.scenarioTitle ? `, ${play.scenarioTitle}` : ''}
        </dd>
        <dt>기간</dt>
        <dd>
          {play.startedAt === null ? '' : `${day(play.startedAt)}부터 `}
          {day(play.endedAt)}까지
        </dd>
        <dt>결말</dt>
        <dd>
          {play.endedYear}년 {play.endedMonth}월, {play.winnerName ? `${play.winnerName} 승리` : '승자 없음'}
        </dd>
        <dt>소속</dt>
        <dd>{play.nation ? <NationBadge name={play.nation.name} color={play.nation.color} /> : '재야'}</dd>
        <dt>공적</dt>
        <dd>
          경험 {count(play.experience)}, 공헌 {count(play.dedication)}
        </dd>
        <dt>활약</dt>
        <dd>
          승리 {count(play.wins)}회, 점령 {count(play.captures)}회, 계략 성공 {count(play.stratagemSuccesses)}회
        </dd>
      </dl>
      {detail.error ? (
        <ErrorState title="자세한 기록을 불러오지 못했습니다" onRetry={detail.load} />
      ) : detail.data ? (
        <Detail play={play} detail={detail.data} />
      ) : (
        <LoadingState />
      )}
      <p>
        <Link to="/share/timelapse/$worldId" params={{ worldId: play.worldId }}>
          이 월드의 흐름 보기
        </Link>
      </p>
    </section>
  );
}

function Detail({ play, detail }: { play: PastPlay; detail: PastPlayDetail }) {
  const { stats, battle, traits } = detail;
  return (
    <>
      <div className={styles.face}>
        <Portrait id={detail.portraitId} name={play.name} variant="icon" size={64} />
      </div>
      <dl className={styles.facts}>
        <dt>관직</dt>
        <dd>{detail.officerTitle ?? '없음'}</dd>
        <dt>능력</dt>
        <dd>
          통솔 {stats.leadership}, 무력 {stats.strength}, 지력 {stats.intel}, 정치 {stats.politics}, 매력 {stats.charm}
        </dd>
        <dt>나이</dt>
        <dd>{detail.age}세</dd>
        <dt>성격과 특기</dt>
        <dd>{traits.join(', ') || '없음'}</dd>
        <dt>장비</dt>
        <dd>{detail.items.join(', ') || '없음'}</dd>
        <dt>가진 것</dt>
        <dd>
          금 {count(detail.gold)}, 쌀 {count(detail.rice)}, 병력 {count(detail.crew)}
        </dd>
        <dt>전투</dt>
        <dd>
          {battle
            ? `${count(battle.engagements)}전 ${count(battle.wins)}승 ${count(battle.losses)}패, 처치 ${count(battle.kills)}, 손실 ${count(battle.casualties)}`
            : '기록 없음'}
        </dd>
      </dl>
      <Logs title="마지막 기록" rows={detail.logs} />
      <Logs title="전투 기록" rows={detail.battleLogs} />
    </>
  );
}

function Logs({ title, rows }: { title: string; rows: PastPlayDetail['logs'] }) {
  if (rows.length === 0) return null;
  return (
    <details>
      <summary className={styles.touch}>
        {title} {rows.length}건
      </summary>
      <ul>
        {rows.map((row, index) => (
          <li key={index}>
            {row.year}년 {row.month}월, {row.text}
          </li>
        ))}
      </ul>
    </details>
  );
}
