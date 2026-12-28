// 단계, 조 짝, 추첨, 상의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의
// app/game-api/src/tournament/{worker,workerHelpers}.ts, app/game-engine/src/tournament/finalizer.ts, turn/tournamentAutoStart.ts.
import { rngFor, type Rng } from '@opensamguk/shared';
import { TICKS_PER_MONTH } from '../clock/constants';
import { apportion } from '../betting/payout';
import type { TournamentReachKey } from '../contest/config';
import type { ContestEffects } from '../contest/effects';
import { credit } from '../contest/purse';
import type { TournamentRecord } from '../contest/records';
import {
  TOURNAMENT_GROUPS,
  TOURNAMENT_PRELIMINARY_PASS,
  TOURNAMENT_SIZE,
  tournamentNextTick,
  type ContestState,
  type GroupPlace,
  type OpenTournament,
  type TournamentBet,
  type TournamentFightState,
  type TournamentMatchState,
  type TournamentParticipant,
} from '../contest/state';
import { number, subject } from '../contest/text';
import { lineageActive, lineageYear } from '../lineage/eligibility';
import { developmentCost } from '../commands/developmentCost';
import type { DeepReadonly, WorldState } from '../model/world';
import { resolveTournamentMatch, tournamentLevel, tournamentStat, type TournamentEvent } from './match';

type Fight = TournamentFightState;
type GeneralState = WorldState['generals'][number];
export const TOURNAMENT_EVENT_NAMES: Record<TournamentEvent, string> = {
  total: '전력전',
  leadership: '통솔전',
  strength: '일기토',
  intel: '설전',
};
const CALLED: Record<TournamentEvent, string> = { total: '영웅', leadership: '명사', strength: '용사', intel: '책사' };
const REACH_LABELS: Record<TournamentReachKey, string> = {
  round16: '16강 진출',
  quarterfinal: '8강 진출',
  semifinal: '4강 진출',
  final: '준우승',
  champion: '우승',
};
/** 상을 받을 때 순위 점수에 더한다. */
const REACH_SCORES: Record<TournamentReachKey, number> = {
  round16: 1,
  quarterfinal: 1,
  semifinal: 2,
  final: 2,
  champion: 2,
};

/** 대진 한 단계에서 비긴 횟수가 경기 수의 이 배에 이르면, 그 뒤로 비긴 경기는 추첨으로 승자를 가린다. */
export const TOURNAMENT_DRAWS_PER_MATCH = 3;

const PRELIMINARY_PAIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 3],
  [1, 6],
  [2, 5],
  [4, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
  [0, 5],
  [1, 4],
  [2, 7],
  [3, 6],
  [0, 6],
  [1, 7],
  [2, 4],
  [3, 5],
  [0, 7],
  [1, 2],
  [3, 4],
  [5, 6],
];
const FINAL_PAIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 3],
  [0, 2],
  [1, 3],
  [0, 3],
  [1, 2],
];
export const PRELIMINARY_PHASES = PRELIMINARY_PAIRS.length * 2;
export const DRAW_PHASES = TOURNAMENT_GROUPS * TOURNAMENT_PRELIMINARY_PASS;
export const FINAL_PHASES = FINAL_PAIRS.length;
/** 예선은 두 바퀴다. 둘째 바퀴에서는 공격과 수비를 바꾼다. */
export function groupPair(stage: 2 | 4, phase: number): readonly [number, number] {
  if (stage === 4) return FINAL_PAIRS[phase]!;
  const [a, b] = PRELIMINARY_PAIRS[phase % PRELIMINARY_PAIRS.length]!;
  return phase < PRELIMINARY_PAIRS.length ? [a, b] : [b, a];
}
// 16강 자리마다 본선 조와 그 조의 순위다. 이웃한 둘이 맞붙는다.
const ROUND16_GROUPS = [0, 4, 1, 5, 2, 6, 3, 7, 4, 0, 5, 1, 6, 2, 7, 3] as const;

