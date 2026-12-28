import { hashState } from '@opensamguk/shared/node';
import { createDb } from '@opensamguk/db';
import {
  completePersonnelStep,
  reputationTurnEvents,
  resolverForRuleFeatures,
  runGeneralTurn,
  runReplayAction,
  TICKS_PER_MONTH,
  updateResidenceAnchors,
} from '@opensamguk/rules';
import { afterAll, expect, it } from 'vitest';
import { monthlyFixture } from '../test/monthlyFixture';
import { loadReplayState, persistMonthly } from './monthly';
import { persistEffects, shiftTurns } from './persist';
import { appendReputationEvents } from './reputationState';
import { persistPersonnelPacket } from './ruleFeatures';
import { prepareInitialWorld, savePreparedInitialWorld } from './world/persistence';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
const db = createDb(url);
afterAll(() => db.$disconnect());

it('AC-INT-31-4 인재탐색이 만든 장수를 저장하고 다시 읽은 해시가 재생과 같다', async () => {
  const initial = await monthlyFixture();
  initial.scenarioKey = 'int31-commands';
  const prepared = prepareInitialWorld(initial, {
    name: 'INT-31 추가 명령',
    turnTermMinutes: 60,
    endYear: null,
  });
  const rollback = new Error('시험 트랜잭션 원복');
  await expect(
    db.$transaction(
      async (tx) => {
        const { worldId } = await savePreparedInitialWorld(tx, prepared, undefined, false);
        await tx.$queryRaw`SELECT id FROM "World" WHERE id=${worldId} FOR UPDATE`;
        await tx.general.updateMany({
          where: { worldId },
          data: { deathYear: 250, activeFromYear: 175, nextTurnTick: 20000, gold: 1000 },
        });
        await tx.general.update({ where: { worldId_id: { worldId, id: 1 } }, data: { nextTurnTick: 9000 } });
        await tx.generalTurn.update({
          where: { worldId_generalId_slot: { worldId, generalId: 1, slot: 0 } },
          data: { commandKey: 'scout_talent', args: {}, explicit: true },
        });
        const before = await loadReplayState(tx, worldId);
        expect(before.state.nationStrategy!.basic).toEqual({ nations: {}, generals: {} });
        // 발견은 확률이라 찾는 시드를 순수 재생으로 먼저 고른다.
        const seed = Array.from({ length: 200 }, (_, index) => `int31-${index}`).find(
          (key) =>
            Object.keys(runReplayAction(before, key, initial.unitSet).state.generals).length >
            Object.keys(before.state.generals).length,
        )!;
        const expected = runReplayAction(before, seed, initial.unitSet);
        const id = Math.max(...Object.keys(expected.state.generals).map(Number));

        const actor = await tx.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
        const slots = await tx.generalTurn.findMany({ where: { worldId, generalId: 1 }, orderBy: { slot: 'asc' } });
        const turn = runGeneralTurn(
          before.state,
          { generalId: 1, tick: 9000, unitSet: initial.unitSet },
          before.turns[1]![0]!,
          seed,
          { turnRevision: actor.turnRevision, policy: before.policy!.policies[1]! },
          resolverForRuleFeatures(before.state),
          { offices: before.offices! },
        );
        expect(turn.commandKey).toBe('scout_talent');
        turn.state.generals[1]!.nextTurnTick += TICKS_PER_MONTH;
        const at = { sequence: 1, tick: 9000 };
        const packet = completePersonnelStep(
          before.state,
          before.offices!,
          { state: turn.state, ...turn.personnel! },
          at.tick,
        );
        const anchors = updateResidenceAnchors({
          before: before.state,
          after: packet.state,
          anchors: before.residenceAnchors!,
          tick: at.tick,
          createdHumanId: null,
        });
        await persistEffects(
          tx,
          worldId,
          packet.state,
          [{ kind: 'world', state: packet.state }],
          at,
          before.state,
          () => persistPersonnelPacket(tx, worldId, before, packet, anchors, at),
        );
        await appendReputationEvents(
          tx,
          worldId,
          reputationTurnEvents({
            before: before.state,
            after: packet.state,
            generalId: 1,
            tick: at.tick,
            commandKey: turn.commandKey,
            result: turn.result,
          }),
        );
        await shiftTurns(tx, worldId, 1, undefined, slots);
        await tx.general.update({
          where: { worldId_id: { worldId, id: 1 } },
          data: { turnRevision: actor.turnRevision + 1, nextTurnTick: 19000 },
        });

        const actual = await loadReplayState(tx, worldId);
        expect(actual).toEqual(expected);
        expect(hashState(actual)).toBe(hashState(expected));
        expect(actual.turns[id]).toHaveLength(30);
        expect(actual.policy!.policies[id]).toBe('none');
        expect(actual.state.campaign!.sources[String(id)]).toBe(`command:9000#general:${id}`);

        // 새 장수가 있는 월드도 다음 월 정산을 저장한다.
        await persistMonthly(tx, worldId, seed, TICKS_PER_MONTH, 2);
        const settled = await loadReplayState(tx, worldId);
        expect(settled.state.generals[id]).toBeDefined();
        throw rollback;
      },
      { timeout: 30000 },
    ),
  ).rejects.toBe(rollback);
});
