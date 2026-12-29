import { TRPCError } from '@trpc/server';
import type { Prisma } from '@opensamguk/db';
import {
  campaignStateSchema,
  combatSpecialty,
  courtOfficeTitle,
  domesticSpecialty,
  personalityEffects,
  storedEquipmentNames,
  toGameDate,
} from '@opensamguk/rules';
import { z } from 'zod';
import type { Context } from '../context';
import { findScenarioTitles } from '../routers/lobby';
import { commandedTroops } from '../visibility';

// 지난 플레이 기록(INT-32): 끝난 월드에서 내 장수가 남긴 마지막 모습과 기록이다. 본인만 읽는다.
type Ctx = Context & { user: { id: string } };
export const pastPlayInput = z.strictObject({ worldId: z.uuid() });
const LOG_LIMIT = 50;
const worldSelect = {
  id: true,
  name: true,
  scenarioKey: true,
  startYear: true,
  startedAt: true,
  result: { select: { winnerNationId: true, winnerName: true, endedYear: true, endedMonth: true, endedAt: true } },
} as const;
const ended = { status: 'ENDED', result: { isNot: null } } as const satisfies Prisma.WorldWhereInput;

export async function listPastPlays(ctx: Ctx) {
  const rows = await ctx.db.seasonGeneral.findMany({
    where: { userId: ctx.user.id, world: ended },
    orderBy: [{ world: { result: { endedAt: 'desc' } } }, { worldId: 'asc' }],
    take: 100,
    include: { world: { select: worldSelect } },
  });
  // 시나리오 자료가 없어도 내 기록은 보인다.
  const titles = await findScenarioTitles([...new Set(rows.map((row) => row.world.scenarioKey))], ctx.db);
  return rows.map((row) => {
    const { world } = row;
    const result = world.result!;
    return {
      worldId: world.id,
      worldName: world.name,
      scenarioTitle: titles.get(world.scenarioKey) ?? null,
      startedAt: world.startedAt?.toISOString() ?? null,
      endedAt: result.endedAt.toISOString(),
      endedYear: result.endedYear,
      endedMonth: result.endedMonth,
      winnerName: result.winnerName,
      won: row.nationId !== null && row.nationId === result.winnerNationId,
      name: row.name,
      nation: row.nationName === null ? null : { name: row.nationName, color: row.nationColor! },
      officerLevel: row.officerLevel,
      experience: row.experience,
      dedication: row.dedication,
      wins: row.wins,
      captures: row.captures,
      stratagemSuccesses: row.stratagemSuccesses,
    };
  });
}

export async function readPastPlay(ctx: Ctx, input: z.infer<typeof pastPlayInput>) {
  return ctx.db.$transaction(
    async (tx) => {
      const row = await tx.seasonGeneral.findFirst({
        where: { userId: ctx.user.id, worldId: input.worldId, world: ended },
        select: { generalId: true, officerLevel: true },
      });
      if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: '지난 기록을 찾을 수 없습니다.' });
      const key = { worldId: input.worldId, generalId: row.generalId };
      const world = await tx.world.findUniqueOrThrow({
        where: { id: input.worldId },
        select: { startYear: true, equipmentState: true, campaignState: true },
      });
      const general = await tx.general.findUniqueOrThrow({
        where: { worldId_id: { worldId: input.worldId, id: row.generalId } },
        include: { nation: { select: { level: true, name: true } } },
      });
      const battle = await tx.generalBattleStats.findUnique({ where: { worldId_generalId: key } });
      const select = { tick: true, text: true } as const;
      const logs = await tx.generalLog.findMany({ where: key, orderBy: { id: 'desc' }, take: LOG_LIMIT, select });
      const battles = await tx.battleLog.findMany({
        where: key,
        orderBy: [{ tick: 'desc' }, { attackerId: 'desc' }],
        take: LOG_LIMIT,
        select,
      });
      const line = ({ tick, text }: { tick: number; text: string }) => ({
        ...toGameDate(world.startYear, tick),
        text,
      });
      return {
        portraitId: general.portraitId,
        officerTitle: general.nation
          ? courtOfficeTitle(general.nation.level, row.officerLevel, general.nation.name)
          : null,
        stats: {
          leadership: general.leadership,
          strength: general.strength,
          intel: general.intel,
          politics: general.politics,
          charm: general.charm,
        },
        age: general.age,
        // 저장한 열쇠 대신 화면에 보이는 이름을 준다.
        traits: [
          personalityEffects(general.personality)?.name,
          domesticSpecialty(general.special)?.name,
          combatSpecialty(general.heritageSpecialty === null ? general.special : general.combatSpecial)?.name,
        ].filter((name) => name !== undefined),
        gold: general.gold,
        rice: general.rice,
        // 병력은 부곡에 들어 있다. 장수의 crew 칸은 부곡이 없는 월드만 쓴다.
        crew: commandedTroops(
          general,
          world.campaignState === null ? undefined : campaignStateSchema.parse(world.campaignState).units,
        ),
        items: world.equipmentState === null ? [] : storedEquipmentNames(world.equipmentState, row.generalId),
        battle: battle
          ? {
              engagements: battle.engagements,
              wins: battle.wins,
              losses: battle.losses,
              kills: Number(battle.kills),
              casualties: Number(battle.casualties),
            }
          : null,
        logs: logs.map(line),
        battleLogs: battles.map(line),
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