export const groupPoints = (row: Pick<GroupPlace, 'win' | 'draw'>): number => row.win * 3 + row.draw;
const place = (group: number, seat: number): GroupPlace => ({
  group,
  seat,
  win: 0,
  draw: 0,
  lose: 0,
  score: 0,
  rank: null,
});

type StageKey = 'preliminary' | 'final';
type Participants = readonly DeepReadonly<TournamentParticipant>[];
/** 승점, 득실, 번호 순서로 조의 순위를 매긴다. */
export function rankGroup<T extends DeepReadonly<TournamentParticipant>>(
  rows: readonly T[],
  stage: StageKey,
  group: number,
): T[] {
  return rows
    .filter((row) => row[stage]?.group === group)
    .sort(
      (a, b) => groupPoints(b[stage]!) - groupPoints(a[stage]!) || b[stage]!.score - a[stage]!.score || a.id - b.id,
    );
}

const snapshot = (general: DeepReadonly<GeneralState>, manual: boolean, fee: number): TournamentParticipant => ({
  id: general.id,
  name: general.name,
  kind: general.userId === null ? 'npc' : 'human',
  manual,
  fee,
  leadership: general.leadership,
  strength: general.strength,
  intel: general.intel,
  level: tournamentLevel(general.experience),
  preliminary: null,
  final: null,
});
const tournamentRng = (contest: DeepReadonly<ContestState>, seq: number, ...scope: (string | number)[]): Rng =>
  rngFor(contest.seed, 'tournament', seq, ...scope);
const groupSizes = (rows: Participants): number[] => {
  const sizes = Array.from({ length: TOURNAMENT_GROUPS }, () => 0);
  for (const row of rows) if (row.preliminary) sizes[row.preliminary.group]!++;
  return sizes;
};

/** 대회를 연다. 한 턴 동안 신청을 받는다. */
export function openTournament(
  state: WorldState,
  contest: ContestState,
  tick: number,
  event: TournamentEvent,
  effects: ContestEffects,
): OpenTournament {
  const open: OpenTournament = {
    seq: contest.tournament.nextSeq++,
    event,
    stage: 1,
    phase: 0,
    openedTick: tick,
    baseTick: tick + TICKS_PER_MONTH,
    steps: 0,
    participants: [],
    preliminaryFights: Array.from({ length: TOURNAMENT_GROUPS }, () => null),
    finalFights: Array.from({ length: TOURNAMENT_GROUPS }, () => null),
    matches: [],
    bets: [],
    last: null,
  };
  contest.tournament.open = open;
  const emperorId = state.governance?.throne.emperorGeneralId;
  const opener = (emperorId != null && state.generals[emperorId]?.name) || contest.tournament.lastChampion;
  effects.news.push({
    kind: 'tournament',
    text: `【대회】 ${opener ? `황제 ${opener}의 명으로 ` : ''}${TOURNAMENT_EVENT_NAMES[event]} 대회가 열립니다! 천하의 ${CALLED[event]}들을 모집합니다!`,
  });
  return open;
}

/** 진행 중인 대회가 없는 달마다 부른다. */
export function startMonthlyTournament(
  state: WorldState,
  contest: ContestState,
  tick: number,
  effects: ContestEffects,
): void {
  const row = contest.tournament;
  if (row.open) return;
  const rng = rngFor(contest.seed, 'tournament-start', tick);
  if (rng.int(1, 100) > contest.config.tournament.startPercent) return;
  if (!row.pattern.length) {
    // 전력전은 다섯 번에 두 번 열린다.
    const rest: TournamentEvent[] = ['total', 'total', 'leadership', 'strength', 'intel'];
    while (rest.length) row.pattern.push(...rest.splice(rng.int(0, rest.length - 1), 1));
  }
  openTournament(state, contest, tick, row.pattern.pop()!, effects);
}

