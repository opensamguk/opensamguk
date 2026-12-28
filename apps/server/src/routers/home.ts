import { protectedProcedure, router } from '../trpc';
import { nextTurnAt, turnSchedule, readWorld, requireGeneral, worldClock, worldInput } from '../queries';
import { cityInfo, ownGeneralInfo, logInfo, logSelect, nationInfo } from '../visibility';
import {
  seatTitle,
  staffLeadership,
  cityLandInfo,
  storedHeritageBenefits,
  readTroops,
  troopOf,
  combatSpecialty,
  emptyStatExperience,
  STAT_UPGRADE_LIMIT,
  storedStatExperience,
  personalityEffects,
  domesticSpecialty,
  equipmentBattleEffects,
  proficiencyByArmType,
  storedGeneralProficiency,
  unitSetSchema,
  generalRemovalTick,
  DEFENSE_STANCES,
  DEFENSE_STANCE_KIND,
  defenseRequirements,
  defenseStanceInput,
  generalCondition,
  LINEAGE_EXITED_YEAR,
  nowTick,
  playerAutoplayWindow,
  policyOptions,
  toGameDate,
  storedHeritageTurnTime,
  turnTickForSlot,
} from '@opensamguk/rules';
import { worldResolver } from '../game/resolver';
import { displaySlots, readSlots } from '../game/slots';
import { readCityScaleProjection } from '../game/cityScale';
import { effectiveFinanceRates, nationPopulation, projectNationFinance } from '../game/nationFinance';
import { readView } from '../game/queries';
import { cityDefense } from '../game/defenseRead';
import { recordWorldTraffic } from '../game/worldTraffic';

