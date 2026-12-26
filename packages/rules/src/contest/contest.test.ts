import { describe, expect, it } from 'vitest';
import { contestInitial, contestReplay, wealth } from '../../test/contestFixture';
import { TICKS_PER_MONTH as M } from '../clock/constants';
import { providedRuleData } from '../providedRuleData';
import { applyRecordedInput, initialReplayState, type RecordedInput, type ReplayState } from '../replay';
import { CONTEST_FEATURE, DEFAULT_CONTEST_CONFIG } from './config';
import { decideContestInput, type ContestInputKindKey } from './actions';
import { closeReplayContests, CONTEST_STEP_KIND, contestFeature, readStoredContest } from './feature';
import { advanceContests, settleContests } from './settle';
import { contestDueTick } from './state';

let sequence = 1;
const record = (
  kind: string,
  generalId: number | null,
  payload: unknown,
  tick: number,
  result: unknown,
  status: 'APPLIED' | 'REJECTED' = 'APPLIED',
): RecordedInput => ({ sequence: sequence++, tick, generalId, kind, status, payload, result }) as RecordedInput;
const terms = { kind: 'sellRice', amount: 1000, turns: 2, startBid: 900, finishBid: 1500 };

describe('INT-32 대회 상태와 재생', () => {
  it('기록한 입력과 진행 걸음을 다시 적용하면 바로 판정한 상태와 같다', () => {
    const { replay } = contestReplay(80);
    let direct = replay.state;
    let again: ReplayState = replay;
    const input = (actor: number | null, kind: ContestInputKindKey, payload: unknown, tick: number) => {
      const outcome = decideContestInput(direct, actor, kind, payload, tick);
      if (!outcome.ok) throw new Error(outcome.message);
      direct = outcome.state;
      again = applyRecordedInput(again, record(kind, actor, payload, tick, outcome.result));
    };
    const step = (tick: number) => {
      direct = advanceContests(direct, tick).state;
      again = applyRecordedInput(again, record(CONTEST_STEP_KIND, null, { tick }, tick, { tick }));
    };
    input(null, 'tournament.start', {}, 10);
    input(1, 'tournament.join', { seq: 1 }, 20);
    input(3, 'tournament.auto', { enabled: false }, 30);
    step(3 * M);
    expect(direct.contest!.tournament.open!.stage).toBe(6);
    const target = direct.contest!.tournament.open!.matches[0]!.attackerId;
    if (target > 0) input(1, 'tournament.bet', { seq: 1, targetId: target, amount: 100 }, 3 * M + 1);
    input(2, 'auction.open', terms, 3 * M + 2);
    input(1, 'auction.bid', { auctionId: 1, amount: 900 }, 3 * M + 3);
    step(9 * M);
    expect(direct.contest).toMatchObject({ tournament: { open: null }, auction: { open: [] } });
    expect(again.state.contest).toEqual(direct.contest);
    expect(again.state.generals).toEqual(direct.generals);
  });

  it('거절한 입력은 그대로 두고 결과가 다르거나 형식이 틀린 기록은 막는다', () => {
    const { replay } = contestReplay(3);
    const refused = { code: 'TOURNAMENT_CLOSED', message: '참가 신청 기간이 아닙니다.' };
    expect(applyRecordedInput(replay, record('tournament.join', 1, { seq: 1 }, 1, refused, 'REJECTED'))).toBe(replay);
    const bad = [
      record('tournament.join', 1, { seq: 1 }, 1, { targetId: 1, tick: 1 }),
      record('tournament.auto', 1, { enabled: false }, 1, { targetId: 2, tick: 1 }),
      record('tournament.auto', 1, { enabled: false }, 1, { targetId: 1, tick: 2 }),
      record('tournament.start', 1, {}, 1, { targetId: 1, tick: 1 }),
      record('tournament.auto', null, { enabled: false }, 1, { targetId: 1, tick: 1 }),
      record(CONTEST_STEP_KIND, 1, { tick: 1 }, 1, { tick: 1 }),
      record(CONTEST_STEP_KIND, null, { tick: 2 }, 1, { tick: 2 }),
    ];
    for (const row of bad) expect(() => applyRecordedInput(replay, row)).toThrow();
  });

  it('때가 된 것 가운데 가장 이른 때를 알려 준다', () => {
    const { state } = contestReplay(3);
    expect(contestDueTick(state.contest!)).toBeNull();
    const started = decideContestInput(state, null, 'tournament.start', {}, 3 * M);
    if (!started.ok) throw new Error();
    expect(contestDueTick(started.state.contest!)).toBe(4 * M);
    const listed = decideContestInput(started.state, 1, 'auction.open', { ...terms, turns: 1 }, 3 * M - 0);
    if (!listed.ok) throw new Error();
    // 경매는 마감 tick까지 받으므로 그다음 tick이다.
    expect(contestDueTick(listed.state.contest!)).toBe(4 * M);
    listed.state.contest!.tournament.open = null;
    expect(contestDueTick(listed.state.contest!)).toBe(4 * M + 1);
  });

  it('월 정산은 한 달씩만 하고 받은 상태를 바꾸지 않는다', () => {
    const { state } = contestReplay(3);
    const before = structuredClone(state);
    const next = settleContests(state, M).state;
    expect(state).toEqual(before);
    expect(next.contest!.monthlyTick).toBe(M);
    expect(() => settleContests(next, M)).toThrow();
    expect(() => settleContests(next, 3 * M)).toThrow();
  });

  it('사람과 상인이 오래 거래해도 상금, 참가비, 잃은 판돈, 상인의 몫 말고는 금과 쌀이 그대로다', () => {
    let { state } = contestReplay(80);
    let expected = wealth(state);
    for (let month = 1; month <= 40; month++) {
      const before = state;
      const settled = settleContests(state, month * M);
      state = settled.state;
      for (const row of settled.effects.records) {
        if (row.kind === 'tournament') {
          expected.gold += row.rewards.reduce((sum, reward) => sum + reward.gold, 0) - row.betting.lost;
          expected.gold -= row.participants.reduce((sum, person) => sum + person.fee, 0);
        }
        if (row.kind === 'auction' && !row.host && row.outcome === 'sold') {
          expected[row.auction === 'buyRice' ? 'rice' : 'gold'] += row.amount;
          expected[row.auction === 'buyRice' ? 'gold' : 'rice'] -= row.price!;
        }
      }
      expect(before.contest!.monthlyTick).toBe((month - 1) * M);
      expect(wealth(state)).toEqual(expected);
      const { tournament, auction } = state.contest!;
      const at = month * M + 1;
      const tries: [number, ContestInputKindKey, unknown][] = [
        [1, 'tournament.join', { seq: tournament.nextSeq - 1 }],
        [1, 'auction.open', terms],
        ...auction.open.flatMap((row): [number, ContestInputKindKey, unknown][] => [
          [2, 'auction.bid', { auctionId: row.id, amount: row.startBid }],
          [3, 'auction.bid', { auctionId: row.id, amount: row.startBid + 1 }],
        ]),
      ];
      for (const [actor, kind, payload] of tries) {
        const outcome = decideContestInput(state, actor, kind, payload, at);
        if (outcome.ok) state = outcome.state;
      }
      expect(wealth(state)).toEqual(expected);
      expected = wealth(state);
    }
    expect(state.contest!.auction.nextId).toBeGreaterThan(5);
    expect(state.contest!.tournament.nextSeq).toBeGreaterThan(3);
  });

  it('이 기능이 생기기 전 생성 기록은 상태가 생기지 않고 입력을 거절한다', () => {
    const initial = contestInitial(3);
    const data = { ...providedRuleData(initial, 60) };
    delete data[CONTEST_FEATURE];
    const replay = initialReplayState(initial, data);
    expect(replay.state.contest).toBeUndefined();
    expect(decideContestInput(replay.state, 1, 'auction.open', terms, 4 * M)).toMatchObject({
      ok: false,
      code: 'FEATURE_DISABLED',
    });
    expect(contestFeature.settleMonthly!({ before: replay, settled: replay, tick: M }).replay).toBe(replay);
    expect(closeReplayContests(replay)).toBe(replay);
  });

  it('저장 행의 설정, 시드, 월 시각이 다르면 읽지 않는다', () => {
    const { initial, state } = contestReplay(3);
    const origin = {
      version: 3,
      initial: { seed: initial.seed },
      featureData: { [CONTEST_FEATURE]: { version: 1, config: DEFAULT_CONTEST_CONFIG } },
    };
    const world = { replayFormat: 3, replayOrigin: origin, monthlyTick: 0, contestState: state.contest as unknown };
    expect(readStoredContest(world)).toEqual(state.contest);
    expect(() => readStoredContest({ ...world, monthlyTick: M })).toThrow();
    expect(() => readStoredContest({ ...world, replayOrigin: { ...origin, initial: { seed: 'x' } } })).toThrow();
    expect(readStoredContest({ ...world, replayFormat: 1, contestState: null })).toBeUndefined();
    expect(() => readStoredContest({ ...world, replayFormat: 1 })).toThrow();
  });
});
