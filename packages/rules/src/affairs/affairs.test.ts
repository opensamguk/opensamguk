import { describe, expect, it } from 'vitest';
import { contestReplay } from '../../test/contestFixture';
import { tacticalFixture } from '../../test/tacticalFixture';
import { BALANCE } from '../balance';
import { commandLeadership } from '../general/combatSpecialty';
import { TICKS_PER_MONTH } from '../clock/constants';
import { heldUniques, uniqueItems } from '../auction/uniqueSale';
import { closeReplayContests } from '../contest/feature';
import { validateGeneralCreation, buildCreatedGeneral } from '../general/create';
import { cloneWorld } from '../model/clone';
import { FIVE_STAT_RULES } from '../general/fiveStats';
import { generalRemovalTick, inactiveRemovalFeature, inactiveRemovalTick } from '../policy/inactiveRemoval';
import { applyRecordedInput, type ReplayState } from '../replay';
import { advanceWorldEvents, worldEventsDue } from '../worldEvents/feature';
import { runGeneralTurn } from '../commands/turn';
import { candidateWindow, chosenCandidate, generalCandidates } from './candidates';
import { affairEffects } from './effects';
import { POSSESSION_KIND } from '../entry/possess';
import { AFFAIR_KINDS, decideAffair, leaveOriginDenied, type AffairKind } from './input';
import { drawAfterCommand, drawUnique, uniqueChance, uniqueSlots } from './lottery';

const M = TICKS_PER_MONTH;
const run = (replay: ReplayState, id: number, kind: AffairKind, payload: unknown, tick = 0) => {
  const outcome = decideAffair(replay, id, kind, payload, { tick });
  if (!outcome.ok) throw new Error(outcome.message);
  // 엔진이 남긴 기록을 그대로 재생하면 같은 상태가 된다.
  const replayed = applyRecordedInput(replay, {
    sequence: 1,
    tick,
    generalId: id,
    kind,
    status: 'APPLIED',
    payload,
    result: outcome.result,
  });
  expect(replayed.state.events).toEqual(outcome.replay.state.events);
  expect(replayed.state.generals).toEqual(outcome.replay.state.generals);
  expect(replayed.state.equipment).toEqual(outcome.replay.state.equipment);
  return outcome;
};
const refused = (replay: ReplayState, id: number, kind: AffairKind, payload: unknown, tick = 0) => {
  const outcome = decideAffair(replay, id, kind, payload, { tick });
  return outcome.ok ? null : outcome.message;
};

describe('AC-INT-32-6 유니크 추첨', () => {
  it('확률은 사람 수와 부위 수에 반비례하고 얻은 경로마다 다르다', () => {
    const root = Math.sqrt(7);
    expect(uniqueChance(10, 4, '아이템', false)).toBeCloseTo(1 / 40 / root);
    expect(uniqueChance(10, 4, '아이템', true)).toBeCloseTo(1 / 120 / root);
    expect(uniqueChance(10, 4, '설문조사', false)).toBeCloseTo(3 / (40 * 0.7) / root);
    expect(uniqueChance(100, 4, '랜덤 임관', false)).toBeCloseTo(1 / 20 / root);
    expect(uniqueChance(1, 1, '아이템', false)).toBeCloseTo(0.25 / root);
    expect(uniqueChance(100, 4, '건국', true)).toBe(1);
  });

  it('건국은 반드시 하나를 얻고 연차별 보유 수가 차면 얻지 못한다', () => {
    const { state } = contestReplay(0);
    const effects = affairEffects();
    drawAfterCommand(state, 1, 'found', 0, effects);
    expect(Object.keys(heldUniques(state, 1))).toHaveLength(1);
    expect(effects.logs).toHaveLength(1);
    expect(effects.news[0]).toMatch(/^【건국】/);
    expect(drawUnique(state, 1, 0, '건국', ['x'])).toEqual({ status: 'NO_SLOT' });
    expect(drawUnique(state, 1, 36 * M, '건국', ['x']).status).toBe('ACQUIRED');
  });

  it('NPC, 추첨하지 않는 명령, 준비한 턴에는 추첨하지 않는다', () => {
    const { state } = contestReplay(3);
    const before = structuredClone(state.equipment);
    const effects = affairEffects();
    for (const [id, key] of [
      [4, 'found'],
      [1, 'rest'],
      [1, 'heal'],
    ] as const)
      drawAfterCommand(state, id, key, 0, effects);
    state.nationStrategy!.basic!.generals['1'] = { prepare: { commandKey: 'found' } };
    drawAfterCommand(state, 1, 'found', 0, effects);
    expect(state.equipment).toEqual(before);
    expect(effects).toEqual(affairEffects());
  });

  it('집합을 비롯한 명령을 되풀이하면 언젠가 얻고 같은 시드는 같은 결과를 낸다', () => {
    const { state } = contestReplay(0);
    const draw = (tick: number) => drawUnique(state, 1, tick, '아이템', ['unique', tick, 1, 'troop_gather']);
    const results = Array.from({ length: 200 }, (_, index) => draw(index * M));
    const won = results.findIndex((row) => row.status === 'ACQUIRED');
    expect(won).toBeGreaterThanOrEqual(0);
    expect(draw(won * M)).toEqual(results[won]);
    const effects = affairEffects();
    drawAfterCommand(state, 1, 'troop_gather', won * M, effects);
    expect(effects.logs).toHaveLength(1);
  });

  it('턴 실행이 추첨 결과를 돌려준다', () => {
    const { state } = contestReplay(0);
    state.events!.uniqueOrders = [{ generalId: 1, userId: 'user-1' }];
    const turn = runGeneralTurn(state, { generalId: 1, tick: 4 * M }, { commandKey: 'farm', args: {} }, 'seed');
    expect(turn.affairs?.logs).toHaveLength(1);
    expect(turn.state.events!.uniqueOrders).toEqual([]);
    expect(Object.keys(heldUniques(turn.state, 1))).toHaveLength(1);
    // 부른 쪽의 상태는 그대로다.
    expect(state.events!.uniqueOrders).toHaveLength(1);
    expect(heldUniques(state, 1)).toEqual({});
  });
});

