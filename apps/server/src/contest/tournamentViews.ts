import {
  checkContestActor,
  checkTournamentAdmin,
  checkTournamentBet,
  checkTournamentJoin,
  developmentCost,
  groupPoints,
  rankGroup,
  round16Ids,
  TOURNAMENT_EVENTS,
  TOURNAMENT_FINAL_PASS,
  TOURNAMENT_GROUPS,
  TOURNAMENT_PRELIMINARY_PASS,
  TOURNAMENT_REACHES,
  TOURNAMENT_SIZE,
  TOURNAMENT_STEPS_PER_TURN,
  tournamentBetRemaining,
  tournamentBetTargets,
  tournamentFightLines,
  tournamentNextTick,
  tournamentRecordSchema,
  tournamentReward,
  tournamentStat,
  TICKS_PER_MONTH,
  type DeepReadonly,
  type OpenTournament,
  type TournamentEvent,
  type TournamentFightState,
  type TournamentMatchState,
  type TournamentParticipant,
} from '@opensamguk/rules';
import type {
  TournamentBettingBoard,
  TournamentBoard,
  TournamentBracketMatch,
  TournamentCurrent,
  TournamentDetail,
  TournamentFight,
  TournamentGroup,
  TournamentHistory,
  TournamentRankings,
  TournamentStage,
  TournamentSummary,
} from '@opensamguk/shared';
import { timeOf, type ContestSnapshot, type TimeWorld } from './access';
import { PAGE, personViews, recordRows, twoPlaces, type PersonView, type Tx } from './records';

type World = TimeWorld & { id: string; turnTermMinutes: number };
type Entrants = readonly DeepReadonly<TournamentParticipant>[];
const ROUNDS = [
  [7, 8],
  [8, 4],
  [9, 2],
  [10, 1],
] as const;

const nameIn = (participants: Entrants) => (id: number) => {
  const row = participants.find((entry) => entry.id === id);
  if (!row) throw new Error('대회에 참가하지 않은 장수입니다.');
  return row;
};

function fightView(fight: DeepReadonly<TournamentFightState>, participants: Entrants, person: PersonView) {
  const find = nameIn(participants);
  const attacker = find(fight.attackerId);
  const defender = find(fight.defenderId);
  const view: TournamentFight = {
    attacker: person(attacker),
    defender: person(defender),
    result: fight.result,
    initialEnergy: { attacker: fight.initialEnergy[0], defender: fight.initialEnergy[1] },
    exchanges: fight.exchanges.map(([attackerEnergy, defenderEnergy, attackerDamage, defenderDamage, fury], index) => ({
      phase: index + 1,
      attackerEnergy,
      defenderEnergy,
      attackerDamage,
      defenderDamage,
      attackerFury: (fury & 1) !== 0,
      defenderFury: (fury & 2) !== 0,
    })),
    lines: tournamentFightLines(fight, attacker.name, defender.name),
  };
  return view;
}

export function groupViews(
  open: { event: TournamentEvent; participants: Entrants },
  key: 'preliminary' | 'final',
  fights: readonly DeepReadonly<TournamentFightState | null>[],
  person: PersonView,
): TournamentGroup[] {
  const pass = key === 'preliminary' ? TOURNAMENT_PRELIMINARY_PASS : TOURNAMENT_FINAL_PASS;
  return Array.from({ length: TOURNAMENT_GROUPS }, (_, index) => {
    const last = fights[index] ?? null;
    return {
      index,
      rows: rankGroup(open.participants, key, index).map((row, at) => {
        const { seat, win, draw, lose, score, rank } = row[key]!;
        return {
          person: person(row),
          manual: row.manual,
          kind: row.kind,
          stat: tournamentStat(open.event, row),
          level: row.level,
          seat,
          win,
          draw,
          lose,
          points: groupPoints(row[key]!),
          score,
          rank: rank ?? at + 1,
          advanced: rank === null ? null : rank <= pass,
        };
      }),
      lastFight: last ? fightView(last, open.participants, person) : null,
    };
  });
}

/** 열다섯 경기를 모두 낸다. 아직 오르지 않은 자리는 비운다. 대진이 없으면 빈 배열이다. */
export function bracketView(
  participants: Entrants,
  matches: readonly DeepReadonly<TournamentMatchState>[],
  person: PersonView,
): TournamentBracketMatch[] {
  if (!matches.length) return [];
  const find = nameIn(participants);
  const at = (stage: number, index: number) => matches.find((row) => row.stage === stage && row.index === index);
  const seat = (id: number | null | undefined) => (id == null ? null : person(find(id)));
  return ROUNDS.flatMap(([stage, count]) =>
    Array.from({ length: count }, (_, index) => {
      const match = at(stage, index);
      return {
        stage,
        index,
        attacker: seat(match ? match.attackerId : at(stage - 1, index * 2)?.winnerId),
        defender: seat(match ? match.defenderId : at(stage - 1, index * 2 + 1)?.winnerId),
        winnerId: match?.winnerId ?? null,
        fight: match?.fight && match.winnerId !== null ? fightView(match.fight, participants, person) : null,
      };
    }),
  );
}

