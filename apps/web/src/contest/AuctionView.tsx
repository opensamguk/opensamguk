import { displayName } from '../game/names';
import type {
  AuctionBoard,
  AuctionKind,
  AuctionOpenInput,
  AuctionRow,
  ContestResource,
  UniqueAuctionBoard,
  UniqueAuctionDetail,
  UniqueAuctionRow,
} from '@opensamguk/shared';
import { useId, useState } from 'react';
import { DataTable } from '../ui/DataTable';
import { EmptyState, ErrorState } from '../ui/States';
import styles from './Contest.module.css';
import { ActionButton, ContestStatus, Section } from './ContestParts';
import { formatWhen, number, readAmount } from './contestView';
import type { ContestNotice } from './useContestRequest';

const RESOURCE: Record<ContestResource, string> = { gold: '금', rice: '쌀' };
export type AuctionDraft = Pick<AuctionOpenInput, 'kind' | 'amount' | 'turns' | 'startBid' | 'finishBid'>;
type Board = Extract<AuctionBoard, { enabled: true }>;
type UniqueBoard = Extract<UniqueAuctionBoard, { available: true }>;
const SLOT: Record<string, string> = { horse: '명마', weapon: '명검', book: '명서', tool: '도구' };

function BidForm({
  label,
  unit,
  min,
  max,
  allowed,
  busy,
  extendable = false,
  onBid,
}: {
  label: string;
  unit: string;
  min: number;
  max: number;
  allowed: AuctionRow['canBid'];
  busy: boolean;
  /** 1순위로 끝날 때 마감을 한 번 미룰 수 있으면 고르는 칸을 둔다. */
  extendable?: boolean;
  onBid: (amount: number, extend: boolean) => Promise<boolean>;
}) {
  const [text, setText] = useState(String(min));
  const [extend, setExtend] = useState(false);
  const id = useId();
  const value = readAmount(text, { min, max });
  // 남이 값을 올려도 적어 둔 값과 연장 선택은 그대로 둔다. 얼마를 더 부를지는 본인이 고친다.
  const short = text.trim() !== '' && Number(text) < min;
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (value !== null && allowed.ok) void onBid(value, extendable && extend);
      }}
    >
      <strong>{label}</strong>
      <label htmlFor={id}>입찰가 ({unit})</label>
      <input
        id={id}
        className="kit-input num"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {extendable ? (
        <label>
          <input type="checkbox" checked={extend} onChange={(event) => setExtend(event.target.checked)} /> 1순위로
          끝나면 한 턴 연장
        </label>
      ) : null}
      <ActionButton allowed={allowed} busy={busy || value === null} kind="accent" type="submit">
        입찰
      </ActionButton>
      {short && min <= max ? (
        <span role="status">
          적은 값 {number(Number(text))}은 부를 수 있는 가장 낮은 값 {number(min)}보다 적습니다. 값을 고쳐 주세요.
        </span>
      ) : null}
      <span className={styles.muted}>
        {min < max
          ? `${number(min)}부터 ${number(max)}까지 부를 수 있습니다.`
          : min === max
            ? `${number(min)}만 부를 수 있습니다.`
            : `${number(min)}부터 부를 수 있는데 낼 수 있는 값은 ${number(Math.max(0, max))}까지입니다.`}
      </span>
    </form>
  );
}

function ResourceTable({
  title,
  rows,
  picked,
  onPick,
}: {
  title: string;
  rows: AuctionRow[];
  picked: number | null;
  onPick: (id: number) => void;
}) {
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className={styles.muted}>열린 {title} 경매가 없습니다.</p>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          mobileDetails={['host', 'bidder', 'unit', 'finish', 'closes']}
          columns={[
            {
              key: 'lot',
              label: '매물',
              sortValue: (row) => row.lot.amount,
              render: (row) => (
                <button
                  type="button"
                  className={styles.linkButton}
                  aria-pressed={row.id === picked}
                  onClick={() => onPick(row.id)}
                >
                  {row.id}번, {RESOURCE[row.lot.resource]} {number(row.lot.amount)}
                </button>
              ),
            },
            {
              key: 'host',
              label: '판매자',
              render: (row) => (row.hostedByMe ? '나' : displayName(row.host?.name ?? '상인')),
            },
            {
              key: 'bidder',
              label: '입찰자',
              render: (row) => (row.highest ? (row.highest.mine ? '나' : displayName(row.highest.person.name)) : '—'),
            },
            {
              key: 'bid',
              label: '입찰가',
              numeric: true,
              sortValue: (row) => row.highest?.amount ?? row.startBid,
              render: (row) => (
                <span className={row.highest ? undefined : styles.muted}>
                  {RESOURCE[row.pay]} {number(row.highest?.amount ?? row.startBid)}
                  {row.highest ? '' : ' (시작가)'}
                </span>
              ),
            },
            {
              key: 'unit',
              label: '단가',
              numeric: true,
              sortValue: (row) => row.unitPrice,
              render: (row) => row.unitPrice?.toFixed(2) ?? '—',
            },
            {
              key: 'finish',
              label: '마감가',
              numeric: true,
              sortValue: (row) => row.finishBid,
              render: (row) => `${RESOURCE[row.pay]} ${number(row.finishBid)}`,
            },
            {
              key: 'closes',
              label: '거래 종료',
              sortValue: (row) => row.closes.tick,
              render: (row) => formatWhen(row.closes),
            },
          ]}
        />
      )}
    </Section>
  );
}