describe('AC-INT-32-6 무작위 유니크 구입', () => {
  it('3000포인트를 내고 한 번만 주문하며 다섯째 달부터 반드시 받는다', () => {
    const { replay } = contestReplay(0);
    const { replay: ordered, effects } = run(replay, 1, AFFAIR_KINDS.buyUnique, {});
    expect(effects.heritage).toMatchObject([{ userId: 'user-1', kind: 'UNIQUE_BUY', delta: -3000 }]);
    expect(refused(ordered, 1, AFFAIR_KINDS.buyUnique, {})).toContain('이미');
    const state = cloneWorld(ordered.state);
    const out = affairEffects();
    drawAfterCommand(state, 1, 'travel', 4 * M, out);
    expect(state.events!.uniqueOrders).toEqual([]);
    expect(out.heritage).toEqual([]);
    expect(Object.keys(heldUniques(state, 1))).toHaveLength(1);
  });

  it('자리나 물건이 없으면 포인트를 돌려준다', () => {
    const { state } = contestReplay(0);
    const [first] = uniqueItems(state).filter((item) => item.slot !== 'tool');
    state.equipment!.generals[1] = { [first!.slot]: first!.key };
    state.events!.uniqueOrders = [{ generalId: 1, userId: 'user-1' }];
    const full = affairEffects();
    drawAfterCommand(state, 1, 'travel', 0, full);
    expect(full.heritage).toMatchObject([{ kind: 'UNIQUE_REFUND', delta: 3000, userId: 'user-1' }]);
    expect(state.events!.uniqueOrders).toEqual([]);

    const sold = contestReplay(0).state;
    sold.events!.uniqueOrders = [{ generalId: 1, userId: 'user-1' }];
    sold.contest!.auction.unique = uniqueItems(sold).map((item, index) => ({
      id: index + 1,
      itemKey: item.key,
    })) as never;
    const none = affairEffects();
    drawAfterCommand(sold, 1, 'travel', 5 * M, none);
    expect(none.heritage).toMatchObject([{ kind: 'UNIQUE_REFUND', delta: 3000 }]);
  });

  it('주인이 바뀐 장수의 주문은 옛 주인에게 돌려주고 새 주인은 따로 산다', () => {
    const { replay, state } = contestReplay(0);
    state.events!.uniqueOrders = [{ generalId: 1, userId: 'former' }];
    const turn = cloneWorld(state);
    const effects = affairEffects();
    drawAfterCommand(turn, 1, 'travel', 4 * M, effects);
    expect(effects.heritage).toMatchObject([{ userId: 'former', kind: 'UNIQUE_REFUND', delta: 3000 }]);
    // 남이 돌려받은 일은 새 주인의 기록에 남기지 않는다.
    expect(effects.logs.filter((row) => row.text.includes('돌려받'))).toEqual([]);
    expect(turn.events!.uniqueOrders).toEqual([]);
    const bought = run(replay, 1, AFFAIR_KINDS.buyUnique, {});
    expect(bought.effects.heritage).toMatchObject([
      { userId: 'former', kind: 'UNIQUE_REFUND', delta: 3000 },
      { userId: 'user-1', kind: 'UNIQUE_BUY', delta: -3000 },
    ]);
    expect(bought.replay.state.events!.uniqueOrders).toEqual([{ generalId: 1, userId: 'user-1' }]);
  });

  it('떠난 장수와 끝난 월드의 주문도 돌려준다', () => {
    const { state, replay } = contestReplay(0);
    state.events!.uniqueOrders = [{ generalId: 1, userId: 'user-1' }];
    expect(closeReplayContests(replay).state.events!.uniqueOrders).toEqual([]);
    state.generals[1]!.userId = null;
    expect(worldEventsDue(state, M)).toBe(true);
    const { state: next, effects } = advanceWorldEvents(state, M);
    expect(effects.heritage).toMatchObject([{ userId: 'user-1', delta: 3000 }]);
    expect(next.events!.uniqueOrders).toEqual([]);
  });
});

