import { distinctNames } from '../game/names';
import type { TournamentBoard, TournamentReward } from '@opensamguk/shared';
import {
  CONTEST_EVENT_NAMES,
  CONTEST_STAT_NAMES,
  TOURNAMENT_REACH_NAMES,
  TOURNAMENT_STAGE_NAMES,
} from '@opensamguk/shared';
import { EmptyState } from '../ui/States';
import styles from './Contest.module.css';
import { ActionButton, Bracket, Confirmed, ContestStatus, GroupCards, Person, Section } from './ContestParts';
import { formatWhen, number, sections } from './contestView';
import type { ContestNotice } from './useContestRequest';

export type TournamentActions = {
  join: (seq: number) => void;
  setAuto: (enabled: boolean) => void;
  start: () => void;
  cancel: (seq: number) => void;
};

const rewardText = (rewards: TournamentReward[]) =>
  rewards.map((row) => `${TOURNAMENT_REACH_NAMES[row.reach]} ${number(row.gold)}`).join(', ');

export function TournamentBoardView({
  board,
  busy,
  notice,
  actions,
}: {
  board: Extract<TournamentBoard, { enabled: true }>;
  busy: string | null;
  notice: ContestNotice | null;
  actions: TournamentActions;
}) {
  const { current, last } = board;
  const myId = board.me?.generalId ?? null;
  const show = current ? sections(current.stage) : null;
  const finalist = distinctNames([last?.champion, last?.runnerUp].flatMap((person) => person ?? []));
  return (
    <>
      <div className={styles.summary}>
        {current ? (
          <dl>
            <div>
              <dt>종목</dt>
              <dd>{CONTEST_EVENT_NAMES[current.event]}</dd>
            </div>
            <div>
              <dt>단계</dt>
              <dd>{TOURNAMENT_STAGE_NAMES[current.stage]}</dd>
            </div>
            <div>
              <dt>{current.stage === 1 ? '신청 마감' : '다음 경기'}</dt>
              <dd className="num">{formatWhen(current.next)}</dd>
            </div>
            <div>
              <dt>경기 간격</dt>
              <dd className="num">{number(current.matchSeconds)}초</dd>
            </div>
            <div>
              <dt>참가자</dt>
              <dd className="num">
                {current.entrantCount} / {current.maxEntrants}
              </dd>
            </div>
            <div>
              <dt>참가비</dt>
              <dd className="num">금 {number(board.fee)}</dd>
            </div>
          </dl>
        ) : (
          <EmptyState title="지금 열린 대회가 없습니다">매달 새 대회가 열릴 수 있습니다.</EmptyState>
        )}
        <div className={styles.actions}>
          {current ? (
            <ActionButton allowed={board.canJoin} busy={busy !== null} onClick={() => actions.join(current.seq)}>
              {current.mine.entered ? '참가 중' : '참가 신청'}
            </ActionButton>
          ) : null}
          {board.auto !== null ? (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={board.auto}
                disabled={busy !== null || !board.canSetAuto.ok}
                onChange={(event) => actions.setAuto(event.target.checked)}
              />
              자동 신청
              <span className={styles.muted}>자리가 남으면 참가비 없이 뽑힐 수 있습니다</span>
            </label>
          ) : null}
          {board.admin ? (
            <span className={styles.admin} role="group" aria-label="대회 관리">
              <ActionButton
                allowed={board.admin.canStart}
                busy={busy !== null}
                kind="secondary"
                onClick={actions.start}
              >
                대회 열기
              </ActionButton>
              <Confirmed
                key={current?.seq ?? 0}
                allowed={board.admin.canCancel}
                busy={busy !== null || !current}
                label="대회 멈추기"
                question={current ? `${number(current.seq)}번 대회를 지금 멈춥니까?` : ''}
                onConfirm={() => current && actions.cancel(current.seq)}
              />
            </span>
          ) : null}
        </div>
        <ContestStatus board={board} notice={notice} />
      </div>

      {!current && last ? (
        <Section title="지난 대회 결과" note={formatWhen(last.closed)}>
          <p className={styles.champion}>
            {CONTEST_EVENT_NAMES[last.event]}{' '}
            {last.champion ? (
              <>
                우승 <Person person={last.champion} size={40} label={finalist(last.champion.name)} />
                {last.runnerUp ? (
                  <>
                    {' '}
                    준우승 <Person person={last.runnerUp} label={finalist(last.runnerUp.name)} />
                  </>
                ) : null}
              </>
            ) : (
              '도중에 멈춘 대회입니다'
            )}
          </p>
        </Section>
      ) : null}

      {current && show?.knockout && current.bracket.length > 0 ? (
        <Section title="16강 승자전" note={current.mine.reach ? `내 성적: ${current.mine.reach}` : undefined}>
          <Bracket key={current.seq} matches={current.bracket} lastMatch={current.lastMatch} myId={myId} />
        </Section>
      ) : null}
      {current && show?.final && current.final.length > 0 ? (
        <GroupCards
          key={`final-${current.seq}`}
          title="조별 본선 순위"
          groups={current.final}
          size={4}
          statName={CONTEST_STAT_NAMES[current.event]}
          myId={myId}
        />
      ) : null}
      {current && show?.preliminary ? (
        <GroupCards
          key={`preliminary-${current.seq}`}
          title="조별 예선 순위"
          groups={current.preliminary}
          size={8}
          statName={CONTEST_STAT_NAMES[current.event]}
          myId={myId}
        />
      ) : null}

      <details className={styles.guide}>
        <summary>대회 방식과 상금</summary>
        <ul>
          <li>예선은 여덟 조로 나눠 한 사람이 14경기를 치릅니다. 조마다 네 사람이 본선에 오릅니다.</li>
          <li>본선 조는 추첨으로 정합니다. 예선 1위와 2위는 서로 다른 조에 들어갑니다.</li>
          <li>본선은 한 사람이 3경기를 치릅니다. 조마다 두 사람이 16강에 오릅니다. 16강부터는 한 번 지면 끝입니다.</li>
          <li>순위는 승점(승 3, 무 1), 득실, 참가 순서로 정합니다.</li>
          <li>상금은 {rewardText(board.rewards)}이고 명성도 함께 오릅니다.</li>
        </ul>
      </details>
    </>
  );
}