const between = (value: number, base: number, percent: { min: number; max: number }) =>
  value * 100 >= base * percent.min && value * 100 <= base * percent.max;

export function openProblem(draft: Record<'amount' | 'turns' | 'startBid' | 'finishBid', number>, board: Board) {
  const { rules, me } = board;
  if (Object.values(draft).some((value) => !Number.isInteger(value))) return '빈칸을 모두 숫자로 채우세요.';
  if (draft.amount < rules.amount.min || draft.amount > rules.amount.max)
    return `수량은 ${number(rules.amount.min)}~${number(rules.amount.max)}입니다.`;
  if (draft.turns < rules.turns.min || draft.turns > rules.turns.max)
    return `기간은 ${rules.turns.min}~${rules.turns.max}턴입니다.`;
  if (!between(draft.startBid, draft.amount, rules.startBidPercent))
    return `시작가는 수량의 ${rules.startBidPercent.min}~${rules.startBidPercent.max}%여야 합니다.`;
  if (!between(draft.finishBid, draft.amount, rules.finishBidPercent))
    return `마감가는 수량의 ${rules.finishBidPercent.min}~${rules.finishBidPercent.max}%여야 합니다.`;
  if (draft.finishBid * 100 < draft.startBid * rules.finishOverStartPercent)
    return `마감가는 시작가의 ${rules.finishOverStartPercent}% 이상이어야 합니다.`;
  return me === null ? '장수가 있어야 경매를 열 수 있습니다.' : null;
}

function OpenForm({
  board,
  busy,
  onOpen,
}: {
  board: Board;
  busy: boolean;
  onOpen: (draft: AuctionDraft) => Promise<boolean>;
}) {
  const id = useId();
  const [kind, setKind] = useState<AuctionKind>('buyRice');
  const [text, setText] = useState({ amount: '1000', turns: '24', startBid: '500', finishBid: '2000' });
  const lot: ContestResource = kind === 'buyRice' ? 'rice' : 'gold';
  const pay: ContestResource = lot === 'rice' ? 'gold' : 'rice';
  const read = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));
  const draft = {
    amount: read(text.amount),
    turns: read(text.turns),
    startBid: read(text.startBid),
    finishBid: read(text.finishBid),
  };
  const owned = board.me ? board.me[lot] : 0;
  const problem =
    openProblem(draft, board) ??
    (owned - draft.amount < board.rules.keep[lot]
      ? `${RESOURCE[lot]} ${number(board.rules.keep[lot])}을 남겨야 합니다. 지금 ${number(owned)}입니다.`
      : null);
  const field = (key: keyof typeof text, label: string) => (
    <span className={styles.field}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        className="kit-input num"
        type="number"
        inputMode="numeric"
        value={text[key]}
        onChange={(event) => setText((now) => ({ ...now, [key]: event.target.value }))}
      />
    </span>
  );
  return (
    <Section title="경매 열기" note={`${RESOURCE[lot]}을 내놓고 ${RESOURCE[pay]}을 받습니다`}>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (problem === null && board.canOpen.ok) void onOpen({ kind, ...draft });
        }}
      >
        <span className={styles.toggle} role="group" aria-label="내놓을 것">
          {(['buyRice', 'sellRice'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="kit-tab-h"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {value === 'buyRice' ? '쌀 내놓기' : '금 내놓기'}
            </button>
          ))}
        </span>
        {field('amount', `수량 (${RESOURCE[lot]})`)}
        {field('turns', '기간 (턴)')}
        {field('startBid', `시작가 (${RESOURCE[pay]})`)}
        {field('finishBid', `마감가 (${RESOURCE[pay]})`)}
        <ActionButton allowed={board.canOpen} busy={busy || problem !== null} kind="accent" type="submit">
          경매 열기
        </ActionButton>
        <span className={styles.muted} role="status">
          {problem ?? '마감가를 부르는 사람이 나오면 한 턴 뒤에 끝납니다.'}
        </span>
      </form>
    </Section>
  );
}

