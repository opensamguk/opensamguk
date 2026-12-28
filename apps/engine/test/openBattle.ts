import type { PrismaClient } from '@opensamguk/db';
import { BattleOpenError, openTacticalBattle, unitSetSchema } from '@opensamguk/rules';
import { persistEffects } from '../src/persist';
import { loadWorld } from '../src/worldLoader';

/**
 * 장수에게 부곡을 쥐여 주고 이웃 도시로 가는 전술 전투를 연다. 모집과 훈련에 드는 달을 건너뛴다.
 * 입력 기록에는 남지 않으므로 재생을 견주지 않는 시험에만 쓴다.
 */
export async function openBattle(db: PrismaClient, worldId: string, generalId: number): Promise<string> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR UPDATE`;
      const world = await tx.world.findUniqueOrThrow({ where: { id: worldId } });
      const before = await loadWorld(tx, worldId);
      const unitSet = unitSetSchema.parse(world.unitSet);
      const unit = {
        id: before.campaign!.nextUnitId,
        ownerId: generalId,
        commanderId: generalId,
        troops: 100,
        crewType: unitSet.defaultCrewTypeId,
        train: 100,
        atmos: 100,
      };
      for (const cityKey of before.cities[before.generals[generalId]!.cityKey]!.connections) {
        const state = structuredClone(before);
        state.campaign!.units.push(unit);
        state.campaign!.nextUnitId++;
        try {
          const battle = openTacticalBattle(state, world.clockTick, [unit], [], cityKey, unitSet);
          battle.deadlineAt = battle.hardDeadlineAt = Date.now() + 600_000;
          const at = { tick: world.clockTick, sequence: world.actionSequence };
          await persistEffects(tx, worldId, state, [{ kind: 'world', state }], at, before);
          return battle.id;
        } catch (error) {
          if (!(error instanceof BattleOpenError)) throw error;
        }
      }
      throw Error('전투를 열 수 있는 이웃 도시가 없습니다.');
    },
    { timeout: 60_000 },
  );
}