describe('AC-INT-32-6 장비 버리기와 주인 확인', () => {
  it('가진 부위만 버리고 유니크를 버리면 소문이 난다', () => {
    const { replay, state } = contestReplay(0);
    const shop = state.equipment!.config.items.find((item) => item.slot === 'weapon')!;
    const unique = uniqueItems(state).find((item) => item.slot === 'horse')!;
    state.equipment!.generals[1] = { weapon: shop.key, horse: unique.key } as never;
    expect(refused(replay, 1, AFFAIR_KINDS.dropItem, { slot: 'book', itemKey: 'book_01' })).toContain('없습니다');
    // 확인하는 사이에 다른 물건으로 바뀌었으면 버리지 않는다.
    expect(
      decideAffair(replay, 1, AFFAIR_KINDS.dropItem, { slot: 'weapon', itemKey: 'weapon_15' }, { tick: 0 }),
    ).toMatchObject({ ok: false, code: 'CONFLICT' });
    const first = run(replay, 1, AFFAIR_KINDS.dropItem, { slot: 'weapon', itemKey: shop.key });
    expect(first.effects.news).toEqual([]);
    expect(first.replay.state.equipment!.generals[1]).toEqual({ horse: unique.key });
    const second = run(first.replay, 1, AFFAIR_KINDS.dropItem, { slot: 'horse', itemKey: unique.key });
    expect(second.effects.news[0]).toMatch(/^【망실】/);
    expect(second.replay.state.equipment!.generals[1]).toBeUndefined();
  });

  it('전투 중인 장수는 도구를 버리지 못하고 다른 장비는 버릴 수 있다', () => {
    const { replay, state } = contestReplay(0);
    state.equipment!.generals[1] = { weapon: 'weapon_01', tool: { key: 'tool_02', charges: 1 } } as never;
    state.campaign!.tactical = tacticalFixture().world.campaign!.tactical!;
    const drop = (payload: unknown) => decideAffair(replay, 1, AFFAIR_KINDS.dropItem, payload, { tick: 0 });
    expect(drop({ slot: 'tool', itemKey: 'tool_02' })).toMatchObject({ ok: false, code: 'BATTLE_BUSY' });
    expect(drop({ slot: 'weapon', itemKey: 'weapon_01' })).toMatchObject({ ok: true });
  });

  it('다른 사람 장수의 주인만 1000포인트로 확인하고 상대에게 알린다', () => {
    const { replay } = contestReplay(1);
    expect(refused(replay, 1, AFFAIR_KINDS.checkOwner, { generalId: 1 })).toContain('자신');
    expect(refused(replay, 1, AFFAIR_KINDS.checkOwner, { generalId: 4 })).toContain('NPC');
    expect(refused(replay, 1, AFFAIR_KINDS.checkOwner, { generalId: 99 })).toContain('없습니다');
    const { effects } = run(replay, 1, AFFAIR_KINDS.checkOwner, { generalId: 2 });
    expect(effects.heritage).toMatchObject([{ kind: 'OWNER_CHECK', delta: -1000 }]);
    expect(effects.logs.map((row) => row.generalId)).toEqual([2]);
  });
});