export function ResourceAuctionView({
  board,
  busy,
  notice,
  onBid,
  onOpen,
}: {
  board: Board;
  busy: string | null;
  notice: ContestNotice | null;
  onBid: (auction: AuctionRow, amount: number) => Promise<boolean>;
  onOpen: (draft: AuctionDraft) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const chosen = [...board.buyRice, ...board.sellRice].find((row) => row.id === picked);
  return (
    <>
      <div className={styles.summary}>
        <dl>
          <div>
            <dt>내 금</dt>
            <dd className="num">{board.me ? number(board.me.gold) : '—'}</dd>
          </div>
          <div>
            <dt>내 쌀</dt>
            <dd className="num">{board.me ? number(board.me.rice) : '—'}</dd>
          </div>
        </dl>
        <ContestStatus board={board} notice={notice} />
      </div>
      <ResourceTable title="쌀 구매" rows={board.buyRice} picked={picked} onPick={setPicked} />
      <ResourceTable title="쌀 판매" rows={board.sellRice} picked={picked} onPick={setPicked} />
      {chosen ? (
        chosen.nextBid === null ? (
          <p className={styles.muted}>{chosen.id}번 경매는 마감가까지 찼습니다.</p>
        ) : (
          <BidForm
            key={chosen.id}
            label={`${chosen.id}번, ${RESOURCE[chosen.lot.resource]} ${number(chosen.lot.amount)}`}
            unit={RESOURCE[chosen.pay]}
            min={chosen.nextBid}
            max={chosen.finishBid}
            allowed={chosen.canBid}
            busy={busy !== null}
            onBid={(amount) => onBid(chosen, amount)}
          />
        )
      ) : board.buyRice.length + board.sellRice.length > 0 ? (
        <p className={styles.muted}>매물을 누르면 입찰할 수 있습니다.</p>
      ) : null}
      <OpenForm board={board} busy={busy !== null} onOpen={onOpen} />
      <Section title="이전 경매" note="최근 20건">
        {board.recent.length === 0 ? (
          <p className={styles.muted}>끝난 경매가 없습니다.</p>
        ) : (
          <ul className={styles.recent}>
            {board.recent.map((row) => (
              <li key={row.id} data-outcome={row.outcome}>
                <span className={`${styles.muted} num`}>
                  {row.closed.year}년 {row.closed.month}월
                </span>{' '}
                {row.text}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function UniqueTable({
  title,
  rows,
  picked,
  onPick,
}: {
  title: string;
  rows: UniqueAuctionRow[];
  picked: number | null;
  onPick: (id: number) => void;
}) {
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className={styles.muted}>{title}이 없습니다.</p>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          mobileDetails={['host', 'closes', 'extend', 'first']}
          columns={[
            {
              key: 'title',
              label: '경매명',
              render: (row) => (
                <button
                  type="button"
                  className={styles.linkButton}
                  aria-pressed={row.id === picked}
                  onClick={() => onPick(row.id)}
                >
                  {row.id}번, {row.title}
                </button>
              ),
            },
            { key: 'host', label: '주최자', render: (row) => (row.hostedByMe ? '나' : row.hostAlias) },
            {
              key: 'closes',
              label: '종료',
              sortValue: (row) => row.closes.tick,
              render: (row) => formatWhen(row.closes),
            },
            { key: 'extend', label: '연장', render: (row) => (row.extendable ? '남음' : '소진') },
            {
              key: 'first',
              label: '1순위',
              render: (row) => (row.highest ? (row.highest.mine ? '나' : row.highest.alias) : '—'),
            },
            {
              key: 'points',
              label: '포인트',
              numeric: true,
              sortValue: (row) => row.highest?.amount ?? row.startBid,
              render: (row) => number(row.highest?.amount ?? row.startBid),
            },
          ]}
        />
      )}
    </Section>
  );
}

function UniqueOpenForm({
  unique,
  busy,
  onOpen,
}: {
  unique: UniqueBoard;
  busy: boolean;
  onOpen: (itemKey: string, amount: number) => Promise<boolean>;
}) {
  const id = useId();
  const [key, setKey] = useState('');
  const [text, setText] = useState(String(unique.minBid));
  const item = unique.items.find((row) => row.key === key);
  const max = Math.max(unique.minBid, unique.points);
  const amount = readAmount(text, { min: unique.minBid, max });
  return (
    <Section title="경매 열기" note="연 사람이 첫 입찰자가 되고 부른 포인트를 바로 냅니다">
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (item?.canOpen.ok && amount !== null) void onOpen(item.key, amount);
        }}
      >
        <span className={styles.field}>
          <label htmlFor={`${id}-item`}>구할 유니크</label>
          <select id={`${id}-item`} className="kit-input" value={key} onChange={(event) => setKey(event.target.value)}>
            <option value="">고르세요</option>
            {[...new Set(unique.items.map((row) => row.slot))].map((slot) => (
              <optgroup key={slot} label={SLOT[slot] ?? slot}>
                {unique.items
                  .filter((row) => row.slot === slot)
                  .map((row) => (
                    <option key={row.key} value={row.key} disabled={!row.canOpen.ok}>
                      {row.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </span>
        <span className={styles.field}>
          <label htmlFor={`${id}-amount`}>첫 입찰가 (유산 포인트)</label>
          <input
            id={`${id}-amount`}
            className="kit-input num"
            type="number"
            inputMode="numeric"
            min={unique.minBid}
            max={max}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </span>
        <ActionButton
          allowed={item?.canOpen ?? unique.canOpen}
          busy={busy || !item || amount === null}
          kind="accent"
          type="submit"
        >
          경매 열기
        </ActionButton>
        <span className={styles.muted} role="status">
          {item ? item.description : `${number(unique.minBid)} 포인트부터 열 수 있고 24턴 동안 입찰을 받습니다.`}
        </span>
      </form>
    </Section>
  );
}

export function UniqueAuctionView({
  board,
  detail,
  detailError,
  picked,
  onPick,
  busy,
  notice,
  onBid,
  onOpen,
}: {
  board: Board;
  detail: UniqueAuctionDetail | null;
  /** 고른 경매를 읽지 못했으면 다시 읽는 함수다. */
  detailError: (() => void) | null;
  picked: number | null;
  onPick: (id: number) => void;
  busy: string | null;
  notice: ContestNotice | null;
  onBid: (id: number, amount: number, extend: boolean) => Promise<boolean>;
  onOpen: (itemKey: string, amount: number) => Promise<boolean>;
}) {
  const { unique } = board;
  if (!unique.available) return <EmptyState title="유니크 경매를 쓸 수 없습니다">{unique.reason}</EmptyState>;
  return (
    <>
      <div className={styles.summary}>
        <dl>
          <div>
            <dt>내 가명</dt>
            <dd>{unique.alias}</dd>
          </div>
          <div>
            <dt>유산 포인트</dt>
            <dd className="num">{number(unique.points)}</dd>
          </div>
        </dl>
        <ContestStatus board={board} notice={notice} />
      </div>
      {detailError ? <ErrorState title="경매 내용을 새로 불러오지 못했습니다" onRetry={detailError} /> : null}
      {detail ? (
        <Section title={`${detail.id}번, ${detail.title}`}>
          <dl className={styles.facts}>
            <div>
              <dt>주최자</dt>
              <dd>{detail.hostedByMe ? '나' : detail.hostAlias}</dd>
            </div>
            <div>
              <dt>종료</dt>
              <dd className="num">{formatWhen(detail.closes)}</dd>
            </div>
            <div>
              <dt>늦어도</dt>
              <dd className="num">{formatWhen(detail.latestCloses)}</dd>
            </div>
          </dl>
          {detail.bids.length === 0 ? (
            <p className={styles.muted}>아직 입찰한 사람이 없습니다.</p>
          ) : (
            <DataTable
              rows={detail.bids}
              rowKey={(row) => `${row.at.tick}-${row.amount}`}
              columns={[
                { key: 'alias', label: '입찰자', render: (row) => (row.mine ? '나' : row.alias) },
                { key: 'amount', label: '포인트', numeric: true, render: (row) => number(row.amount) },
                { key: 'at', label: '시각', render: (row) => formatWhen(row.at) },
              ]}
            />
          )}
          {detail.phase === 'open' ? (
            <BidForm
              key={detail.id}
              label={detail.item.name}
              unit="유산 포인트"
              min={detail.nextBid}
              max={detail.maxBid}
              allowed={detail.canBid}
              busy={busy !== null || detailError !== null}
              extendable={detail.extendable}
              onBid={(amount, extend) => onBid(detail.id, amount, extend)}
            />
          ) : null}
        </Section>
      ) : null}
      <UniqueTable title="진행 중인 경매" rows={unique.open} picked={picked} onPick={onPick} />
      <UniqueOpenForm unique={unique} busy={busy !== null} onOpen={onOpen} />
      <UniqueTable title="종료된 경매" rows={unique.finished} picked={picked} onPick={onPick} />
    </>
  );
}