/** 직접 신청한 장수는 빈자리가 있는 조 가운데 하나에 바로 들어간다. */
export function joinTournament(contest: ContestState, general: GeneralState, fee: number): void {
  const open = contest.tournament.open!;
  const sizes = groupSizes(open.participants);
  const group = tournamentRng(contest, open.seq, 'manual', open.participants.length, general.id).pick(
    sizes.flatMap((size, index) => (size < TOURNAMENT_SIZE / TOURNAMENT_GROUPS ? [index] : [])),
  );
  general.gold -= fee;
  open.participants.push({ ...snapshot(general, true, fee), preliminary: place(group, sizes[group]!) });
}

/** 능력치가 높을수록 자주 뽑힌다. */
function drawWeighted(pool: TournamentParticipant[], event: TournamentEvent, count: number, rng: Rng) {
  const rows = pool.map((item) => {
    const stat = tournamentStat(event, item);
    return { item, weight: Math.max(1, Math.round(stat * Math.sqrt(stat))) };
  });
  const picked: TournamentParticipant[] = [];
  let total = rows.reduce((sum, row) => sum + row.weight, 0);
  while (picked.length < count && rows.length) {
    let roll = rng.int(1, total);
    let index = 0;
    while (roll > rows[index]!.weight) roll -= rows[index++]!.weight;
    const [row] = rows.splice(index, 1);
    total -= row!.weight;
    picked.push(row!.item);
  }
  return picked;
}

/** 자동 신청을 켠 장수, 남은 NPC, 무명장수 순서로 예순네 자리를 채우고 가장 빈 조부터 앉힌다. */
function fillTournament(state: WorldState, contest: ContestState, open: OpenTournament, tick: number): void {
  const off = new Set(contest.tournament.autoOff);
  const active = Object.values(state.generals)
    .filter((general) => lineageActive(state, general.id, tick))
    .sort((a, b) => a.id - b.id);
  const fill = (name: string, accept: (general: GeneralState) => boolean) => {
    const taken = new Set(open.participants.map((row) => row.id));
    const pool = active.filter((general) => !taken.has(general.id) && accept(general));
    open.participants.push(
      ...drawWeighted(
        pool.map((general) => snapshot(general, false, 0)),
        open.event,
        TOURNAMENT_SIZE - open.participants.length,
        tournamentRng(contest, open.seq, name),
      ),
    );
  };
  fill('fill-auto', (general) => !off.has(general.id));
  fill('fill-npc', (general) => general.userId === null);
  for (let id = -1; open.participants.length < TOURNAMENT_SIZE; id--)
    open.participants.push({
      id,
      name: '무명장수',
      kind: 'nameless',
      manual: false,
      fee: 0,
      leadership: 10,
      strength: 10,
      intel: 10,
      level: 10,
      preliminary: null,
      final: null,
    });
  const sizes = groupSizes(open.participants);
  for (const row of open.participants) {
    if (row.preliminary) continue;
    const group = sizes.indexOf(Math.min(...sizes));
    row.preliminary = place(group, sizes[group]!++);
  }
}

function fightMatch(
  contest: ContestState,
  open: OpenTournament,
  kind: 'group' | 'knockout',
  attacker: TournamentParticipant,
  defender: TournamentParticipant,
  matchIndex: number,
  effects: ContestEffects,
  mustDecide = false,
) {
  const played = resolveTournamentMatch(
    { event: open.event, kind, attacker, defender },
    tournamentRng(contest, open.seq, 'match', open.stage, open.phase, matchIndex),
  );
  const result =
    mustDecide && played.result === 'draw'
      ? {
          ...played,
          result: tournamentRng(contest, open.seq, 'tiebreak', open.stage, open.phase, matchIndex).pick([
            'attacker',
            'defender',
          ] as const),
        }
      : played;
  if (attacker.id > 0 && defender.id > 0)
    effects.standings.push({
      type: 'match',
      event: open.event,
      attackerId: attacker.id,
      defenderId: defender.id,
      result: result.result,
    });
  const fight: Fight = {
    attackerId: attacker.id,
    defenderId: defender.id,
    result: result.result,
    initialEnergy: [result.initialEnergy.attacker, result.initialEnergy.defender],
    exchanges: result.exchanges.map((row) => [
      row.attackerEnergy,
      row.defenderEnergy,
      row.attackerDamage,
      row.defenderDamage,
      (row.attackerFury ? 1 : 0) + (row.defenderFury ? 2 : 0),
    ]),
  };
  return { result, fight };
}