describe('AC-INT-32-6 휴가, 가오픈 삭제, 사전 거병, 즉시 귀환', () => {
  it('휴가 중에는 미접속 삭제를 세 배 기다리고 활동하면 끝난다', () => {
    const { replay } = contestReplay(0);
    const term = replay.policy!.turnTermMinutes;
    const wait = inactiveRemovalTick(0, term);
    const removed = (value: ReplayState, tick: number) =>
      inactiveRemovalFeature.settleMonthly!({ settled: value, tick } as never).effects as number[];
    const rested = run(replay, 3, AFFAIR_KINDS.vacation, {}, 0).replay;
    expect(removed(replay, wait)).toContain(3);
    expect(removed(rested, wait)).not.toContain(3);
    expect(removed(rested, wait * 3 - M)).not.toContain(3);
    expect(removed(rested, wait * 3)).toContain(3);
    expect(generalRemovalTick(replay.state, 3, 0, term)).toBe(wait);
    expect(generalRemovalTick(rested.state, 3, 0, term)).toBe(wait * 3);
    const active = structuredClone(rested);
    active.policy!.lastActiveTicks[3] = 5;
    expect(removed(active, wait + M)).toContain(3);
  });

  it('AC-INT-32-6 월드를 시작하고 12달이 지나기 전까지 재야 장수를 지운다', () => {
    const { replay } = contestReplay(0);
    expect(refused(replay, 1, AFFAIR_KINDS.leave, {})).toContain('재야');
    for (const month of [0, 2, 11]) {
      const tick = month * M;
      const { replay: next, effects } = run({ ...replay, monthlyTick: tick }, 3, AFFAIR_KINDS.leave, {}, tick);
      expect(next.state.generals[3]).toMatchObject({ userId: null, removedAt: tick });
      expect(effects.news[0]).toContain('감추었습니다');
    }
    expect(refused({ ...replay, monthlyTick: 12 * M }, 3, AFFAIR_KINDS.leave, {}, 12 * M)).toContain('12달 안에만');
  });

  it('AC-INT-32-6 직접 만든 장수를 만든 뒤 두 턴이 지나야 지운다', () => {
    const made = { kind: 'general.create', tick: 300 };
    expect(leaveOriginDenied(made, 2 * M + 299)).toContain('2턴이 지나야');
    expect(leaveOriginDenied(made, 2 * M + 300)).toBeNull();
    expect(leaveOriginDenied({ ...made, kind: POSSESSION_KIND }, 9 * M)).toContain('직접 만든');
    expect(leaveOriginDenied(null, 9 * M)).toContain('직접 만든');
  });

  it('첫 달이 지나기 전에는 금과 병사 없이 바로 거병한다', () => {
    const { replay, state } = contestReplay(0);
    state.generals[3]!.gold = 0;
    const { replay: next, result } = run(replay, 3, AFFAIR_KINDS.uprise, {});
    const nationId = result.nationId as number;
    expect(next.state.nations[nationId]).toMatchObject({
      name: '장수3',
      level: 0,
      gold: 0,
      rice: 2000,
      capitalCityKey: null,
    });
    expect(next.state.nationLifecycle!.nations[nationId]).toEqual({ sinceTick: 0, uprising: true });
    expect(next.state.generals[3]).toMatchObject({ nationId, officerLevel: 12, experience: 100 });
    expect(refused(next, 3, AFFAIR_KINDS.uprise, {})).toContain('재야');
    expect(refused({ ...replay, monthlyTick: M }, 3, AFFAIR_KINDS.uprise, {}, M)).toContain('예턴');
  });

  it('자기 도시에 있으면 즉시 귀환을 거절하고 세 칸 안의 자기 도시로 옮긴다', () => {
    const { replay, state } = contestReplay(0);
    const home = state.generals[1]!.cityKey;
    expect(refused(replay, 1, AFFAIR_KINDS.retreat, {})).toContain('이미');
    const away = state.cities[home]!.connections[0]!;
    state.cities[home]!.supplied = true;
    state.generals[1]!.cityKey = away;
    if (state.cities[away]!.nationId === 1) state.cities[away]!.nationId = null;
    expect(run(replay, 1, AFFAIR_KINDS.retreat, {}).replay.state.generals[1]!.cityKey).toBe(home);
  });

  it('AC-INT-32-6 즉시 귀환하면 함께 있던 NPC 부장도 운영과 재생에서 똑같이 옮긴다', () => {
    const { replay, state } = contestReplay(2);
    const home = state.generals[1]!.cityKey;
    const away = state.cities[home]!.connections[0]!;
    state.cities[home]!.supplied = true;
    if (state.cities[away]!.nationId === 1) state.cities[away]!.nationId = null;
    const commander = state.generals[5]!;
    expect(commander.userId).toBeNull();
    state.generals[1]!.cityKey = commander.cityKey = away;
    state.campaign!.links = [{ masterId: 1, personId: 5, relation: 'LIEUTENANT' }];
    state.campaign!.nextUnitId = 2;
    state.campaign!.units = [{ id: 1, ownerId: 1, commanderId: 5, troops: 100, crewType: 1100, train: 50, atmos: 50 }];
    const { generals } = run(replay, 1, AFFAIR_KINDS.retreat, {}).replay.state;
    expect([generals[1]!.cityKey, generals[5]!.cityKey]).toEqual([home, home]);
  });
});