export const homeRouter = router({
  get: protectedProcedure.input(worldInput).query(async ({ ctx, input }) => {
    const { page, traffic } = await readWorld(ctx.db, input.worldId, async (tx, world) => {
      const general = await requireGeneral(tx, input.worldId, ctx.user.id);
      const offset = storedHeritageTurnTime(general.heritageTurnTime).heritageTurnTime?.offset;
      const city =
        general.cityKey === 0
          ? null
          : await tx.city.findUniqueOrThrow({
              where: { worldId_cityKey: { worldId: input.worldId, cityKey: general.cityKey } },
            });
      const nation =
        general.nationId === null
          ? null
          : await tx.nation.findUniqueOrThrow({
              where: { worldId_id: { worldId: input.worldId, id: general.nationId } },
              include: {
                cities: {
                  where: { OR: [{ kind: null }, { kind: 'CITY' }] },
                  orderBy: { cityKey: 'asc' },
                  select: {
                    cityKey: true,
                    commerce: true,
                    agriculture: true,
                    population: true,
                    populationMax: true,
                    supplied: true,
                    defence: true,
                    wall: true,
                    wallMax: true,
                    warCasualties: true,
                    security: true,
                    securityMax: true,
                  },
                },
                generals: { select: { id: true, dedication: true, activeFromYear: true, removedAt: true } },
              },
            });
      const state = await readView(tx, input.worldId);
      const troops = readTroops(state);
      const battleEquipment = equipmentBattleEffects(state, general.id);
      const troop = troops ? troopOf(troops, general.id) : undefined;
      const troopLeader = troop ? state.generals[troop.leaderId] : undefined;
      const finance =
        nation && world.status !== 'ENDED'
          ? projectNationFinance(world, ctx.now, nation.cities, nation.generals, state, nation)
          : undefined;
      const stored = await tx.world.findUniqueOrThrow({ where: { id: input.worldId } });
      const turns = displaySlots(await readSlots(tx, input.worldId, general.id), worldResolver(stored).resolver);
      const tick = nowTick(worldClock(world), ctx.now);
      const autoplay =
        general.lastActiveTick !== null && world.status !== 'ENDED'
          ? playerAutoplayWindow(general.lastActiveTick, world.turnTermMinutes)
          : null;

      const proficiency = storedGeneralProficiency(general.proficiency).proficiency;
      const unitSet = unitSetSchema.parse(stored.unitSet);

      const limits = defenseRequirements(general.defenseThreshold);
      const pendingDefense = await tx.inputEvent.findFirst({
        where: { worldId: input.worldId, generalId: general.id, kind: DEFENSE_STANCE_KIND, status: 'PENDING' },
        select: { payload: true },
      });
      const defense = cityDefense(
        city ?? { cityKey: 0, nationId: null },
        general.removedAt === null ? [general] : [],
        world.startYear,
        tick,
        city ? state : undefined,
      );
      const defendingTroops =
        general.removedAt === null
          ? (defense.generals.find(({ generalId }) => generalId === general.id)?.troops ?? 0)
          : 0;
      const ruins = await readCityScaleProjection(tx, input.worldId);
      const logs = await tx.generalLog.findMany({
        where: { worldId: input.worldId, generalId: general.id },
        orderBy: [{ tick: 'desc' }, { id: 'desc' }],
        take: 10,
        select: logSelect,
      });
      const sessions = ctx.connectedSessions?.(input.worldId) ?? [];
      const battle = await tx.generalBattleStats.findUnique({
        where: { worldId_generalId: { worldId: input.worldId, generalId: general.id } },
      });
      const connected =
        sessions.length === 0
          ? []
          : await tx.general.findMany({
              where: {
                worldId: input.worldId,
                removedAt: null,
                activeFromYear: { not: LINEAGE_EXITED_YEAR },
                user: {
                  status: 'ACTIVE',
                  sessions: { some: { id: { in: [...sessions] }, expiresAt: { gt: new Date(ctx.now) } } },
                },
              },
              select: { id: true, name: true, nationId: true },
              orderBy: [{ name: 'asc' }, { id: 'asc' }],
            });
      const pendingCityOfficeRequests =
        general.nationId !== null && general.officerLevel >= 5
          ? Object.values(state?.cityOfficeVolunteers?.requests ?? {}).filter(
              (request) => request.nationId === general.nationId && request.status === 'pending',
            ).length
          : 0;
      const condition = generalCondition(general, nation?.level ?? 0);
      const page = {
        ...(pendingCityOfficeRequests > 0 ? { pendingCityOfficeRequests } : {}),
        heritageBenefitsEnabled: true as const,
        general: {
          ...ownGeneralInfo(general),
          courtTitle: seatTitle(
            general.officerLevel,
            nation,
            general.officerCityKey === null ? null : state?.cities[general.officerCityKey],
          ),
          statExperience: storedStatExperience(general.statExperience).statExperience ?? emptyStatExperience,
          statUpgradeLimit: STAT_UPGRADE_LIMIT,

          personalityEffects: personalityEffects(general.personality) ?? null,
          domesticSpecialty: domesticSpecialty(general.special) ?? null,
          combatSpecialty:
            combatSpecialty(general.heritageSpecialty === null ? general.special : general.combatSpecial) ?? null,
          battleWins: general.battleWins,
          battleTactics: { leadership: general.leadership, strength: general.strength, intel: general.intel },
          ...(battleEquipment ? { battleEquipment } : {}),
          heritageBenefits: storedHeritageBenefits(general.heritageBenefits).heritageBenefits ?? null,
          troop:
            troop && troopLeader
              ? {
                  id: troop.leaderId,
                  name: troop.name,
                  leader: troopLeader.name,
                  leaderCity:
                    troopLeader.cityKey === general.cityKey ? null : (state?.cities[troopLeader.cityKey]?.name ?? null),
                }
              : null,
          ...(unitSet
            ? {
                proficiency: proficiencyByArmType(unitSet.armTypes, proficiency),
              }
            : {}),
          battleStats:
            battle === null
              ? null
              : {
                  engagements: battle.engagements,
                  wins: battle.wins,
                  losses: battle.losses,
                  kills: String(battle.kills),
                  casualties: String(battle.casualties),
                  winRate: battle.wins / battle.engagements,
                  killRate: battle.casualties === 0n ? null : Number(battle.kills) / Number(battle.casualties),
                  lastBattle: toGameDate(world.startYear, battle.lastTick),
                },
          condition: {
            ...condition,
            // 주부가 올려 주는 통솔도 함께 보여 준다 (D-119).
            leadershipBonus: condition.leadershipBonus + (state ? staffLeadership(state, general.id) : 0),
          },
          defense: {
            participating: defendingTroops > 0,
            troops: defendingTroops,
            minimumTraining: limits.minimumTraining,
            minimumMorale: limits.minimumMorale,
            stance: {
              enabled: limits.enabled,
              options: DEFENSE_STANCES,
              editable: world.status !== 'ENDED' && general.removedAt === null,
              pendingThreshold: pendingDefense ? defenseStanceInput.parse(pendingDefense.payload).threshold : null,
            },
          },
          ...(finance
            ? {
                salaryEstimate: {
                  gold: finance.salaries.gold.get(general.id) ?? 0,
                  rice: finance.salaries.rice.get(general.id) ?? 0,
                },
              }
            : {}),
          policy: (() => {
            const option = policyOptions().find((entry) => entry.key === (general.defaultPolicy ?? 'none'))!;
            return { key: option.key, name: option.name };
          })(),
          ...(autoplay
            ? {
                autoplay: {
                  active: tick >= autoplay.startsAtTick && tick < autoplay.expiresAtTick,
                  expired: tick >= autoplay.expiresAtTick,
                  startsAt: nextTurnAt(world, autoplay.startsAtTick),
                  expiresAt: nextTurnAt(world, autoplay.expiresAtTick),
                  expiresOn: toGameDate(world.startYear, autoplay.expiresAtTick),
                  ...(general.lastActiveTick !== null
                    ? {
                        removalOn: toGameDate(
                          world.startYear,
                          generalRemovalTick(state, general.id, general.lastActiveTick, world.turnTermMinutes),
                        ),
                      }
                    : {}),
                  slots: Array.from({ length: turns.length }, (_, slot) => slot).filter((slot) => {
                    const turn = turnTickForSlot(general.nextTurnTick, offset, slot);
                    return turn >= autoplay.startsAtTick && turn < autoplay.expiresAtTick;
                  }),
                },
              }
            : {}),
        },
        city: city ? { ...cityInfo(city, general), ...(ruins ? { ruin: ruins.get(city.cityKey) ?? null } : {}) } : null,
        nation:
          nation === null
            ? null
            : {
                ...nationInfo(
                  nation,
                  { cityCount: nation.cities.length, generalCount: nation.generals.length },
                  general,
                ),
                ...nationPopulation(nation.cities),
                ...effectiveFinanceRates(nation),
                ...(finance ? { financeEstimate: finance.financeEstimate } : {}),
              },
        land:
          city && general.nationId !== null && city.nationId === general.nationId
            ? cityLandInfo(state, city.cityKey, { generalId: general.id })
            : null,
        nextTurnAt: nextTurnAt(world, general.nextTurnTick),
        presence: {
          nationIds: [...new Set(connected.flatMap(({ nationId }) => (nationId === null ? [] : [nationId])))].sort(
            (a, b) => a - b,
          ),
          allies:
            general.nationId === null
              ? []
              : connected.filter(({ nationId }) => nationId === general.nationId).map(({ id, name }) => ({ id, name })),
        },
        turnSchedule: turnSchedule(world, general.nextTurnTick, offset),
        turnsPreview: Array.from({ length: 5 }, (_, slot) => ({ slot, ...turns[slot]! })),
        recentLogs: logs.map(logInfo),
      };
      return {
        page,
        traffic:
          world.status === 'RUNNING' && general.removedAt === null && general.activeFromYear !== LINEAGE_EXITED_YEAR
            ? { tick, turnTermMinutes: world.turnTermMinutes }
            : null,
      };
    });
    const refreshScore = traffic
      ? await recordWorldTraffic(
          ctx.db,
          input.worldId,
          page.general.id,
          traffic.tick,
          ctx.now,
          traffic.turnTermMinutes,
        ).catch(() => {
          ctx.reply.log.warn('월드 접속량 집계에 실패했습니다.');
        })
      : undefined;
    return { ...page, ...(refreshScore ? { refreshScore } : {}) };
  }),
});
