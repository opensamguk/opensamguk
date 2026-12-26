import {
  bettingRecordSchema,
  checkNationBet,
  matchedCount,
  nationStaked,
  standingNations,
  type BettingRecord,
  type DeepReadonly,
  type NationBettingState,
} from '@opensamguk/rules';
import type {
  NationBettingBoard,
  NationBettingChoice,
  NationBettingDetail,
  NationBettingSummary,
} from '@opensamguk/shared';
import { heritageBalance } from '../heritage/pgStore';
import { timeOf, type ContestSnapshot } from './access';
import { recordRows, twoPlaces } from './records';

type Row = Pick<
  DeepReadonly<NationBettingState>,
  'id' | 'name' | 'selectCount' | 'bonus' | 'openedTick' | 'closesTick' | 'candidates'
> & {
  bets: readonly DeepReadonly<Omit<BettingRecord['bets'][number], 'matched' | 'payout'> & { payout?: number }>[];
  record: BettingRecord | null;
};
const ofRecord = (record: BettingRecord): Row => ({ ...record, id: record.number, record });

/** 진행 중인 내기와 끝난 내기를 최근에 열린 것부터 낸다. 일정이 스무 개를 넘지 않는다. */
async function readRows({ tx, world, contest }: ContestSnapshot): Promise<Row[]> {
  const { rows } = await recordRows(tx, world.id, 'betting', 20);
  return [
    ...contest.nationBetting.open.map((row): Row => ({ ...row, record: null })),
    ...rows.map((row) => ofRecord(bettingRecordSchema.parse(row.data))),
  ].sort((a, b) => b.id - a.id);
}
const totalOf = (row: Row) => row.bonus + row.bets.reduce((sum, bet) => sum + bet.amount, 0);
function summaryView({ world }: ContestSnapshot, row: Row): NationBettingSummary {
  return {
    id: row.id,
    name: row.name,
    selectCount: row.selectCount,
    opened: timeOf(world, row.openedTick),
    closes: timeOf(world, row.closesTick),
    phase: row.record ? 'finished' : world.clockTick < row.closesTick ? 'open' : 'locked',
    total: totalOf(row),
    bonus: row.bonus,
  };
}
const rulesOf = ({ contest }: ContestSnapshot) => {
  const { min, max, step } = contest.config.nationBetting;
  return { min, max, step };
};

export async function nationBettingBoard(snapshot: ContestSnapshot): Promise<NationBettingBoard> {
  return {
    ...snapshot.base,
    bettings: (await readRows(snapshot)).map((row) => summaryView(snapshot, row)),
    points: await heritageBalance(snapshot.tx, snapshot.userId),
    rules: rulesOf(snapshot),
  };
}

/** 같은 선택을 하나로 묶는다. 진행 중이면 다 맞는다고 보고, 끝났으면 실제로 준 값으로 배율을 낸다. */
function choiceViews(row: Row, userId: string): NationBettingChoice[] {
  const groups = new Map<string, Row['bets'][number][]>();
  for (const bet of row.bets) {
    const key = bet.selection.join();
    groups.set(key, [...(groups.get(key) ?? []), bet]);
  }
  // 한 나라를 고르면 총액을, 여럿이면 다 맞힌 몫인 절반을 나눈다.
  const reward = totalOf(row) / (row.selectCount === 1 ? 1 : 2);
  return [...groups.values()]
    .map((bets) => {
      const sum = (rows: typeof bets, key: 'amount' | 'payout') => rows.reduce((acc, bet) => acc + (bet[key] ?? 0), 0);
      const selection = [...bets[0]!.selection];
      const own = bets.filter((bet) => bet.userId === userId);
      const staked = sum(bets, 'amount');
      const mine = sum(own, 'amount');
      return {
        selection,
        names: selection.map((index) => row.candidates[index]!.name),
        staked,
        mine,
        multiplier: twoPlaces((row.record ? sum(bets, 'payout') : reward) / staked),
        expected: row.record ? sum(own, 'payout') : Math.floor((mine * reward) / staked),
        matched: row.record?.outcome === 'settled' ? matchedCount(selection, row.record.winners) : null,
      };
    })
    .sort((a, b) => b.staked - a.staked || a.selection.join().localeCompare(b.selection.join()));
}

export async function nationBettingDetail(
  snapshot: ContestSnapshot,
  bettingId: number,
): Promise<NationBettingDetail | null> {
  const { tx, world, state, userId, allow, base } = snapshot;
  const row = (await readRows(snapshot)).find((entry) => entry.id === bettingId);
  if (!row) return null;
  const { record } = row;
  const standing = new Set(standingNations(state));
  const points = await heritageBalance(tx, userId);
  const rules = rulesOf(snapshot);
  const betting = summaryView(snapshot, row);
  const mine = nationStaked(row, userId);
  const left = betting.phase === 'open' ? Math.max(0, Math.min(rules.max - mine, points)) : 0;
  return {
    ...base,
    betting,
    candidates: row.candidates.map((nation, index) => ({
      index,
      nation: { id: nation.id, name: nation.name, color: nation.color },
      power: nation.power,
      generals: nation.generals,
      cities: nation.cities,
      standing: standing.has(nation.id),
      staked: row.bets.reduce((sum, bet) => sum + (bet.selection.includes(index) ? bet.amount : 0), 0),
      won: record?.outcome === 'settled' ? record.winners.includes(index) : null,
    })),
    choices: choiceViews(row, userId),
    result: record
      ? { outcome: record.outcome, winners: [...record.winners], closed: timeOf(world, record.closedTick) }
      : null,
    points,
    mine,
    remaining: left - (left % rules.step),
    rules,
    canBet: allow((id, tick) => checkNationBet(state, id, tick, { bettingId }, points)),
  };
}