describe('AC-INT-32-6 장수 후보', () => {
  it('계정과 기간마다 정해진 후보 14명을 만들고 능력치 합계와 범위를 지킨다', () => {
    const { state } = contestReplay(0);
    for (const rules of [FIVE_STAT_RULES, { total: 165, min: 15, max: 80 }]) {
      const rows = generalCandidates(state, rules, 'user-9', 0);
      expect(rows).toHaveLength(14);
      expect(generalCandidates(state, rules, 'user-9', 0)).toEqual(rows);
      expect(generalCandidates(state, rules, 'user-9', 1)).not.toEqual(rows);
      expect(new Set(rows.map((row) => row.name)).size).toBe(14);
      for (const row of rows) {
        const stats = Object.values(row.stats);
        expect(stats).toHaveLength('count' in rules ? 5 : 3);
        expect(stats.reduce((sum, value) => sum + value, 0)).toBe(rules.total);
        expect(Math.min(...stats)).toBeGreaterThanOrEqual(rules.min);
        expect(Math.max(...stats)).toBeLessThanOrEqual(rules.max);
        const { name, sex, stats: values } = row;
        expect(
          validateGeneralCreation(
            { name, sex, ...values, portraitId: null, candidate: { window: 0, index: row.index } },
            rules,
            true,
            true,
          ).ok,
        ).toBe(true);
      }
    }
  });

  it('지난 후보는 고르지 못하고 유산 능력치를 함께 쓰지 못한다', () => {
    const { state } = contestReplay(0);
    const choice = { window: 0, index: 3 };
    expect(candidateWindow(2 * M)).toBe(1);
    expect(chosenCandidate(state, FIVE_STAT_RULES, 'user-9', choice, 3 * M)).not.toBeNull();
    expect(chosenCandidate(state, FIVE_STAT_RULES, 'user-9', choice, 4 * M)).toBeNull();
    const { name, sex, stats } = generalCandidates(state, FIVE_STAT_RULES, 'user-9', 0)[3]!;
    const payload = { name, sex, ...stats, portraitId: null, candidate: choice, heritageBirth: { cityKey: 1 } };
    expect(validateGeneralCreation(payload, FIVE_STAT_RULES, true, true)).toMatchObject({ code: 'BAD_HERITAGE' });
  });

  it('후보로 만든 장수는 숙련과 특기를 갖고 12턴 뒤에 다시 고른다', () => {
    const { replay, initial } = contestReplay(0);
    const candidate = generalCandidates(replay.state, FIVE_STAT_RULES, 'user-9', 0)[3]!;
    const payload = {
      name: candidate.name,
      sex: candidate.sex,
      ...candidate.stats,
      personality: '대의',
      portraitId: null,
      candidate: { window: 0, index: 3 },
    };
    const general = buildCreatedGeneral({
      payload: payload as never,
      candidate,
      seed: initial.seed,
      userId: 'user-9',
      id: 4,
      startYear: initial.startYear,
      monthlyTick: 0,
      tick: 5,
      cityKeys: [1, 2],
      unitSet: initial.unitSet,
    });
    const input = {
      sequence: 1,
      tick: 5,
      generalId: 4,
      kind: 'general.create',
      status: 'APPLIED' as const,
      payload,
      result: { general, activeTick: 5 },
    };
    const created = applyRecordedInput(replay, input);
    expect(created.state.generals[4]).toMatchObject({ combatSpecial: candidate.specialty });
    expect(created.state.events!.repicks).toEqual({ 4: 5 + 12 * M });
    expect(() =>
      applyRecordedInput(replay, {
        ...input,
        result: { general: { ...general, combatSpecial: '없음' }, activeTick: 5 },
      }),
    ).toThrow('후보');

    const choice = { window: candidateWindow(12 * M + 5), index: 0, personality: '패권' };
    expect(refused(created, 4, AFFAIR_KINDS.repick, choice, 12 * M)).toContain('아직');
    expect(refused(created, 1, AFFAIR_KINDS.repick, choice, 12 * M + 5)).toContain('후보에서 고른');
    const fighting = structuredClone(created);
    fighting.state.campaign!.tactical = tacticalFixture().world.campaign!.tactical!;
    fighting.state.campaign!.tactical.battles[0]!.units[0]!.commanderId = 4;
    expect(decideAffair(fighting, 4, AFFAIR_KINDS.repick, choice, { tick: 12 * M + 5 })).toMatchObject({
      code: 'BATTLE_BUSY',
    });
    // 새 후보의 통솔이 낮으면 넘는 병력은 남지 않는다.
    const full = structuredClone(created);
    full.state.generals[4]!.leadership = 100;
    const cap = (state: ReplayState['state']) => commandLeadership(state.generals[4]!) * BALANCE.CREW_PER_LEADERSHIP;
    full.state.campaign!.units = [
      { id: 1, ownerId: 4, commanderId: 4, troops: cap(full.state), crewType: 1100, train: 50, atmos: 50 },
    ];
    full.state.campaign!.nextUnitId = 2;
    const shrunk = run(full, 4, AFFAIR_KINDS.repick, choice, 12 * M + 5).replay.state;
    expect(cap(shrunk)).toBeLessThan(cap(full.state));
    expect(shrunk.campaign!.units[0]!.troops).toBe(cap(shrunk));
    const again = run(created, 4, AFFAIR_KINDS.repick, choice, 12 * M + 5).replay.state;
    const next = generalCandidates(replay.state, FIVE_STAT_RULES, 'user-9', choice.window)[0]!;
    expect(again.generals[4]).toMatchObject({
      name: next.name,
      ...next.stats,
      personality: '패권',
      cityKey: general.cityKey,
    });
    expect(again.events!.repicks[4]).toBe(24 * M + 5);
  });
});

