import { displayName } from '../game/names';
import type { NationBettingBoard, NationBettingDetail, NationBettingSummary } from '@opensamguk/shared';
import { useId, useState } from 'react';
import { DataTable } from '../ui/DataTable';
import { NationBadge } from '../ui/NationBadge';
import { EmptyState } from '../ui/States';
import styles from './Contest.module.css';
import { ActionButton, ContestStatus, Section } from './ContestParts';
import { formatWhen, number, readAmount } from './contestView';
import type { ContestNotice } from './useContestRequest';

const phaseText = (row: NationBettingSummary) =>
  row.phase === 'finished' ? '종료' : row.phase === 'locked' ? '베팅 마감' : `${formatWhen(row.closes)}까지`;

export function NationBettingList({
  board,
  picked,
  onPick,
}: {
  board: Extract<NationBettingBoard, { enabled: true }>;
  picked: number | null;
  onPick: (id: number) => void;
}) {
  if (board.bettings.length === 0)
    return (
      <EmptyState title="아직 열린 국가 베팅이 없습니다">
        살아남을 나라나 천하를 통일할 나라를 맞히는 베팅입니다. 때가 되면 저절로 열립니다.
      </EmptyState>
    );
  return (
    <Section title="베팅 목록">
      <ul className={styles.bettingList}>
        {board.bettings.map((row) => (
          <li key={row.id}>
            <button type="button" aria-pressed={row.id === picked} onClick={() => onPick(row.id)}>
              <span className="num">
                {row.opened.year}년 {row.opened.month}월
              </span>
              <strong>{row.name}</strong>
              <span className={styles.muted}>{phaseText(row)}</span>
              <span className="num">총 {number(row.total)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function NationBettingDetailView({
  board,
  busy,
  notice,
  onBet,
}: {
  board: Extract<NationBettingDetail, { enabled: true }>;
  busy: string | null;
  notice: ContestNotice | null;
  onBet: (selection: number[], amount: number) => Promise<boolean>;
}) {
  const { betting, candidates, choices, rules } = board;
  const [selection, setSelection] = useState<number[]>([]);
  const [amount, setAmount] = useState('');
  const amountId = useId();
  const open = betting.phase === 'open';
  const limit = { min: rules.min, max: Math.min(rules.max, board.remaining), step: rules.step };
  const value = readAmount(amount, limit);
  const full = selection.length === betting.selectCount;
  const staked = Math.max(1, betting.total - betting.bonus);
  const toggle = (index: number) =>
    setSelection((now) =>
      now.includes(index)
        ? now.filter((item) => item !== index)
        : betting.selectCount === 1
          ? [index]
          : now.length < betting.selectCount
            ? [...now, index].sort((a, b) => a - b)
            : now,
    );
  return (
    <>
      <Section title={betting.name} note={`${phaseText(betting)}, 총 ${number(betting.total)}포인트`}>
        {board.result?.outcome === 'refunded' ? (
          <p className={styles.notice} data-tone="info">
            결과를 정하지 못해 건 포인트를 모두 돌려주었습니다.
          </p>
        ) : null}
        <div className={styles.nationGrid} role="group" aria-label={`나라 ${betting.selectCount}곳 고르기`}>
          {candidates.map((row) => {
            const picked = selection.includes(row.index);
            return (
              <button
                key={row.index}
                type="button"
                className={styles.nationCard}
                aria-pressed={open ? picked : undefined}
                data-won={row.won === true}
                data-fallen={!row.standing}
                disabled={!open || (!picked && full && betting.selectCount > 1)}
                onClick={() => toggle(row.index)}
              >
                <NationBadge name={row.nation.name} color={row.nation.color} />
                <span className="num">
                  국력 {number(row.power)}, 장수 {row.generals}, 도시 {row.cities}
                </span>
                <span className="num">선택률 {((row.staked / staked) * 100).toFixed(1)}%</span>
                {row.won === true ? <strong>적중</strong> : !row.standing ? <span>멸망</span> : null}
              </button>
            );
          })}
        </div>
        {open ? (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!full || value === null || !board.canBet.ok) return;
              void onBet(selection, value).then((ok) => {
                if (ok) setAmount('');
              });
            }}
          >
            <strong>
              {selection.length === 0
                ? `나라 ${betting.selectCount}곳을 고르세요`
                : selection
                    .map((index) => candidates.find((row) => row.index === index)?.nation.name ?? '')
                    .map(displayName)
                    .join(', ')}
              {betting.selectCount > 1 && selection.length > 0 ? ` (${selection.length}/${betting.selectCount})` : null}
            </strong>
            <label htmlFor={amountId}>걸 유산 포인트</label>
            <input
              id={amountId}
              className="kit-input num"
              type="number"
              inputMode="numeric"
              step={rules.step}
              min={rules.min}
              max={limit.max}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <ActionButton
              allowed={board.canBet}
              busy={busy !== null || !full || value === null}
              kind="accent"
              type="submit"
            >
              베팅
            </ActionButton>
            <span className={styles.muted}>
              남은 포인트 {number(board.points)}, 이 베팅에 쓴 포인트 {number(board.mine)}.{' '}
              {limit.max < rules.min
                ? '지금은 더 걸 수 없습니다.'
                : `10포인트 단위로 ${number(limit.max)}까지 걸 수 있습니다.`}
            </span>
          </form>
        ) : null}
        <ContestStatus board={board} notice={notice} />
      </Section>
      {choices.length > 0 ? (
        <Section title="배당 순위">
          <DataTable
            rows={choices}
            rowKey={(row) => row.selection.join('-')}
            mobileDetails={['mine', 'expected']}
            columns={[
              { key: 'names', label: '고른 나라', render: (row) => row.names.join(', ') },
              {
                key: 'staked',
                label: '걸린 포인트',
                numeric: true,
                sortValue: (row) => row.staked,
                render: (row) => number(row.staked),
              },
              {
                key: 'mine',
                label: '내 베팅',
                numeric: true,
                sortValue: (row) => row.mine,
                render: (row) => (row.mine > 0 ? number(row.mine) : '—'),
              },
              {
                key: 'expected',
                label: betting.phase === 'finished' ? '받은 포인트' : '맞히면 받을 포인트',
                numeric: true,
                sortValue: (row) => row.expected,
                render: (row) => (row.mine > 0 ? number(row.expected) : '—'),
              },
              {
                key: 'multiplier',
                label: betting.phase === 'finished' ? '배율' : '기대 배율',
                numeric: true,
                sortValue: (row) => row.multiplier,
                render: (row) => `${row.multiplier}배`,
              },
            ]}
          />
        </Section>
      ) : null}
    </>
  );
}