const STAGE_REACH: Record<number, string> = { 7: '16강', 8: '8강', 9: '4강', 10: '결승' };
function reachOf(open: DeepReadonly<OpenTournament>, me: number | null): string | null {
  const row = open.participants.find((entry) => entry.id === me);
  if (!row) return null;
  const last = open.matches.findLast((match) => match.attackerId === me || match.defenderId === me);
  if (last) return STAGE_REACH[last.stage]!;
  return row.final ? '본선' : '예선';
}

function currentView(
  world: World,
  open: DeepReadonly<OpenTournament>,
  me: number | null,
  person: PersonView,
): TournamentCurrent {
  return {
    seq: open.seq,
    event: open.event,
    stage: open.stage as TournamentStage,
    phase: open.phase,
    opened: timeOf(world, open.openedTick),
    next: timeOf(world, tournamentNextTick(open)),
    matchTicks: Math.round(TICKS_PER_MONTH / TOURNAMENT_STEPS_PER_TURN),
    matchSeconds: Math.round((world.turnTermMinutes * 60) / TOURNAMENT_STEPS_PER_TURN),
    maxEntrants: TOURNAMENT_SIZE,
    entrantCount: open.participants.length,
    preliminary: groupViews(open, 'preliminary', open.preliminaryFights, person),
    final: open.stage >= 3 ? groupViews(open, 'final', open.finalFights, person) : [],
    bracket: bracketView(open.participants, open.matches, person),
    lastMatch: open.last ? { ...open.last } : null,
    mine: { entered: open.participants.some((row) => row.id === me), reach: reachOf(open, me) },
  };
}

const summarySchema = tournamentRecordSchema.omit({ matches: true, preliminaryFights: true, finalFights: true });
type SummaryRecord = ReturnType<typeof summarySchema.parse>;
function summaryView(world: World, record: SummaryRecord, person: PersonView): TournamentSummary {
  const find = nameIn(record.participants);
  const seat = (id: number | null) => (id === null ? null : person(find(id)));
  return {
    seq: record.number,
    event: record.event,
    opened: timeOf(world, record.openedTick),
    closed: timeOf(world, record.closedTick),
    outcome: record.outcome,
    champion: seat(record.championId),
    runnerUp: seat(record.runnerUpId),
  };
}
export async function tournamentHistory(
  tx: Tx,
  world: World,
  before?: number,
  limit = PAGE,
): Promise<TournamentHistory> {
  const { rows, next } = await recordRows(tx, world.id, 'tournament', limit, before);
  const records = rows.map((row) => summarySchema.parse(row.data));
  const person = await personViews(
    tx,
    world.id,
    records.flatMap((row) => [row.championId, row.runnerUpId]),
  );
  return { rows: records.map((record) => summaryView(world, record, person)), next };
}

export async function tournamentBoard(snapshot: ContestSnapshot): Promise<TournamentBoard> {
  const { tx, world, state, contest, userId, me, allow, allowAdmin, base } = snapshot;
  const { open, autoOff } = contest.tournament;
  const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
  const person = await personViews(tx, world.id, open?.participants.map((row) => row.id) ?? []);
  const fee = developmentCost(state, world.clockTick);
  return {
    ...base,
    current: open ? currentView(world, open, me, person) : null,
    last: (await tournamentHistory(tx, world, undefined, 1)).rows[0] ?? null,
    fee,
    rewards: TOURNAMENT_REACHES.map((reach) => {
      const { gold, experience } = tournamentReward(contest.config, reach, fee);
      return { reach, gold, experience };
    }),
    canJoin: allow((id, tick) => checkTournamentJoin(state, id, tick)),
    auto: me === null ? null : !autoOff.includes(me),
    canSetAuto: allow((id, tick) => checkContestActor(state, id, tick)),
    admin:
      user?.role === 'ADMIN'
        ? {
            canStart: allowAdmin(() => checkTournamentAdmin(state, 'tournament.start')),
            canCancel: allowAdmin(() => checkTournamentAdmin(state, 'tournament.cancel')),
          }
        : null,
  };
}

