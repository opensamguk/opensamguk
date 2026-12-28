import { readTransactionOptions } from '../readTransaction';
import { providedRuleKeys } from '@opensamguk/rules';
import { isDatabaseUnavailable, readPublishedResources, type Prisma } from '@opensamguk/db';
import { errorDiagnostic } from '@opensamguk/shared/node';
import { TRPCError } from '@trpc/server';
import {
  creationBlock,
  effectiveWorldOptions,
  parsePreset,
  nowTick,
  isLocalOffice,
  localOfficeTitle,
  memberTitle,
  courtOfficeTitle,
  scenarioIdentitySchema,
  toGameDate,
  parseResourceKey,
  HUMAN_GENERAL_LIMIT,
} from '@opensamguk/rules';
import { z } from 'zod';
import { publicProcedure, router } from '../trpc';
import { worldClock, worldInput } from '../queries';
import { lobbyEntry, lobbySettings } from '../game/lobbySummary';
import { publicHeadlines } from '../game/publicHeadlines';

/** 시나리오 이름만 한 번에 읽는다. 지형과 장수까지 든 원문은 내려받지 않는다. 찾지 못한 시나리오는 답에 없다. */
export async function findScenarioTitles(
  keys: readonly string[],
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<Map<string, string>> {
  if (!keys.length) return new Map();
  const refs = keys.map((key) => ({ key, ...parseResourceKey(key) }));
  const rows = await db.$queryRaw<{ name: string; version: number; title: string }[]>`
    SELECT r.name, r.version, r.content->>'title' AS title
    FROM "GameResource" r
    JOIN unnest(${refs.map((ref) => ref.name)}::text[], ${refs.map((ref) => ref.version)}::int[]) AS wanted(name, version)
      ON wanted.name = r.name AND wanted.version = r.version
    WHERE r.kind = 'SCENARIO' AND r.status = 'PUBLISHED'`;
  return new Map(
    refs.flatMap(({ key, name, version }) => {
      const title = rows.find((row) => row.name === name && row.version === version)?.title;
      return title ? [[key, title] as const] : [];
    }),
  );
}
async function scenarioTitles(...args: Parameters<typeof findScenarioTitles>): Promise<Map<string, string>> {
  const titles = await findScenarioTitles(...args);
  if (args[0].some((key) => !titles.has(key)))
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'INTERNAL_SERVER_ERROR' });
  return titles;
}

export async function scenarioDetails(key: string, db: Pick<Prisma.TransactionClient, 'gameResource'>) {
  try {
    const ref = parseResourceKey(key);
    const [resource] = await readPublishedResources(db, [{ kind: 'SCENARIO', ...ref }]);
    const value = scenarioIdentitySchema
      .extend({ fiction: z.union([z.literal(0), z.literal(1)]).optional() })
      .parse(resource!.content);
    if (value.id !== ref.name) throw new Error();
    return value;
  } catch (error) {
    // DB 오류는 이 시나리오의 문제가 아니므로 그대로 올린다.
    if (
      isDatabaseUnavailable(error) ||
      (error instanceof Error && 'code' in error && /^P\d{4}$/.test(String(error.code)))
    )
      throw error;
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'INTERNAL_SERVER_ERROR', cause: error });
  }
}

const presetNameSchema = z.object({ name: z.string().min(1) });
const statusOrder = { RUNNING: 0, PREOPEN: 1, PAUSED: 2, ENDED: 3 } as const;