function playGroups(contest: ContestState, open: OpenTournament, stage: 2 | 4, effects: ContestEffects): void {
  const key: StageKey = stage === 2 ? 'preliminary' : 'final';
  const [left, right] = groupPair(stage, open.phase);
  const fights = stage === 2 ? open.preliminaryFights : open.finalFights;
  for (let group = 0; group < TOURNAMENT_GROUPS; group++) {
    const seat = (index: number) =>
      open.participants.find((row) => row[key]?.group === group && row[key]!.seat === index)!;
    const attacker = seat(left);
    const defender = seat(right);
    const { result, fight } = fightMatch(contest, open, 'group', attacker, defender, group, effects);
    fights[group] = fight;
    // 원작의 식 그대로다. 공격 쪽이 더 많이 때린 만큼을 이긴 쪽에 더하므로 수비 쪽이 이기면 득실이 줄어든다.
    const gap = Math.round((result.totalDamage.defender - result.totalDamage.attacker) / 50);
    if (result.result === 'draw') {
      attacker[key]!.draw++;
      defender[key]!.draw++;
    } else {
      const [winner, loser] = result.result === 'attacker' ? [attacker, defender] : [defender, attacker];
      winner[key]!.win++;
      loser[key]!.lose++;
      winner[key]!.score += gap;
      loser[key]!.score -= gap;
    }
  }
  const phases = stage === 2 ? PRELIMINARY_PHASES : FINAL_PHASES;
  if (++open.phase < phases) return;
  for (let group = 0; group < TOURNAMENT_GROUPS; group++)
    rankGroup(open.participants, key, group).forEach((row, index) => {
      row[key]!.rank = index + 1;
    });
  open.stage = stage + 1;
  open.phase = 0;
}

/** 예선 1위 여덟, 2위 여덟, 나머지 열여섯 순서로 한 사람씩 본선 조에 넣는다. */
function drawFinal(contest: ContestState, open: OpenTournament): void {
  const seed = open.phase < 8 ? 1 : open.phase < 16 ? 2 : 3;
  const pool = open.participants.filter((row) => {
    const rank = row.preliminary!.rank!;
    return !row.final && rank <= TOURNAMENT_PRELIMINARY_PASS && (seed === 3 ? rank > 2 : rank === seed);
  });
  const picked = tournamentRng(contest, open.seq, 'draw', open.phase).pick(pool);
  picked.final = place(open.phase % TOURNAMENT_GROUPS, Math.floor(open.phase / TOURNAMENT_GROUPS));
  if (++open.phase < DRAW_PHASES) return;
  open.stage = 4;
  open.phase = 0;
}

function assignRound16(open: OpenTournament): void {
  const seats = ROUND16_GROUPS.map((group, index) =>
    open.participants.find((row) => row.final?.group === group && row.final.rank === (index % 2) + 1)!,
  );
  open.matches = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    stage: 7,
    index,
    attackerId: seats[index * 2]!.id,
    defenderId: seats[index * 2 + 1]!.id,
    winnerId: null,
    fight: null,
  }));
}

export const addTournamentBet = (bets: TournamentBet[], bet: TournamentBet): void => {
  const row = bets.find((entry) => entry.generalId === bet.generalId && entry.targetId === bet.targetId);
  if (row && row.userId === bet.userId) row.amount += bet.amount;
  else bets.push(bet);
};
export const round16Ids = (open: { matches: readonly DeepReadonly<TournamentMatchState>[] }): number[] =>
  open.matches.filter((row) => row.stage === 7).flatMap((row) => [row.attackerId, row.defenderId]);

