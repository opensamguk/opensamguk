import { displayName, distinctNames } from '../game/names';
import type { ContestPerson, TournamentDetail, TournamentRankings, TournamentSummary } from '@opensamguk/shared';
import { CONTEST_EVENT_NAMES, CONTEST_STAT_NAMES, TOURNAMENT_REACH_NAMES } from '@opensamguk/shared';
import { useState } from 'react';
import { DataTable } from '../ui/DataTable';
import { EmptyState } from '../ui/States';
import styles from './Contest.module.css';
import { Bracket, GroupCards, Person, Section } from './ContestParts';
import { number } from './contestView';

// 결승에 오른 두 사람의 이름이 겹치면 원래 이름으로 가린다.
const finalist = (row: { champion: ContestPerson | null; runnerUp: ContestPerson | null }) =>
  distinctNames([row.champion, row.runnerUp].flatMap((person) => person ?? []));

export function TournamentRankingsView({ rankings }: { rankings: TournamentRankings }) {
  const [event, setEvent] = useState(rankings[0]?.event);
  const board = rankings.find((row) => row.event === event) ?? rankings[0];
  if (!board) return <EmptyState title="아직 치른 경기가 없습니다" />;
  return (
    <Section title="토너먼트 랭킹" note="집계 점수가 높은 30명입니다">
      <div className={styles.eventTabs} role="group" aria-label="종목 고르기">
        {rankings.map((row) => (
          <button
            key={row.event}
            type="button"
            className="kit-tab-h"
            aria-pressed={row.event === board.event}
            onClick={() => setEvent(row.event)}
          >
            {CONTEST_EVENT_NAMES[row.event]}
          </button>
        ))}
      </div>
      {board.rows.length === 0 ? (
        <EmptyState title={`${CONTEST_EVENT_NAMES[board.event]} 기록이 아직 없습니다`} />
      ) : (
        <DataTable
          key={board.event}
          rows={board.rows}
          rowKey={(row) => row.person.id}
          rowLabel={(row) => row.person.name}
          mobileDetails={['stat', 'record', 'prizes']}
          columns={[
            {
              key: 'person',
              label: '장수',
              render: (row) => (
                <Person
                  person={row.person}
                  size={24}
                  label={distinctNames(board.rows.map((each) => each.person))(row.person.name)}
                />
              ),
            },
            { key: 'rank', label: '순위', numeric: true, sortValue: (row) => -row.rank, render: (row) => row.rank },
            {
              key: 'stat',
              label: CONTEST_STAT_NAMES[board.event],
              numeric: true,
              sortValue: (row) => row.stat,
              render: (row) => row.stat,
            },
            {
              key: 'record',
              label: '전적',
              numeric: true,
              sortValue: (row) => row.win,
              render: (row) => `${row.games}전 ${row.win}승 ${row.draw}무 ${row.lose}패`,
            },
            {
              key: 'score',
              label: '점수',
              numeric: true,
              sortValue: (row) => row.score,
              render: (row) => number(row.score),
            },
            {
              key: 'prizes',
              label: '우승',
              numeric: true,
              sortValue: (row) => row.prizes,
              render: (row) => row.prizes,
            },
          ]}
        />
      )}
    </Section>
  );
}

export function TournamentHistoryList({
  rows,
  picked,
  onPick,
  onMore,
}: {
  rows: TournamentSummary[];
  picked: number | null;
  onPick: (seq: number) => void;
  onMore: (() => void) | null;
}) {
  if (rows.length === 0) return <EmptyState title="아직 끝난 대회가 없습니다" />;
  return (
    <Section title="지난 대회">
      <ul className={styles.bettingList}>
        {rows.map((row) => (
          <li key={row.seq}>
            <button type="button" aria-pressed={row.seq === picked} onClick={() => onPick(row.seq)}>
              <span className="num">
                {row.closed.year}년 {row.closed.month}월
              </span>
              <strong>{CONTEST_EVENT_NAMES[row.event]}</strong>
              <span>{row.champion ? `우승 ${finalist(row)(row.champion.name)}` : '도중에 멈춤'}</span>
              <span className={styles.muted}>{row.runnerUp ? `준우승 ${finalist(row)(row.runnerUp.name)}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {onMore ? (
        <button type="button" className="kit-button" data-kind="secondary" onClick={onMore}>
          더 보기
        </button>
      ) : null}
    </Section>
  );
}

export function TournamentDetailView({ detail, myId }: { detail: TournamentDetail; myId: number | null }) {
  return (
    <>
      <Section title={`${detail.closed.year}년 ${detail.closed.month}월 ${CONTEST_EVENT_NAMES[detail.event]}`}>
        {detail.bracket.length > 0 ? (
          <Bracket key={detail.seq} matches={detail.bracket} lastMatch={{ stage: 10, index: 0 }} myId={myId} />
        ) : (
          <p className={styles.muted}>16강이 정해지기 전에 멈춘 대회입니다.</p>
        )}
        {detail.betting && detail.betting.total > 0 ? (
          <p className="num">
            우승 베팅에는 모두 금 {number(detail.betting.total)}이 걸렸습니다. 우승자에게 건 금{' '}
            {number(detail.betting.winnerTotal)}에 {number(detail.betting.paid)}을 나눠 주었습니다.
          </p>
        ) : null}
      </Section>
      {detail.rewards.length > 0 ? (
        <Section title="상금">
          <DataTable
            rows={detail.rewards}
            rowKey={(row) => row.person.id}
            mobileDetails={['experience', 'paidTo']}
            columns={[
              {
                key: 'person',
                label: '장수',
                render: (row) => (
                  <Person
                    person={row.person}
                    size={24}
                    label={distinctNames(detail.rewards.map((each) => each.person))(row.person.name)}
                  />
                ),
              },
              { key: 'reach', label: '성적', render: (row) => TOURNAMENT_REACH_NAMES[row.reach] },
              {
                key: 'gold',
                label: '금',
                numeric: true,
                sortValue: (row) => row.gold,
                render: (row) => number(row.gold),
              },
              { key: 'experience', label: '명성', numeric: true, render: (row) => number(row.experience) },
              {
                key: 'paidTo',
                label: '받은 사람',
                render: (row) =>
                  row.paidTo === null
                    ? '없음'
                    : row.paidTo.id === row.person.id
                      ? '본인'
                      : displayName(row.paidTo.name),
              },
            ]}
          />
        </Section>
      ) : null}
      {detail.final.length > 0 ? (
        <GroupCards
          title="조별 본선 순위"
          groups={detail.final}
          size={4}
          statName={CONTEST_STAT_NAMES[detail.event]}
          myId={myId}
        />
      ) : null}
      {detail.preliminary.length > 0 ? (
        <GroupCards
          title="조별 예선 순위"
          groups={detail.preliminary}
          size={8}
          statName={CONTEST_STAT_NAMES[detail.event]}
          myId={myId}
        />
      ) : null}
    </>
  );
}