export const lobbyRouter = router({
  headlines: publicProcedure
    .input(worldInput.extend({ limit: z.number().int().min(1).max(50).default(20) }).strict())
    .query(({ ctx, input }) =>
      ctx.db.$transaction((tx) => publicHeadlines(tx, input, ctx.now, ctx.publicMapConfig.delayMinutes), {
        ...readTransactionOptions,
      }),
    ),
  worlds: publicProcedure
    .input(z.strictObject({ includeEnded: z.boolean().optional() }).optional())
    .query(({ ctx, input }) =>
      ctx.db.$transaction(
        async (tx) => {
          const worlds = await tx.world.findMany({
            where: input?.includeEnded ? {} : { status: { not: 'ENDED' } },
            select: {
              id: true,
              name: true,
              status: true,
              preset: true,
              runtimeOptions: true,
              replayFormat: true,

              statRules: true,
              scenarioKey: true,
              startYear: true,
              clockMode: true,
              clockTick: true,
              clockAnchorAt: true,
              turnTermMinutes: true,
              startedAt: true,
              createdAt: true,
              result: { select: { endedYear: true, endedMonth: true, winnerName: true, winnerColor: true } },
              _count: { select: { generals: { where: { userId: { not: null }, removedAt: null } } } },
            },
          });
          const ids = worlds.map((world) => world.id);
          const counts = await tx.general.groupBy({
            by: ['worldId'],
            where: { worldId: { in: ids }, userId: null, removedAt: null },
            _count: true,
          });
          const nationCounts = await tx.nation.groupBy({
            by: ['worldId'],
            where: { worldId: { in: ids } },
            _count: true,
          });
          const mine = ctx.user
            ? await tx.general.findMany({
                where: { worldId: { in: ids }, userId: ctx.user.id },
                select: {
                  worldId: true,
                  id: true,
                  name: true,
                  portraitId: true,
                  officerLevel: true,
                  leadership: true,
                  strength: true,
                  intel: true,
                  politics: true,
                  charm: true,
                  nation: { select: { name: true, color: true, level: true, capitalCityKey: true } },
                  officerCityKey: true,
                  city: { select: { name: true } },
                },
              })
            : [];
          const pending = ctx.user
            ? await tx.inputEvent.findMany({
                where: { worldId: { in: ids }, userId: ctx.user.id, kind: 'general.create', status: 'PENDING' },
                select: { worldId: true },
                distinct: ['worldId'],
              })
            : [];
          const offices = mine.flatMap((general) =>
            general.officerCityKey === null ? [] : [{ worldId: general.worldId, cityKey: general.officerCityKey }],
          );
          const officeCities = offices.length
            ? await tx.city.findMany({
                where: { OR: offices },
                select: { worldId: true, cityKey: true, name: true, level: true, region: true },
              })
            : [];
          const byWorld = new Map(mine.map((general) => [general.worldId, general]));
          const pendingWorlds = new Set(pending.map((event) => event.worldId));
          const scenarioTitles = new Map(
            await Promise.all(
              [...new Set(worlds.map((world) => world.scenarioKey))].map(
                async (key) =>
                  [
                    key,
                    // 못 읽은 시나리오는 그 시나리오를 쓰는 월드만 실패시킨다.
                    await scenarioDetails(key, tx).catch((error: unknown) => {
                      if (error instanceof TRPCError) return error;
                      throw error;
                    }),
                  ] as const,
              ),
            ),
          );
          worlds.sort(
            (a, b) =>
              statusOrder[a.status] - statusOrder[b.status] ||
              (b.startedAt ?? b.createdAt).getTime() - (a.startedAt ?? a.createdAt).getTime() ||
              (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          );
          const summarize = (world: (typeof worlds)[number]) => {
            const general = byWorld.get(world.id);
            const scenario = scenarioTitles.get(world.scenarioKey)!;
            if (scenario instanceof TRPCError) throw scenario;
            const options = effectiveWorldOptions(
              world.preset === null ? null : parsePreset(world.preset),
              world.runtimeOptions,
            );
            const npcGenerals = counts.find((row) => row.worldId === world.id)?._count ?? 0;
            const joinModes = lobbyEntry(world, options, world._count.generals, npcGenerals);
            const preset = world.preset === null ? null : presetNameSchema.safeParse(world.preset);
            if (preset && !preset.success) throw preset.error;
            return {
              id: world.id,
              name: world.name,
              status: world.status,
              presetName: preset?.success ? preset.data.name : null,
              scenarioTitle: scenario.title,
              startYear: world.startYear,
              gameDate:
                world.status === 'ENDED' && world.result
                  ? { year: world.result.endedYear, month: world.result.endedMonth }
                  : toGameDate(world.startYear, nowTick(worldClock(world), ctx.now)),
              turnTermMinutes: world.turnTermMinutes,
              startedAt: world.startedAt?.toISOString() ?? null,
              humanGenerals: world._count.generals,
              capacity: HUMAN_GENERAL_LIMIT,
              registrationClosed: joinModes.length === 0,
              npcGenerals,
              nations: nationCounts.find((row) => row.worldId === world.id)?._count ?? 0,
              settingsSummary: lobbySettings(providedRuleKeys, options, world.statRules, scenario.fiction),
              upcomingPreopen:
                world.status === 'PREOPEN'
                  ? {
                      preopenAt: world.createdAt.toISOString(),
                      openAt: null,
                      scenarioTitle: scenario.title,
                      turnTermMinutes: world.turnTermMinutes,
                      startYear: world.startYear,
                    }
                  : null,
              joinModes,
              winner:
                world.status === 'ENDED' && world.result?.winnerName != null && world.result.winnerColor != null
                  ? { name: world.result.winnerName, color: world.result.winnerColor }
                  : null,
              ...(world.replayFormat === 3 &&
              effectiveWorldOptions(world.preset === null ? null : parsePreset(world.preset), world.runtimeOptions)
                .entry.npcPlay === 'on'
                ? { npcPlayEnabled: true as const }
                : {}),
              myGeneral: general
                ? {
                    id: general.id,
                    name: general.name,
                    nationName: general.nation?.name ?? null,
                    nationColor: general.nation?.color ?? null,
                    portraitId: general.portraitId,
                    officerTitle: isLocalOffice(general.officerLevel)
                      ? localOfficeTitle(
                          general.officerLevel,
                          officeCities.find((city) => city.worldId === general.worldId),
                          general.nation,
                        )
                      : ((general.nation ? memberTitle(general.officerLevel) : null) ?? '재야'),
                    courtTitle: general.nation
                      ? courtOfficeTitle(general.nation.level, general.officerLevel, general.nation.name)
                      : null,
                    cityName: general.city?.name ?? '',
                    stats: {
                      leadership: general.leadership,
                      strength: general.strength,
                      intel: general.intel,
                      ...{ politics: general.politics ?? 0, charm: general.charm ?? 0 },
                    },
                  }
                : null,
              createBlockedReason:
                creationBlock({
                  status: world.status,
                  hasGeneral: general !== undefined,
                  hasPending: pendingWorlds.has(world.id),
                  humanCount: world._count.generals,
                  entryOpen:
                    effectiveWorldOptions(
                      world.preset === null ? null : parsePreset(world.preset),
                      world.runtimeOptions,
                    ).entry.generalCreation === 'open',
                })?.reason ?? null,
            };
          };
          return worlds.map((world) => {
            try {
              return summarize(world);
            } catch (error) {
              // 월드 하나의 자료가 깨져도 다른 월드에는 들어갈 수 있어야 한다.
              ctx.reply.log.warn(
                { worldId: world.id, diagnostic: errorDiagnostic(error) },
                '로비 월드 상태를 확인하지 못했습니다.',
              );
              return {
                id: world.id,
                name: world.name,
                status: 'UNKNOWN' as const,
                hasGeneral: byWorld.has(world.id),
                createBlockedReason: '월드 상태를 불러오지 못했습니다. 잠시 뒤 다시 봐 주세요.',
              };
            }
          });
        },
        { ...readTransactionOptions },
      ),
    ),
  hallOfFame: publicProcedure
    .input(
      z.strictObject({
        by: z.enum(['dedication', 'experience', 'merit']).default('merit'),
        worldId: z.string().min(1).max(64).optional(),
        scenarioTitle: z.string().trim().min(1).max(160).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const scenarioKeys = input.scenarioTitle
        ? (
            await ctx.db.world.findMany({
              where: { status: 'ENDED', ...(input.worldId ? { id: input.worldId } : {}) },
              distinct: ['scenarioKey'],
              select: { scenarioKey: true },
            })
          ).map(({ scenarioKey }) => scenarioKey)
        : [];
      const known = await scenarioTitles(scenarioKeys, ctx.db);
      const filter = input.scenarioTitle ? scenarioKeys.filter((key) => known.get(key) === input.scenarioTitle) : null;
      if (filter?.length === 0) return [];
      const rows = await ctx.db.$queryRaw<
        {
          generalId: number;
          name: string;
          nationName: string | null;
          value: bigint;
          worldId: string;
          worldName: string;
          scenarioKey: string;
          startedAt: Date | null;
          endedAt: Date;
          winnerName: string | null;
        }[]
      >`
        SELECT g."generalId", g.name, g."nationName", w.id AS "worldId", w.name AS "worldName", w."scenarioKey",
               w."startedAt", r."endedAt", r."winnerName",
               CASE ${input.by}
                 WHEN 'dedication' THEN g.dedication::bigint
                 WHEN 'experience' THEN g.experience::bigint
                 ELSE g.wins::bigint + g.captures::bigint
               END AS value
        FROM "SeasonGeneral" g
        JOIN "World" w ON w.id = g."worldId" AND w.status = 'ENDED'
        JOIN "WorldResult" r ON r."worldId" = w.id
        WHERE (${input.worldId ?? null}::text IS NULL OR w.id = ${input.worldId ?? null})
          AND (${filter === null} OR w."scenarioKey" = ANY(${filter ?? []}::text[]))
        ORDER BY value DESC, r."endedAt" DESC, w.id ASC, g."generalId" ASC
        LIMIT 20
      `;
      const titles = filter ? known : await scenarioTitles([...new Set(rows.map((row) => row.scenarioKey))], ctx.db);
      return rows.map(({ scenarioKey, startedAt, endedAt, value, ...row }, index) => ({
        ...row,
        rank: index + 1,
        value: Number(value),
        scenarioTitle: titles.get(scenarioKey)!,
        startedAt: startedAt?.toISOString() ?? null,
        endedAt: endedAt.toISOString(),
      }));
    }),
  notices: publicProcedure.input(z.undefined()).query(async ({ ctx }) => {
    const rows = await ctx.db.notice.findMany({
      where: { scope: 'LOBBY', worldId: null, hiddenAt: null },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 20,
      select: { id: true, title: true, body: true, publishedAt: true },
    });
    return rows.map((row) => {
      if (row.title === null) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
      return { id: row.id, title: row.title, body: row.body, publishedAt: row.publishedAt.toISOString() };
    });
  }),
});
