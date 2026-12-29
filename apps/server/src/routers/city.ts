import { TRPCError } from '@trpc/server';
import { protectedProcedure, router } from '../trpc';
import { entityKey, readWorld, viewerGeneral, worldClock, worldInput } from '../queries';
import { cityInfo, commandedTroops, garrisonGeneralInfo, visibility } from '../visibility';
import { readView } from '../game/queries';
import {
  cityRegionName,
  LINEAGE_EXITED_YEAR,
  toGameDate,
  isOfficeResident,
  readOperationalMap,
  nowTick,
  riceMarketRate,
  localOfficeTitle,
} from '@opensamguk/rules';
import { readCityScaleProjection } from '../game/cityScale';
import { readCityIntel } from '../game/fog';
import { cityDefense } from '../game/defenseRead';
import { cityEvents } from '../game/cityEvents';
import { projectCityIncome } from '../game/nationFinance';
import { nationTenureYears } from '../game/nationTenure';

export const cityRouter = router({
  get: protectedProcedure.input(worldInput.extend({ cityKey: entityKey }).strict()).query(({ ctx, input }) =>
    readWorld(ctx.db, input.worldId, async (tx, world) => {
      const fogEnabled = world.fogOfWar;
      const general = await viewerGeneral(tx, input.worldId, ctx.user.id);
      const viewer = fogEnabled && general?.removedAt != null ? null : general;
      const city = await tx.city.findUnique({
        where: { worldId_cityKey: input },
        include: { world: { select: { mapKey: true, operationalMap: true } } },
      });
      if (!city) throw new TRPCError({ code: 'NOT_FOUND', message: '도시를 찾을 수 없습니다.' });
      const garrisonHidden = fogEnabled && city.nationId !== null && viewer?.nationId !== city.nationId;
      const tenureTick = world.result?.endedTick ?? nowTick(worldClock(world), ctx.now);
      const generals = garrisonHidden
        ? []
        : await tx.general.findMany({
            where: {
              worldId: input.worldId,
              cityKey: input.cityKey,
              removedAt: null,
              activeFromYear: { not: LINEAGE_EXITED_YEAR },
            },
            orderBy: { id: 'asc' },
          });
      const activeViewer = viewer?.removedAt == null ? viewer : null;
      const nationId = activeViewer?.nationId;
      const alliedResidence =
        !garrisonHidden &&
        nationId != null &&
        activeViewer !== null &&
        activeViewer.officerLevel > 0 &&
        generals.some((resident) => resident.nationId === nationId);
      const full = alliedResidence || visibility(activeViewer).city(city);
      const eventTick =
        world.status === 'ENDED' ? (world.result?.endedTick ?? world.clockTick) : nowTick(worldClock(world), ctx.now);
      const events = full || city.nationId === null ? cityEvents(city) : [];
      const adjacent =
        !garrisonHidden &&
        !full &&
        nationId != null &&
        city.connections.length > 0 &&
        (await tx.city.count({
          where: { worldId: input.worldId, nationId, cityKey: { in: city.connections } },
        })) > 0;
      const marketWorld =
        full || adjacent
          ? await tx.world.findUniqueOrThrow({ where: { id: world.id }, select: { seed: true, monthlyTick: true } })
          : null;
      const showIncome =
        full && city.nationId !== null && city.kind !== 'PASS' && city.kind !== 'FIELD' && world.status !== 'ENDED';
      const financeNation =
        showIncome && city.nationId !== null
          ? await tx.nation.findUnique({
              where: { worldId_id: { worldId: input.worldId, id: city.nationId } },
              select: { philosophy: true, financeRates: true, capitalCityKey: true, level: true },
            })
          : undefined;
      const view = !garrisonHidden || showIncome ? await readView(tx, input.worldId) : undefined;
      const units = view?.campaign?.units;
      const ruins = await readCityScaleProjection(tx, input.worldId);
      const intel =
        fogEnabled && viewer?.nationId != null && !visibility(viewer).city(city)
          ? await readCityIntel(tx, world, viewer.nationId, city.cityKey, ctx)
          : null;
      const officers =
        !garrisonHidden && city.nationId !== null && city.kind !== 'PASS' && city.kind !== 'FIELD'
          ? await tx.general.findMany({
              where: {
                worldId: input.worldId,
                nationId: city.nationId,
                removedAt: null,
                activeFromYear: { lte: toGameDate(world.startYear, world.clockTick).year },
                OR: [{ officerCityKey: city.cityKey }, { cityKey: city.cityKey, officerLevel: { gte: 5, lte: 11 } }],
              },
              orderBy: [{ officerLevel: 'desc' }, { id: 'asc' }],
              select: {
                id: true,
                name: true,
                nationId: true,
                officerLevel: true,
                officerCityKey: true,
                cityKey: true,
                userId: true,
                portraitId: true,
                nationJoinedTick: true,
              },
            })
          : [];
      const officeNation =
        !garrisonHidden && city.nationId !== null && city.kind !== 'PASS' && city.kind !== 'FIELD'
          ? await tx.nation.findUnique({
              where: { worldId_id: { worldId: input.worldId, id: city.nationId } },
              select: { level: true, name: true, capitalCityKey: true },
            })
          : null;
      return {
        ...(officeNation
          ? {
              // 도시와 세력에 따라 도시 관직 이름이 다르다 (D-119).
              officeTitles: {
                2: localOfficeTitle(2, city, officeNation),
                3: localOfficeTitle(3, city, officeNation),
                4: localOfficeTitle(4, city, officeNation),
              },
            }
          : {}),
        ...(!garrisonHidden
          ? {
              officers: officers.map((officer) => {
                const tenureYears = nationTenureYears(officer.nationJoinedTick, tenureTick);
                return {
                  generalId: officer.id,
                  name: officer.name,
                  officerLevel: officer.officerLevel,
                  isHuman: officer.userId !== null,
                  portraitId: officer.portraitId,
                  resident: isOfficeResident(officer, city.nationId),
                  ...(tenureYears === undefined ? {} : { tenureYears }),
                };
              }),
            }
          : {}),
        ...cityInfo(city, activeViewer, alliedResidence, !fogEnabled || visibility(activeViewer).city(city)),
        ...(showIncome ? { incomeEstimate: projectCityIncome(world, ctx.now, city, view, financeNation) } : {}),
        ...(events.length ? { events } : {}),
        ...(marketWorld
          ? {
              riceMarket: {
                rate: riceMarketRate(marketWorld.seed, marketWorld.monthlyTick, {
                  cityKey: city.cityKey,
                  level: city.level,
                  supplied: city.supplied,
                  kind: city.kind === 'PASS' ? 'PASS' : 'CITY',
                }),
              },
            }
          : {}),
        ...(!garrisonHidden && city.nationId !== null && city.nationId === activeViewer?.nationId
          ? {
              defense: cityDefense(city, generals, world.startYear, eventTick, view),
            }
          : {}),
        region: city.region,
        regionName: cityRegionName(
          city.region,
          city.world.mapKey,
          readOperationalMap(city.world.operationalMap)?.regionScheme,
        ),
        ...(ruins ? { ruin: ruins.get(city.cityKey) ?? null } : {}),

        ...(fogEnabled ? { fog: { intel, garrisonHidden } } : {}),
        ...(full && !garrisonHidden && nationId != null
          ? {
              enemyCrew: generals
                .filter((resident) => resident.nationId !== null && resident.nationId !== nationId)
                .reduce((sum, resident) => sum + commandedTroops(resident, units), 0),
            }
          : {}),
        generals: generals.map((resident) =>
          garrisonGeneralInfo(resident, activeViewer, units, {
            stats: !garrisonHidden && (full || adjacent),
            troops: !garrisonHidden && full,
          }),
        ),
      };
    }),
  ),
});