/** 돈을 걸 수 있는 16강 진출자다. 원작처럼 무명장수에게는 걸 수 없다. */
export const tournamentBetTargets = (open: Parameters<typeof round16Ids>[0]): number[] =>
  round16Ids(open).filter((id) => id > 0);

/** 금이 넉넉한 NPC가 저마다 한 사람에게 건다. */
function placeNpcBets(state: WorldState, contest: ContestState, open: OpenTournament, tick: number): void {
  const targets = tournamentBetTargets(open).sort((a, b) => a - b);
  if (!targets.length) return;
  const years = lineageYear(state, tick) - state.startYear;
  const amount = Math.max(10, Math.floor((3 + years) * 0.334) * 10);
  const rng = tournamentRng(contest, open.seq, 'npc-bets');
  for (const general of Object.values(state.generals).sort((a, b) => a.id - b.id)) {
    if (
      general.userId !== null ||
      !lineageActive(state, general.id, tick) ||
      general.gold < contest.config.tournament.bet.keepGold + amount
    )
      continue;
    general.gold -= amount;
    open.bets.push({ generalId: general.id, userId: null, targetId: rng.pick(targets), amount });
  }
}

function playKnockout(contest: ContestState, open: OpenTournament, effects: ContestEffects): boolean {
  const round = open.matches.filter((row) => row.stage === open.stage);
  const pending = round.filter((row) => row.winnerId === null);
  if (!pending.length) {
    if (open.stage === 10) return true;
    const stage = open.stage + 1;
    const nextId = open.matches.length + 1;
    for (let index = 0; index < round.length / 2; index++)
      open.matches.push({
        id: nextId + index,
        stage,
        index,
        attackerId: round[index * 2]!.winnerId!,
        defenderId: round[index * 2 + 1]!.winnerId!,
        winnerId: null,
        fight: null,
      });
    open.stage = stage;
    open.phase = 0;
    return false;
  }
  // 원작의 순서 그대로다. 끝난 경기가 빠지며 차례가 당겨지므로 한 칸씩 건너뛰며 돈다. 비긴 경기는 남아 다시 붙는다.
  const match = pending[open.phase] ?? pending[0]!;
  const find = (id: number) => open.participants.find((row) => row.id === id)!;
  // 걸음마다 한 경기를 하므로 걸음 수에서 끝난 경기를 빼면 이 단계에서 비긴 횟수다.
  const draws = open.phase - (round.length - pending.length);
  const { fight } = fightMatch(
    contest,
    open,
    'knockout',
    find(match.attackerId),
    find(match.defenderId),
    match.id,
    effects,
    draws >= TOURNAMENT_DRAWS_PER_MATCH * round.length,
  );
  match.fight = fight;
  match.winnerId = fight.result === 'draw' ? null : fight.result === 'attacker' ? match.attackerId : match.defenderId;
  open.last = { stage: open.stage, index: match.index };
  open.phase++;
  return false;
}

const matchLoser = (row: TournamentMatchState) => (row.winnerId === row.attackerId ? row.defenderId : row.attackerId);
/** 사람마다 마지막에 닿은 단계다. */
export function tournamentReaches(matches: readonly TournamentMatchState[]): Map<number, TournamentReachKey> {
  const reaches = new Map<number, TournamentReachKey>();
  const at = (stage: number) => matches.filter((row) => row.stage === stage);
  for (const [stage, reach] of [
    [7, 'round16'],
    [8, 'quarterfinal'],
    [9, 'semifinal'],
    [10, 'final'],
  ] as const)
    for (const row of at(stage)) for (const id of [row.attackerId, row.defenderId]) reaches.set(id, reach);
  for (const row of at(10)) if (row.winnerId !== null) reaches.set(row.winnerId, 'champion');
  return reaches;
}
/** 그 단계까지 더한 상이다. */
export function tournamentReward(
  config: DeepReadonly<ContestState>['config'],
  reach: TournamentReachKey,
  cost: number,
): { gold: number; experience: number; heritage: number } {
  const total = { gold: 0, experience: 0, heritage: 0 };
  for (const row of config.tournament.rewards) {
    total.gold += row.feeTimes * cost;
    total.experience += row.experience;
    if (row.heritage > 0) total.heritage = row.heritage;
    if (row.reach === reach) break;
  }
  return total;
}

