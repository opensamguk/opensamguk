import { describe, expect, it } from 'vitest';
import { contestReplay, exit } from '../../test/contestFixture';
import { TICKS_PER_MONTH as M } from '../clock/constants';
import { checkTournamentBet, checkTournamentJoin, decideContestInput } from '../contest/actions';
import type { ContestInputKindKey } from '../contest/actions';
import { DEFAULT_CONTEST_CONFIG } from '../contest/config';
import { applyMatchStanding, contestEffects, emptyStanding, type ContestEffects } from '../contest/effects';
import type { TournamentRecord } from '../contest/records';
import { advanceContests, settleContests } from '../contest/settle';
import { readContestState, tournamentNextTick } from '../contest/state';
import { cloneWorld } from '../model/clone';
import type { WorldState } from '../model/world';
import { TOURNAMENT_EVENTS, type TournamentEvent } from './match';
import {
  groupPair,
  openTournament,
  rankGroup,
  round16Ids,
  startMonthlyTournament,
  TOURNAMENT_DRAWS_PER_MATCH,
  tournamentBetTargets,
  tournamentFightLines,
  tournamentReward,
} from './season';
import { developmentCost } from '../commands/developmentCost';

function opened(event: TournamentEvent = 'total', npcs = 80) {
  const { state } = contestReplay(npcs);
  const effects = contestEffects();
  openTournament(state, state.contest!, 0, event, effects);
  return { state, effects };
}
function act(state: WorldState, actor: number | null, kind: ContestInputKindKey, payload: unknown, tick: number) {
  const outcome = decideContestInput(state, actor, kind, payload, tick);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome;
}
const merge = (target: ContestEffects, next: ContestEffects) => {
  for (const key of Object.keys(target) as (keyof ContestEffects)[]) (target[key] as unknown[]).push(...next[key]);
};
/** 원하는 단계가 될 때까지 한 걸음씩 옮긴다. */
function run(state: WorldState, until: (stage: number) => boolean, effects = contestEffects()) {
  let steps = 0;
  while (state.contest!.tournament.open && !until(state.contest!.tournament.open.stage)) {
    const next = advanceContests(state, tournamentNextTick(state.contest!.tournament.open));
    state = next.state;
    merge(effects, next.effects);
    if (++steps > 400) throw new Error('대회가 끝나지 않습니다.');
  }
  return { state, effects, steps };
}
const gold = (state: WorldState) => Object.values(state.generals).reduce((sum, row) => sum + row.gold, 0);

