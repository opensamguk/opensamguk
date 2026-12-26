import type { CandidateBoard, GeneralCandidate } from '@opensamguk/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import styles from '../contest/Contest.module.css';
import { formatWhen } from '../contest/contestView';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC } from '../trpc';
import { ErrorState, LoadingState } from '../ui/States';
import { displayName } from '../game/names';
import own from './Affairs.module.css';

export type CandidatePick = { window: number; candidate: GeneralCandidate };
const STATS = [
  ['leadership', '통솔'],
  ['strength', '무력'],
  ['intel', '지력'],
  ['politics', '정치'],
  ['charm', '매력'],
] as const;

export function CandidateCards({
  board,
  picked,
  onPick,
}: {
  board: CandidateBoard;
  picked: number | null;
  onPick: (index: number) => void;
}) {
  return (
    <>
      <p className={styles.muted}>후보는 {formatWhen(board.changes)}에 새 사람으로 바뀝니다.</p>
      <div className={own.candidates} role="group" aria-label="장수 후보">
        {board.rows.map((row) => (
          <button
            key={row.index}
            type="button"
            className={own.candidate}
            aria-pressed={picked === row.index}
            disabled={row.taken}
            onClick={() => onPick(row.index)}
          >
            <strong>{displayName(row.name)}</strong>
            <span>
              {row.sex === 'MALE' ? '남' : '여'}, 특기 {row.specialty}
            </span>
            <span className="num">
              {STATS.flatMap(([key, label]) =>
                row.stats[key] === undefined ? [] : [`${label} ${row.stats[key]}`],
              ).join(', ')}
            </span>
            <span className={styles.muted}>
              숙련 {row.proficiency.map((item) => `${item.name} ${item.grade}`).join(', ')}
            </span>
            {row.taken ? <span>같은 이름의 장수가 있습니다</span> : null}
          </button>
        ))}
      </div>
    </>
  );
}

/** 후보에서 장수를 고른다. 처음 만들 때와 다시 고를 때 함께 쓴다. */
export function CandidatePicker({
  worldId,
  busy,
  label,
  onPick,
}: {
  worldId: string;
  busy: boolean;
  label: string;
  onPick: (pick: CandidatePick, personality: string) => void;
}) {
  const trpc = useTRPC();
  const id = useId();
  const query = useQuery({
    ...trpc.affair.candidates.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: 60_000,
  });
  const rules = useQuery({ ...trpc.general.mine.queryOptions({ worldId }), retry: retryUnlessClientError });
  const [picked, setPicked] = useState<{ window: number; index: number } | null>(null);
  const [personality, setPersonality] = useState('');
  if (!query.data || !rules.data)
    return query.isError || rules.isError ? (
      <ErrorState
        title="후보를 불러오지 못했습니다"
        onRetry={() => {
          void query.refetch();
          void rules.refetch();
        }}
      />
    ) : (
      <LoadingState />
    );
  if (!query.data.enabled) return <p className={styles.muted}>{query.data.reason}</p>;
  const board = query.data;
  // 후보가 바뀌면 앞 기간의 번호는 다른 사람을 가리키므로 고른 것을 버린다.
  const index = picked?.window === board.window ? picked.index : null;
  const candidate = board.rows.find((row) => row.index === index && !row.taken);
  return (
    <div className={own.fields} style={{ maxWidth: 'none' }}>
      <CandidateCards
        board={board}
        picked={index}
        onPick={(next) => setPicked({ window: board.window, index: next })}
      />
      <div className={styles.actions}>
        <label htmlFor={id}>성격</label>
        <select
          id={id}
          className="kit-input"
          value={personality}
          onChange={(event) => setPersonality(event.target.value)}
        >
          <option value="">고르세요</option>
          {(rules.data.creationRules.personalities ?? []).map((row) => (
            <option key={row.name} value={row.name}>
              {displayName(row.name)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="kit-button"
          data-kind="accent"
          disabled={busy || !candidate || !personality}
          onClick={() => candidate && onPick({ window: board.window, candidate }, personality)}
        >
          {candidate ? `${displayName(candidate.name)}, ${label}` : label}
        </button>
      </div>
    </div>
  );
}
