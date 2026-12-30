import { displayName, distinctNames } from '../game/names';
import type {
  ContestAllowed,
  ContestBase,
  ContestPerson,
  TournamentBracketMatch,
  TournamentFight,
  TournamentGroup,
} from '@opensamguk/shared';
import { useId, useState, type ReactNode } from 'react';
import { Portrait } from '../portrait/Portrait';
import { DisabledReason } from '../ui/DisabledReason';
import styles from './Contest.module.css';
import { ROUNDS, seatState } from './contestView';
import type { ContestNotice } from './useContestRequest';

/** label은 고르는 목록에서 겹치는 이름을 가린 표시 이름이다. */
export function Person({ person, size = 28, label }: { person: ContestPerson; size?: number; label?: string }) {
  return (
    <span className={styles.person}>
      <Portrait id={person.portraitId} name={person.name} variant="icon" shape="round" size={size} decorative />
      <span className={styles.personName}>{label ?? displayName(person.name)}</span>
    </span>
  );
}

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.sectionHead}>
        <h2 id={id}>{title}</h2>
        {note ? <span className={styles.muted}>{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** 할 수 없는 일이면 까닭을 누르면 볼 수 있는 단추로 바꾼다. */
export function ActionButton({
  allowed,
  busy,
  children,
  ...rest
}: {
  allowed: ContestAllowed;
  busy: boolean;
  children: ReactNode;
  kind?: 'accent' | 'secondary' | 'danger';
  type?: 'button' | 'submit';
  onClick?: () => void;
}) {
  if (!allowed.ok) return <DisabledReason reason={allowed.reason}>{children}</DisabledReason>;
  const { kind, type = 'button', onClick } = rest;
  return (
    <button
      type={type}
      className="kit-button"
      {...(kind ? { 'data-kind': kind } : {})}
      disabled={busy}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 되돌릴 수 없는 일은 한 번 더 물은 뒤에 보낸다. */
export function Confirmed({
  allowed,
  busy,
  label,
  question,
  onConfirm,
}: {
  allowed: ContestAllowed;
  busy: boolean;
  label: string;
  question: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking || !allowed.ok)
    return (
      <ActionButton allowed={allowed} busy={busy} kind="danger" onClick={() => setAsking(true)}>
        {label}
      </ActionButton>
    );
  return (
    <div className={styles.confirm} role="group" aria-label={`${label} 확인`}>
      <span>{question}</span>
      <button
        type="button"
        className="kit-button"
        data-kind="danger"
        disabled={busy}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        네, {label}
      </button>
      <button type="button" className="kit-button" data-kind="secondary" onClick={() => setAsking(false)}>
        그만두기
      </button>
    </div>
  );
}

/** 요청 결과와, 화면을 다시 열었을 때 아직 처리되지 않은 내 요청을 알린다. */
export function ContestStatus({
  board,
  notice,
}: {
  board: { settling: ContestBase['settling']; pending: readonly unknown[] };
  notice: ContestNotice | null;
}) {
  const text = notice
    ? notice.text
    : board.pending.length > 0
      ? `결과를 기다리는 내 요청이 ${board.pending.length}건 있습니다.`
      : board.settling
        ? '월 정산 중입니다. 끝나면 요청을 받습니다.'
        : null;
  if (!text) return null;
  const tone = notice?.tone ?? 'info';
  return (
    <p className={styles.notice} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      {text}
    </p>
  );
}

type NameOf = (name: string) => string;

export function FightLog({ fight, title, nameOf }: { fight: TournamentFight; title: string; nameOf: NameOf }) {
  const winner = fight.result === 'draw' ? null : fight[fight.result];
  return (
    <article className={styles.fight} aria-label={title}>
      <h3>{title}</h3>
      <p className={styles.fightHead}>
        <Person person={fight.attacker} label={nameOf(fight.attacker.name)} />
        <span className={styles.versus}>대</span>
        <Person person={fight.defender} label={nameOf(fight.defender.name)} />
        <strong>{winner ? `${nameOf(winner.name)} 승리` : '무승부'}</strong>
      </p>
      <ol className={styles.fightLines}>
        {fight.lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ol>
    </article>
  );
}

const rankMark = (advanced: boolean | null) => (advanced === true ? '통과' : advanced === false ? '탈락' : null);

export function GroupCards({
  title,
  groups,
  size,
  statName,
  myId,
}: {
  title: string;
  groups: TournamentGroup[];
  /** 한 조의 자리 수다. */
  size: number;
  statName: string;
  myId: number | null;
}) {
  const mine = groups.find((group) => group.rows.some((row) => row.person.id === myId))?.index;
  const [picked, setPicked] = useState<number | null>(null);
  const [log, setLog] = useState<number | null>(null);
  const shown = picked ?? mine ?? 0;
  const nameOf = distinctNames(groups.flatMap((group) => group.rows.map((row) => row.person)));
  const fight = groups.find((group) => group.index === log)?.lastFight ?? null;
  return (
    <Section title={title} note={mine === undefined ? undefined : `내 조는 ${mine + 1}조입니다`}>
      <div className={styles.groupTabs} role="group" aria-label={`${title} 조 고르기`}>
        {groups.map((group) => (
          <button
            key={group.index}
            type="button"
            className="kit-tab-h"
            aria-pressed={shown === group.index}
            onClick={() => setPicked(group.index)}
          >
            {group.index + 1}조
          </button>
        ))}
      </div>
      <div className={styles.groups}>
        {groups.map((group) => {
          const name = `${group.index + 1}조`;
          return (
            <article
              key={group.index}
              className={styles.group}
              data-shown={shown === group.index}
              data-mine={mine === group.index}
              aria-label={`${name} 순위`}
            >
              <h3>{name}</h3>
              <ol>
                {Array.from({ length: size }, (_, index) => {
                  const row = group.rows[index];
                  if (!row)
                    return (
                      <li key={`empty-${index}`} className={styles.emptySeat}>
                        <span className="num">{index + 1}</span> 빈 자리
                      </li>
                    );
                  const games = row.win + row.draw + row.lose;
                  return (
                    <li key={row.person.id} data-mine={row.person.id === myId} data-out={row.advanced === false}>
                      <span className="num">{row.rank}</span>
                      <Portrait
                        id={row.person.portraitId}
                        name={row.person.name}
                        variant="icon"
                        shape="round"
                        size={36}
                        decorative
                        className={styles.face}
                      />
                      <span className={styles.personName}>{nameOf(row.person.name)}</span>
                      <span className={styles.standing}>
                        <span>
                          {statName} <b className="num">{row.stat}</b>
                          {rankMark(row.advanced) ? <em>{rankMark(row.advanced)}</em> : null}
                        </span>
                        <span className="num">
                          {games === 0
                            ? '경기 전'
                            : `${row.win}승 ${row.draw}무 ${row.lose}패, ${row.points}점, 득실 ${row.score}`}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
              {group.lastFight ? (
                <button
                  type="button"
                  className={styles.linkButton}
                  aria-expanded={log === group.index}
                  onClick={() => setLog(log === group.index ? null : group.index)}
                >
                  {name} 최근 경기 {log === group.index ? '접기' : '보기'}
                </button>
              ) : null}
            </article>
          );
        })}
      </div>
      {fight && log !== null ? <FightLog fight={fight} title={`${log + 1}조 최근 경기`} nameOf={nameOf} /> : null}
    </Section>
  );
}

/** 16강부터 결승까지의 대진. 넓은 화면은 가지 모양으로 잇고 좁은 화면은 라운드를 골라 본다. */
export function Bracket({
  matches,
  lastMatch,
  myId,
  extra,
}: {
  matches: TournamentBracketMatch[];
  lastMatch: { stage: number; index: number } | null;
  myId: number | null;
  /** 이름 아래에 덧붙일 것(배당)이다. */
  extra?: (person: ContestPerson, stage: number) => ReactNode;
}) {
  const [picked, setPicked] = useState<{ stage: number; index: number } | null>(null);
  const newest = lastMatch?.stage ?? 7;
  const [round, setRound] = useState<number | null>(null);
  const shownRound = round ?? newest;
  const nameOf = distinctNames(
    matches.flatMap((match) => [match.attacker, match.defender].filter((person) => person !== null)),
  );
  const at = picked ?? lastMatch;
  const chosen = at ? matches.find((match) => match.stage === at.stage && match.index === at.index) : undefined;
  return (
    <>
      <div className={styles.roundTabs} role="group" aria-label="라운드 고르기">
        {ROUNDS.map(({ stage, name }) => (
          <button
            key={stage}
            type="button"
            className="kit-tab-h"
            aria-pressed={shownRound === stage}
            onClick={() => setRound(stage)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className={styles.bracket}>
        {ROUNDS.map(({ stage, name }) => (
          <div key={stage} className={styles.round} data-shown={shownRound === stage} data-stage={stage}>
            <h3>{name}</h3>
            <ol>
              {matches
                .filter((match) => match.stage === stage)
                .sort((a, b) => a.index - b.index)
                .map((match) => {
                  const active = chosen?.stage === stage && chosen.index === match.index;
                  const seats = [match.attacker, match.defender].map((person, seat) => (
                    <span
                      key={seat}
                      className={styles.seat}
                      data-state={seatState(match, person)}
                      data-mine={person !== null && person.id === myId}
                    >
                      {person ? (
                        <Person person={person} size={26} label={nameOf(person.name)} />
                      ) : (
                        <span className={styles.muted}>미정</span>
                      )}
                      {person ? extra?.(person, stage) : null}
                    </span>
                  ));
                  return (
                    <li key={match.index}>
                      {match.fight ? (
                        <button
                          type="button"
                          className={styles.match}
                          aria-pressed={active}
                          aria-label={`${name} ${match.index + 1}경기 ${nameOf(match.attacker?.name ?? '')} 대 ${nameOf(match.defender?.name ?? '')} 기록 보기`}
                          onClick={() => setPicked({ stage, index: match.index })}
                        >
                          {seats}
                        </button>
                      ) : (
                        <div className={styles.match}>{seats}</div>
                      )}
                    </li>
                  );
                })}
            </ol>
          </div>
        ))}
      </div>
      {chosen?.fight ? (
        <FightLog
          fight={chosen.fight}
          nameOf={nameOf}
          title={`${ROUNDS.find(({ stage }) => stage === chosen.stage)?.name} ${chosen.index + 1}경기`}
        />
      ) : null}
    </>
  );
}