describe('INT-32 토너먼트', () => {
  it('대회가 없는 달마다 40%로 열리고 다섯 번에 두 번은 전력전이다', () => {
    const { state } = contestReplay(3);
    const contest = state.contest!;
    let started = 0;
    const events: TournamentEvent[] = [];
    for (let month = 1; month <= 2000; month++) {
      contest.tournament.open = null;
      startMonthlyTournament(state, contest, month * M, contestEffects());
      const open = contest.tournament.open as { event: TournamentEvent } | null;
      if (open) {
        started++;
        events.push(open.event);
      }
    }
    expect(started / 2000).toBeCloseTo(0.4, 1);
    for (let index = 0; index + 5 <= events.length; index += 5)
      expect(events.slice(index, index + 5).sort()).toEqual(['intel', 'leadership', 'strength', 'total', 'total']);
  });

  it('이미 열려 있으면 새로 열지 않고 같은 시드는 같은 달에 같은 종목을 연다', () => {
    const { state } = opened();
    const before = structuredClone(state.contest);
    startMonthlyTournament(state, state.contest!, M, contestEffects());
    expect(state.contest).toEqual(before);
    const first = settleContests(contestReplay(3).state, M);
    expect(settleContests(contestReplay(3).state, M)).toEqual(first);
  });

  it('여는 글에 황제나 지난 우승자를 적는다', () => {
    const { state, effects } = opened('strength', 3);
    expect(effects.news[0]!.text).toBe('【대회】 일기토 대회가 열립니다! 천하의 용사들을 모집합니다!');
    state.contest!.tournament.lastChampion = '여포';
    const next = contestEffects();
    openTournament(state, state.contest!, 0, 'intel', next);
    expect(next.news[0]!.text).toBe('【대회】 황제 여포의 명으로 설전 대회가 열립니다! 천하의 책사들을 모집합니다!');
  });

  it('참가비를 한 번만 걷고 빈 조에 바로 앉힌다', () => {
    const { state } = opened();
    expect(developmentCost(state, 0)).toBe(20);
    expect(developmentCost(state, 24 * M)).toBe(24);
    const joined = act(state, 1, 'tournament.join', { seq: 1 }, 10).state;
    const row = joined.contest!.tournament.open!.participants[0]!;
    expect(row).toMatchObject({ id: 1, kind: 'human', manual: true, fee: 20, preliminary: { seat: 0 } });
    expect(joined.generals[1]!.gold).toBe(2980);
    expect(checkTournamentJoin(joined, 1, 10)).toMatchObject({ code: 'ALREADY_ENTERED' });
    const again = act(joined, 1, 'tournament.join', { seq: 1 }, 11).state;
    expect(again).toEqual(joined);
    state.generals[2]!.gold = 19;
    expect(checkTournamentJoin(state, 2, 10)).toMatchObject({ message: '금이 부족합니다.' });
    expect(checkTournamentJoin(state, 3, M)).toMatchObject({ message: '참가 신청 기간이 아닙니다.' });
    expect(checkTournamentJoin(state, 3, 10, 2)).toMatchObject({ code: 'TOURNAMENT_CLOSED' });
  });

  it('자동 신청을 끈 장수는 뽑지 않고 NPC와 무명장수로 여덟 조를 채운다', () => {
    const { state } = opened('total', 20);
    let next = act(state, 2, 'tournament.join', { seq: 1 }, 5).state;
    next = act(next, 1, 'tournament.auto', { enabled: false }, 6).state;
    expect(next.contest!.tournament.autoOff).toEqual([1]);
    const filled = run(next, (stage) => stage === 2).state.contest!.tournament.open!;
    expect(filled.participants).toHaveLength(64);
    expect(filled.participants.some((row) => row.id === 1)).toBe(false);
    expect(filled.participants.filter((row) => row.kind === 'npc')).toHaveLength(20);
    expect(filled.participants.filter((row) => row.kind === 'nameless')).toHaveLength(42);
    for (let group = 0; group < 8; group++)
      expect(
        filled.participants
          .filter((row) => row.preliminary!.group === group)
          .map((row) => row.preliminary!.seat)
          .sort(),
      ).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(act(next, 1, 'tournament.auto', { enabled: true }, 7).state.contest!.tournament.autoOff).toEqual([]);
  });

  it('예선은 두 바퀴, 본선은 한 바퀴로 모두 한 번씩 만난다', () => {
    const count = (stage: 2 | 4, phases: number) => {
      const met = new Map<string, number>();
      for (let phase = 0; phase < phases; phase++) {
        const key = [...groupPair(stage, phase)].sort().join();
        met.set(key, (met.get(key) ?? 0) + 1);
      }
      return met;
    };
    expect([...count(2, 56).values()]).toEqual(Array(28).fill(2));
    expect([...count(4, 6).values()]).toEqual(Array(6).fill(1));
    expect(groupPair(2, 28)).toEqual([1, 0]);
  });

  it('단계마다 원작의 경기 수와 때를 지킨다', () => {
    const at = (state: WorldState) => tournamentNextTick(state.contest!.tournament.open!);
    const seen: Record<number, number> = {};
    let { state } = opened();
    expect(at(state)).toBe(M);
    for (const [stage, tick, count] of [
      [2, M + 167, 1],
      [3, M + Math.round((57 * M) / 60), 56],
      [4, M + Math.round((89 * M) / 60), 32],
      [5, M + Math.round((95 * M) / 60), 6],
      [6, M + Math.round((95 * M) / 60) + M, 1],
      [7, M + Math.round((95 * M) / 60) + M + 167, 1],
    ] as const) {
      const next = run(state, (current) => current === stage);
      state = next.state;
      seen[stage] = next.steps;
      expect([stage, at(state), next.steps]).toEqual([stage, tick, count]);
      if (stage === 3)
        for (let group = 0; group < 8; group++) {
          const rows = rankGroup(state.contest!.tournament.open!.participants, 'preliminary', group);
          expect(rows.map((row) => row.preliminary!.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
          expect(rows.every(({ preliminary: p }) => p!.win + p!.draw + p!.lose === 14)).toBe(true);
        }
      if (stage === 4) {
        const { participants } = state.contest!.tournament.open!;
        const finals = participants.filter((row) => row.final);
        expect(finals).toHaveLength(32);
        expect(finals.filter((row) => row.final!.seat === 0).every((row) => row.preliminary!.rank === 1)).toBe(true);
        expect(finals.filter((row) => row.final!.seat === 1).every((row) => row.preliminary!.rank === 2)).toBe(true);
        expect(finals.every((row) => row.preliminary!.rank! <= 4)).toBe(true);
      }
      if (stage === 6) {
        const open = state.contest!.tournament.open!;
        expect(new Set(round16Ids(open)).size).toBe(16);
        const place = (id: number) => open.participants.find((row) => row.id === id)!.final!;
        expect(
          open.matches.map((row) => [place(row.attackerId), place(row.defenderId)].map((p) => [p.group, p.rank])),
        ).toEqual(
          [
            [0, 4],
            [1, 5],
            [2, 6],
            [3, 7],
            [4, 0],
            [5, 1],
            [6, 2],
            [7, 3],
          ].map(([a, d]) => [
            [a, 1],
            [d, 2],
          ]),
        );
      }
    }
  });

  it.each(TOURNAMENT_EVENTS)('%s: 우승자를 가리고 상, 전적, 유산 포인트, 글을 한 번 남긴다', (event) => {
    const { state } = opened(event);
    // 능력치는 참가할 때 적어 두므로 먼저 올린다.
    Object.assign(state.generals[1]!, { leadership: 100, strength: 100, intel: 100 });
    const entered = act(state, 1, 'tournament.join', { seq: 1 }, 1).state;
    const { state: done, effects } = run(entered, () => false);
    expect(done.contest!.tournament.open).toBeNull();
    expect(readContestState(done.contest)).toEqual(done.contest);
    const [record] = effects.records as [TournamentRecord];
    expect(effects.records).toHaveLength(1);
    expect(record.matches.map((row) => row.stage)).toEqual([...Array(8).fill(7), ...Array(4).fill(8), 9, 9, 10]);
    expect(record.matches.every((row) => row.winnerId !== null)).toBe(true);
    const champion = record.participants.find((row) => row.id === record.championId)!;
    expect(done.contest!.tournament.lastChampion).toBe(champion.name);
    const reach = Object.fromEntries(
      ['round16', 'quarterfinal', 'semifinal', 'final', 'champion'].map((key) => [key, 0]),
    );
    for (const row of record.rewards) reach[row.reach]!++;
    expect(reach).toEqual({ round16: 8, quarterfinal: 4, semifinal: 2, final: 1, champion: 1 });
    expect(record.rewards.find((row) => row.reach === 'champion')).toMatchObject({ gold: 20 * 20, experience: 425 });
    expect(record.betting.total).toBe(record.betting.paid + record.betting.lost);
    // 예선 448경기, 본선 48경기, 대진 15경기 이상이다. 무명장수가 없는 대회라 모두 전적에 남는다.
    expect(effects.standings.filter((row) => row.type === 'match').length).toBeGreaterThanOrEqual(448 + 48 + 15);
    expect(effects.standings.filter((row) => row.type === 'prize')).toHaveLength(16);
    expect(effects.news).toHaveLength(2);
    // 유산 포인트는 상을 받은 사람 장수마다 닿은 단계만큼 한 번씩 나간다.
    const heritage = record.rewards.flatMap(({ generalId, reach }) => {
      const { userId } = done.generals[generalId]!;
      const delta = tournamentReward(DEFAULT_CONTEST_CONFIG, reach, 20).heritage;
      return userId === null ? [] : [{ userId, kind: 'TOURNAMENT', delta, key: `tournament:1:${generalId}` }];
    });
    expect(heritage.map((row) => row.userId)).toContain('user-1');
    expect(effects.heritage.map(({ userId, kind, delta, key }) => ({ userId, kind, delta, key }))).toEqual(heritage);
    // 상금만큼 늘고 참가비만큼 준다. 당첨이 없는 판돈은 사라진다.
    expect(gold(done) - gold(entered)).toBe(
      record.rewards.reduce((sum, row) => sum + row.gold, 0) - record.betting.lost,
    );
    expect(run(entered, () => false).state).toEqual(done);
  });

  it('AC-INT-32-3 서로 이기지 못하는 사람들만 모여도 추첨으로 우승자를 가린다', () => {
    const { state } = opened('total');
    for (const general of Object.values(state.generals))
      Object.assign(general, { leadership: 1, strength: 0, intel: 0 });
    const { state: done, effects } = run(state, () => false);
    expect(readContestState(done.contest).tournament.open).toBeNull();
    const [record] = effects.records as [TournamentRecord];
    expect(record.outcome).toBe('finished');
    expect(record.matches).toHaveLength(15);
    for (const { fight, winnerId, attackerId, defenderId } of record.matches) {
      expect(winnerId).toBe(fight!.result === 'attacker' ? attackerId : defenderId);
      expect(tournamentFightLines(fight!, '가', '나').slice(-2)).toEqual([
        '● 승부가 나지 않아 추첨으로 승자를 가렸습니다.',
        `● ${winnerId === attackerId ? '가' : '나'} 승리!`,
      ]);
    }
    // 정해진 만큼은 비긴 채 다시 붙고, 같은 시드는 같은 사람을 뽑는다.
    const draws = effects.standings.filter((row) => row.type === 'match' && row.result === 'draw').length;
    expect(draws).toBe(448 + 48 + TOURNAMENT_DRAWS_PER_MATCH * 15);
    expect(run(state, () => false).state).toEqual(done);
  });

  it('AC-INT-32-3 원작처럼 무명장수에게는 걸 수 없다', () => {
    const { state } = run(opened('total', 0).state, (stage) => stage === 6);
    const open = state.contest!.tournament.open!;
    const nameless = round16Ids(open).filter((id) => id < 0);
    expect(nameless.length).toBeGreaterThan(0);
    expect(tournamentBetTargets(open)).toEqual(round16Ids(open).filter((id) => id > 0));
    expect(checkTournamentBet(state, 1, open.baseTick - 1, { seq: 1, targetId: nameless[0]! })).toMatchObject({
      message: '베팅할 수 없는 대상입니다.',
    });
  });

  it('한꺼번에 밀려 처리해도 한 걸음씩 옮긴 것과 같다', () => {
    const { state } = opened();
    const slow = run(state, () => false);
    const fast = advanceContests(state, 20 * M);
    expect(fast.state).toEqual(slow.state);
    expect(fast.effects).toEqual(slow.effects);
  });

  it('상은 단계마다 쌓이고 유산 포인트는 마지막 값이다', () => {
    const reward = (reach: Parameters<typeof tournamentReward>[1]) =>
      tournamentReward(DEFAULT_CONTEST_CONFIG, reach, 20);
    expect(reward('round16')).toEqual({ gold: 20, experience: 25, heritage: 10 });
    expect(reward('quarterfinal')).toEqual({ gold: 60, experience: 75, heritage: 10 });
    expect(reward('semifinal')).toEqual({ gold: 120, experience: 125, heritage: 10 });
    expect(reward('final')).toEqual({ gold: 240, experience: 225, heritage: 50 });
    expect(reward('champion')).toEqual({ gold: 400, experience: 425, heritage: 100 });
  });

  it('16강 진출자에게 10금부터 1,000금까지 걸고 500금은 남긴다', () => {
    const { state } = run(opened().state, (stage) => stage === 6);
    const open = state.contest!.tournament.open!;
    const target = round16Ids(open).find((id) => id > 0)!;
    const out = open.participants.find((row) => !row.final && row.id > 0)!.id;
    const at = open.openedTick + 2 * M + 2000;
    const check = (input: object, tick = at) =>
      checkTournamentBet(state, 1, tick, { seq: 1, targetId: target, ...input });
    expect(checkTournamentBet(opened().state, 1, 5)).toMatchObject({ message: '베팅 기간이 아닙니다.' });
    expect(check({}, open.baseTick)).toMatchObject({ message: '베팅이 마감되었습니다.' });
    expect(check({ targetId: out })).toMatchObject({ message: '베팅할 수 없는 대상입니다.' });
    expect(check({ amount: 9 })).toMatchObject({ code: 'STAKE_TOO_LOW' });
    expect(check({ amount: 1001 })).toMatchObject({ message: '베팅은 1000금까지만 할 수 있습니다.' });
    let next = act(state, 1, 'tournament.bet', { seq: 1, targetId: target, amount: 600 }, at).state;
    next = act(next, 1, 'tournament.bet', { seq: 1, targetId: target, amount: 400 }, at).state;
    expect(next.contest!.tournament.open!.bets.filter((row) => row.generalId === 1)).toEqual([
      { generalId: 1, userId: 'user-1', targetId: target, amount: 1000 },
    ]);
    expect(checkTournamentBet(next, 1, at, { amount: 10 })).toMatchObject({ code: 'STAKE_LIMIT' });
    state.generals[1]!.gold = 509;
    expect(check({ amount: 10 })).toMatchObject({ message: '금이 부족합니다. 건 뒤에도 500을 남겨야 합니다.' });
    // 금이 넉넉한 NPC는 저마다 한 사람에게 건다. 첫해는 10금이다.
    const npc = open.bets.filter((row) => row.userId === null);
    expect(npc).toHaveLength(80);
    expect(npc.every((row) => row.amount === 10)).toBe(true);
  });

  it('맞힌 사람이 판돈을 나누고 떠난 사람의 몫은 후계자가 받는다', () => {
    let { state } = run(opened().state, (stage) => stage === 6);
    const at = state.contest!.tournament.open!.baseTick - 1;
    const champion = (run(state, () => false).effects.records[0] as TournamentRecord).championId!;
    state = act(state, 1, 'tournament.bet', { seq: 1, targetId: champion, amount: 1000 }, at).state;
    const { state: done, effects } = run(cloneWorld(state), () => false);
    const { betting } = effects.records[0] as TournamentRecord;
    expect(betting.total).toBe(1800);
    expect(betting.paid).toBe(1800);
    const mine = effects.logs.find((row) => row.generalId === 1 && row.text.includes('베팅이 맞아'))!;
    expect(mine.text).toMatch(/^전력전의 베팅이 맞아 [\d,]+의 금을 받았습니다!$/);
    expect(done.generals[1]!.gold).toBeGreaterThan(2000);
    exit(state, 1, 5);
    const heir = run(state, () => false).effects;
    expect(heir.logs.some((row) => row.generalId === 5 && row.text.includes('베팅이 맞아'))).toBe(true);
  });

  it('관리자가 열고 멈추며 멈추면 참가비와 판돈을 모두 돌려준다', () => {
    const { state } = contestReplay(80);
    const before = gold(state);
    let next = act(state, null, 'tournament.start', {}, 100).state;
    expect(next.contest!.tournament.open).toMatchObject({ seq: 1, event: 'total', baseTick: 100 + M });
    expect(decideContestInput(next, null, 'tournament.start', {}, 101)).toMatchObject({ code: 'TOURNAMENT_RUNNING' });
    expect(decideContestInput(next, 1, 'tournament.cancel', { seq: 1 }, 101)).toMatchObject({ code: 'NO_AUTHORITY' });
    next = act(next, 1, 'tournament.join', { seq: 1 }, 102).state;
    next = run(next, (stage) => stage === 6).state;
    expect(gold(next)).toBeLessThan(before);
    // 관리자가 본 대회가 이미 다음 대회로 바뀌었으면 멈추지 않는다.
    expect(decideContestInput(next, null, 'tournament.cancel', { seq: 2 }, 30_000)).toMatchObject({
      code: 'TOURNAMENT_CHANGED',
    });
    const cancelled = act(next, null, 'tournament.cancel', { seq: 1 }, 30_000);
    expect(gold(cancelled.state)).toBe(before);
    expect(cancelled.effects.records).toMatchObject([{ outcome: 'cancelled', championId: null }]);
    expect(decideContestInput(cancelled.state, null, 'tournament.cancel', { seq: 1 }, 1)).toMatchObject({
      code: 'NO_TOURNAMENT',
    });
  });

  it('순위 점수는 낮은 쪽이 이길수록 크게 움직인다', () => {
    const play = (a: number, d: number, result: 'attacker' | 'defender' | 'draw') => {
      const left = { ...emptyStanding(), score: a };
      const right = { ...emptyStanding(), score: d };
      applyMatchStanding(left, right, result);
      return [left.score - a, right.score - d];
    };
    expect(play(5, 0, 'attacker')).toEqual([1, 0]);
    expect(play(0, 0, 'attacker')).toEqual([2, -1]);
    expect(play(0, 5, 'attacker')).toEqual([3, -2]);
    expect(play(5, 0, 'defender')).toEqual([-2, 3]);
    expect(play(5, 0, 'draw')).toEqual([1, -1]);
    expect(play(0, 0, 'draw')).toEqual([0, 0]);
    expect(play(0, 5, 'draw')).toEqual([-1, 1]);
  });
});
