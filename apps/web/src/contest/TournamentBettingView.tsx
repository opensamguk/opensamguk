import { distinctNames } from '../game/names';
import type { TournamentBetRow, TournamentBettingBoard } from '@opensamguk/shared';
import { CONTEST_EVENT_NAMES, TOURNAMENT_STAGE_NAMES } from '@opensamguk/shared';
import { useId, useState } from 'react';
import { EmptyState } from '../ui/States';
import styles from './Contest.module.css';
import { ActionButton, Bracket, ContestStatus, Person, Section } from './ContestParts';
import { formatWhen, number, readAmount } from './contestView';
import type { ContestNotice } from './useContestRequest';

const PRESETS = [10, 20, 50, 100, 200, 500, 1000];
const NAMELESS = '무명장수에게는 걸 수 없습니다';

export function TournamentBettingView({
  board,
  busy,
  notice,
  onBet,
}: {
  board: Extract<TournamentBettingBoard, { enabled: true }>;
  busy: string | null;
  notice: ContestNotice | null;
  /** person.name은 화면에 보인 이름이다. */
  onBet: (seq: number, person: TournamentBetRow['person'], amount: number) => Promise<boolean>;
}) {
  const { current, rows, rules } = board;
  const [target, setTarget] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const amountId = useId();
  const chosen = rows.find((row) => row.person.id === target && row.bettable);
  const nameOf = distinctNames(rows.map((row) => row.person));
  const limit = { min: rules.min, max: Math.max(0, board.remaining) };
  const value = readAmount(amount, limit);
  return (
    <>
      <div className={styles.summary}>
        <dl>
          <div>
            <dt>대회</dt>
            <dd>
              {current ? `${CONTEST_EVENT_NAMES[current.event]}, ${TOURNAMENT_STAGE_NAMES[current.stage]}` : '없음'}
            </dd>
          </div>
          <div>
            <dt>베팅 마감</dt>
            <dd className="num">{board.closes ? formatWhen(board.closes) : '—'}</dd>
          </div>
          <div>
            <dt>전체 베팅</dt>
            <dd className="num">금 {number(board.total)}</dd>
          </div>
          <div>
            <dt>내 베팅</dt>
            <dd className="num">
              금 {number(board.mine)} / {number(rules.max)}
            </dd>
          </div>
          <div>
            <dt>내 소지금</dt>
            <dd className="num">{board.me ? `금 ${number(board.me.gold)}` : '—'}</dd>
          </div>
        </dl>
        <ContestStatus board={board} notice={notice} />
      </div>
      {rows.length === 0 ? (
        <EmptyState title="아직 걸 사람이 정해지지 않았습니다">
          16강 대진이 나오면 우승할 장수에게 금을 걸 수 있습니다.
        </EmptyState>
      ) : (
        <Section title="우승 예상" note="건 금이 적은 사람일수록 배당이 높습니다">
          <div className={styles.betGrid} role="group" aria-label="우승할 장수 고르기">
            {rows.map((row) => (
              <button
                key={row.person.id}
                type="button"
                className={styles.betCard}
                aria-pressed={row === chosen}
                aria-label={`${nameOf(row.person.name)}, ${
                  row.bettable ? `배당 ${row.odds === null ? '없음' : `${row.odds}배`}` : NAMELESS
                }`}
                disabled={!row.bettable}
                onClick={() => setTarget(row.person.id === target ? null : row.person.id)}
              >
                <Person person={row.person} size={40} label={nameOf(row.person.name)} />
                <span className={styles.odds}>{row.odds === null ? '—' : `${row.odds}배`}</span>
                <span className={styles.betLine}>
                  {row.bettable ? (
                    <>
                      전체 <b className="num">{number(row.total)}</b>
                    </>
                  ) : (
                    NAMELESS
                  )}
                </span>
                {row.mine > 0 ? (
                  <span className={styles.betMine}>
                    내 베팅 {number(row.mine)}, 우승하면 {number(row.expected)}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!current || !chosen || value === null || !board.canBet.ok) return;
              void onBet(current.seq, { ...chosen.person, name: nameOf(chosen.person.name) }, value).then((ok) => {
                if (ok) setAmount('');
              });
            }}
          >
            <strong>{chosen ? `${nameOf(chosen.person.name)}에게` : '위에서 장수를 고르세요'}</strong>
            <label htmlFor={amountId}>걸 금</label>
            <input
              id={amountId}
              className="kit-input num"
              type="number"
              inputMode="numeric"
              min={rules.min}
              max={limit.max}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <span className={styles.presets} role="group" aria-label="자주 거는 금액">
              {PRESETS.filter((preset) => preset >= rules.min && preset <= limit.max).map((preset) => (
                <button key={preset} type="button" className={styles.preset} onClick={() => setAmount(String(preset))}>
                  {number(preset)}
                </button>
              ))}
            </span>
            <ActionButton
              allowed={board.canBet}
              busy={busy !== null || !chosen || value === null}
              kind="accent"
              type="submit"
            >
              베팅
            </ActionButton>
            <span className={styles.muted}>
              {limit.max < rules.min
                ? '지금은 더 걸 수 없습니다.'
                : `${number(rules.min)}~${number(limit.max)}금을 걸 수 있습니다. 금 ${number(rules.keepGold)}은 남겨야 합니다.`}
            </span>
          </form>
        </Section>
      )}
      {current && current.bracket.length > 0 ? (
        <Section title="16강 승자전">
          <Bracket
            key={current.seq}
            matches={current.bracket}
            lastMatch={current.lastMatch}
            myId={board.me?.generalId ?? null}
            extra={(person, stage) => {
              const odds = stage === 7 ? rows.find((row) => row.person.id === person.id)?.odds : null;
              return odds ? <span className={`${styles.muted} num`}>{odds}배</span> : null;
            }}
          />
        </Section>
      ) : null}
    </>
  );
}