const tournamentRecord = (
  open: OpenTournament,
  tick: number,
  rest: Pick<TournamentRecord, 'outcome' | 'championId' | 'runnerUpId' | 'rewards' | 'betting'>,
): TournamentRecord => ({
  kind: 'tournament',
  number: open.seq,
  event: open.event,
  openedTick: open.openedTick,
  closedTick: tick,
  participants: open.participants,
  preliminaryFights: open.preliminaryFights,
  finalFights: open.finalFights,
  matches: open.matches,
  ...rest,
});

function finishTournament(
  state: WorldState,
  contest: ContestState,
  open: OpenTournament,
  tick: number,
  effects: ContestEffects,
): void {
  const name = TOURNAMENT_EVENT_NAMES[open.event];
  const cost = developmentCost(state, tick);
  const final = open.matches.find((row) => row.stage === 10)!;
  const championId = final.winnerId!;
  const runnerUpId = matchLoser(final);
  const nameOf = (id: number) => open.participants.find((row) => row.id === id)!.name;
  const reward = (reach: TournamentReachKey) => tournamentReward(contest.config, reach, cost);
  const rewards: TournamentRecord['rewards'] = [];
  for (const [id, reach] of tournamentReaches(open.matches)) {
    if (id < 0) continue;
    const { gold, experience, heritage } = reward(reach);
    const paidTo = credit(state, id, { gold });
    rewards.push({ generalId: id, reach, gold, experience, paidTo });
    effects.standings.push({
      type: 'prize',
      event: open.event,
      generalId: id,
      score: REACH_SCORES[reach],
      champion: reach === 'champion',
    });
    if (paidTo === null) continue;
    const receiver = state.generals[paidTo]!;
    receiver.experience += experience;
    effects.logs.push({
      generalId: paidTo,
      text: `${name} 대회 ${REACH_LABELS[reach]}! 금 ${number(gold)}의 상금과 약간의 명성을 얻었습니다.`,
    });
    if (reach === 'champion' || reach === 'final')
      effects.logs.push({ generalId: paidTo, text: `${name} 대회에서 ${REACH_LABELS[reach]}` });
    if (receiver.userId !== null && heritage > 0)
      effects.heritage.push({
        userId: receiver.userId,
        kind: 'TOURNAMENT',
        delta: heritage,
        key: `tournament:${open.seq}:${id}`,
        text: `${name} 대회 ${REACH_LABELS[reach]}`,
      });
  }
  const total = open.bets.reduce((sum, row) => sum + row.amount, 0);
  const winners = open.bets.filter((row) => row.targetId === championId);
  const winnerTotal = winners.reduce((sum, row) => sum + row.amount, 0);
  let paid = 0;
  if (winnerTotal > 0) {
    const shares = apportion(
      total,
      winners.map((row) => row.amount),
    );
    winners.forEach((row, index) => {
      const gold = shares[index]!;
      const receiver = credit(state, row.generalId, { gold });
      if (receiver === null) return;
      paid += gold;
      effects.logs.push({ generalId: receiver, text: `${name}의 베팅이 맞아 ${number(gold)}의 금을 받았습니다!` });
    });
  }
  effects.news.push(
    {
      kind: 'tournament',
      text: `【대회】 ${name} 대회에서 ${subject(nameOf(championId))} 우승, ${subject(nameOf(runnerUpId))} 준우승을 차지해 천하에 이름을 떨칩니다!`,
    },
    {
      kind: 'tournament',
      text: `【대회】 ${name} 대회의 우승자는 ${number(reward('champion').gold)}, 준우승자는 ${number(reward('final').gold)}의 상금과 약간의 명성을 받습니다!`,
    },
  );
  effects.records.push(
    tournamentRecord(open, tick, {
      outcome: 'finished',
      championId,
      runnerUpId,
      rewards,
      betting: { total, paid, lost: total - paid, winnerTotal },
    }),
  );
  contest.tournament.lastChampion = nameOf(championId);
  contest.tournament.open = null;
}