it('AC-INT-32-6 설문에 참여하면 개발 비용의 다섯 배를 받고 유니크를 추첨한다', () => {
  const { replay, state } = contestReplay(0);
  expect(uniqueSlots(state).length).toBeGreaterThan(1);
  const { replay: next, result } = run(replay, 1, AFFAIR_KINDS.vote, { surveyId: 7, revision: 1, choices: [0, 2] });
  expect(result.gold).toBe(100);
  expect(next.state.generals[1]!.gold).toBe(state.generals[1]!.gold + 100);
  expect(refused(replay, 1, AFFAIR_KINDS.vote, { surveyId: 7, revision: 1, choices: [2, 0] })).toContain('다시 봐');
});

describe('AC-INT-32-6 장수 초상', () => {
  it('계정 초상을 쓰고 기본 얼굴로 되돌리며, 게임 초상 번호와 같은 요청은 거절한다', () => {
    const { replay } = contestReplay(0);
    const mine = 1_000_001;
    const worn = run(replay, 1, AFFAIR_KINDS.portrait, { portraitId: mine });
    expect(worn.replay.state.generals[1]!.portraitId).toBe(mine);
    expect(refused(worn.replay, 1, AFFAIR_KINDS.portrait, { portraitId: mine })).toBe('이미 그 초상을 쓰고 있습니다.');
    expect(refused(replay, 1, AFFAIR_KINDS.portrait, { portraitId: 10_001 })).not.toBeNull();
    const reset = run(worn.replay, 1, AFFAIR_KINDS.portrait, { portraitId: null });
    expect(reset.replay.state.generals[1]!.portraitId).toBeNull();
  });
});