/** 누가 걸었는지는 내지 않는다. 대상별 합계와 내가 건 금만 보인다. */
export async function tournamentBetting(snapshot: ContestSnapshot): Promise<TournamentBettingBoard> {
  const { tx, world, state, contest, userId, me, allow, base } = snapshot;
  const { open } = contest.tournament;
  const { min, max, keepGold } = contest.config.tournament.bet;
  const person = await personViews(tx, world.id, open?.participants.map((row) => row.id) ?? []);
  const bets = open?.bets ?? [];
  const sum = (rows: typeof bets) => rows.reduce((acc, row) => acc + row.amount, 0);
  const total = sum(bets);
  const own = bets.filter((row) => row.userId === userId);
  const accepting = open !== null && open.stage === 6 && world.clockTick < open.baseTick;
  const current = open ? currentView(world, open, me, person) : null;
  const targets = open ? tournamentBetTargets(open) : [];
  return {
    ...base,
    current: current && {
      seq: current.seq,
      event: current.event,
      stage: current.stage,
      phase: current.phase,
      next: current.next,
      matchSeconds: current.matchSeconds,
      bracket: current.bracket,
      lastMatch: current.lastMatch,
    },
    open: accepting,
    closes: accepting ? timeOf(world, open.baseTick) : null,
    rows: open
      ? round16Ids(open).map((id) => {
          const staked = sum(bets.filter((row) => row.targetId === id));
          const mine = sum(own.filter((row) => row.targetId === id));
          return {
            person: person(nameIn(open.participants)(id)),
            total: staked,
            mine,
            odds: staked ? twoPlaces(total / staked) : null,
            expected: staked ? Math.floor((mine * total) / staked) : 0,
            bettable: targets.includes(id),
          };
        })
      : [],
    total,
    mine: sum(own),
    rules: { min, max, keepGold },
    remaining: me !== null && accepting ? tournamentBetRemaining(state, me) : 0,
    canBet: allow((id, tick) => checkTournamentBet(state, id, tick)),
  };
}

export async function tournamentDetail(tx: Tx, world: World, seq: number): Promise<TournamentDetail | null> {
  const row = await tx.contestRecord.findUnique({
    where: { worldId_kind_number: { worldId: world.id, kind: 'tournament', number: seq } },
  });
  if (!row) return null;
  const record = tournamentRecordSchema.parse(row.data);
  const { matches, preliminaryFights, finalFights, ...summary } = record;
  const heirs = record.rewards.flatMap((reward) => (reward.paidTo === null ? [] : [reward.paidTo]));
  const person = await personViews(tx, world.id, [...record.participants.map((entry) => entry.id), ...heirs]);
  const names = new Map(
    (
      await tx.general.findMany({ where: { worldId: world.id, id: { in: heirs } }, select: { id: true, name: true } })
    ).map((general) => [general.id, general.name]),
  );
  const { total, paid, winnerTotal } = record.betting;
  return {
    ...summaryView(world, summary, person),
    preliminary: groupViews(record, 'preliminary', preliminaryFights, person),
    final: record.participants.some((entry) => entry.final) ? groupViews(record, 'final', finalFights, person) : [],
    bracket: bracketView(record.participants, matches, person),
    rewards: record.rewards.map(({ generalId, reach, gold, experience, paidTo }) => ({
      person: person(nameIn(record.participants)(generalId)),
      reach,
      gold,
      experience,
      paidTo: paidTo === null ? null : person({ id: paidTo, name: names.get(paidTo) ?? '알 수 없음' }),
    })),
    betting: total > 0 ? { total, paid, winnerTotal } : null,
  };
}

type RankRow = {
  generalId: number;
  name: string;
  userId: string | null;
  portraitId: number | null;
  leadership: number;
  strength: number;
  intel: number;
  games: number;
  win: number;
  draw: number;
  lose: number;
  score: number;
  prizes: number;
};
/** 원작의 순서다. 점수, 경기, 승, 무는 많은 쪽이, 패는 적은 쪽이 앞선다. */
export async function tournamentRankings(tx: Tx, world: World): Promise<TournamentRankings> {
  const result: TournamentRankings = [];
  for (const event of TOURNAMENT_EVENTS) {
    const rows = await tx.$queryRaw<RankRow[]>`
      SELECT s."generalId", g.name, g."userId", g."portraitId", g.leadership, g.strength, g.intel,
        s.games, s.win, s.draw, s.lose, s.score, s.prizes
      FROM "TournamentStanding" s
      JOIN "General" g ON g."worldId" = s."worldId" AND g.id = s."generalId" AND g."removedAt" IS NULL
      WHERE s."worldId" = ${world.id} AND s.event = ${event}
      ORDER BY s.score DESC, s.games DESC, s.win DESC, s.draw DESC, s.lose ASC, s."generalId" ASC
      LIMIT 30`;
    result.push({
      event,
      rows: rows.map((row, index) => ({
        rank: index + 1,
        person: { id: row.generalId, name: row.name, portraitId: row.portraitId },
        human: row.userId !== null,
        stat: tournamentStat(event, row),
        games: row.games,
        win: row.win,
        draw: row.draw,
        lose: row.lose,
        score: row.score,
        prizes: row.prizes,
      })),
    });
  }
  return result;
}