/** 때가 된 한 걸음을 옮긴다. 예정된 때를 기준으로 셈하므로 늦게 처리해도 결과가 같다. */
export function advanceTournament(state: WorldState, contest: ContestState, effects: ContestEffects): void {
  const open = contest.tournament.open!;
  const tick = tournamentNextTick(open);
  open.steps++;
  if (open.stage === 1) {
    fillTournament(state, contest, open, tick);
    open.stage = 2;
    open.phase = 0;
  } else if (open.stage === 2 || open.stage === 4) playGroups(contest, open, open.stage, effects);
  else if (open.stage === 3) drawFinal(contest, open);
  else if (open.stage === 5) {
    assignRound16(open);
    placeNpcBets(state, contest, open, tick);
    // 한 턴 동안 베팅을 받는다. 다음 걸음은 베팅 마감이다.
    Object.assign(open, { stage: 6, phase: 0, baseTick: tick + TICKS_PER_MONTH, steps: 0 });
  } else if (open.stage === 6) Object.assign(open, { stage: 7, phase: 0 });
  else if (playKnockout(contest, open, effects)) finishTournament(state, contest, open, tick, effects);
}

/** 대회를 멈추고 받은 참가비와 건 금을 돌려준다. */
export function cancelTournament(
  state: WorldState,
  contest: ContestState,
  tick: number,
  effects: ContestEffects,
): void {
  const open = contest.tournament.open!;
  for (const row of open.participants) if (row.fee > 0) credit(state, row.id, { gold: row.fee });
  let paid = 0;
  for (const row of open.bets) if (credit(state, row.generalId, { gold: row.amount }) !== null) paid += row.amount;
  const total = open.bets.reduce((sum, row) => sum + row.amount, 0);
  effects.records.push(
    tournamentRecord(open, tick, {
      outcome: 'cancelled',
      championId: null,
      runnerUpId: null,
      rewards: [],
      betting: { total, paid, lost: total - paid, winnerTotal: 0 },
    }),
  );
  contest.tournament.open = null;
}

/** 관리자가 여는 대회는 원작처럼 전력전이다. */
export const ADMIN_TOURNAMENT_EVENT: TournamentEvent = 'total';

/** 원작 전투 로그를 한 줄씩 적는다. */
export function tournamentFightLines(fight: DeepReadonly<Fight>, attacker: string, defender: string): string[] {
  const [left, right] = fight.initialEnergy;
  const digits = (value: number) => String(value).padStart(3, '0');
  const lines = [`● ${attacker} (${left}) vs (${right}) ${defender}`];
  fight.exchanges.forEach(([attackerEnergy, defenderEnergy, attackerDamage, defenderDamage, fury], index) => {
    if (fury & 1) lines.push(`● ${attacker}의 분노의 일격!`);
    if (fury & 2) lines.push(`● ${defender}의 분노의 일격!`);
    lines.push(
      `● ${String(index + 1).padStart(2, '0')}合 : ${digits(attackerEnergy)}(-${digits(attackerDamage)}) vs (-${digits(defenderDamage)})${digits(defenderEnergy)}`,
    );
  });
  const last = fight.exchanges.at(-1);
  if (fight.result !== 'draw' && last && last[0] > 0 && last[1] > 0)
    lines.push('● 승부가 나지 않아 추첨으로 승자를 가렸습니다.');
  lines.push(
    fight.result === 'draw' ? `● ${attacker} 무승부!` : `● ${fight.result === 'attacker' ? attacker : defender} 승리!`,
  );
  return lines;
}
